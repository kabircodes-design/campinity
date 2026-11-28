/**
 * Group chats — creation and adding members (Phase 1 security fix, P0-2).
 *
 * Why this is server-side: blocks are stored in each user's own
 * users/{uid}/blockedUsers subcollection, and Firestore rules can only make a
 * handful of document lookups per request, so they cannot check "has anyone
 * in this list blocked the inviter (or been blocked by them)?" for a group of
 * arbitrary size. Before this fix a client could create a group — or, as a
 * group admin, add members — including someone who had blocked them, and
 * reach that person through the group. firestore.rules now refuses
 * client-side group creation and client-side member additions; this module
 * performs both with the Admin SDK after checking blocks in BOTH directions
 * between the inviter and every invitee.
 *
 * Privacy: an invitee who is blocked either way is silently skipped (only a
 * count is returned), so the inviter never learns who blocked them.
 *
 * The group document has exactly the shape chatService.createGroupChat
 * wrote before, so the rest of the app is unchanged.
 */
const MAX_GROUP_SIZE = 256 // same ceiling as groupCalls participantUids in firestore.rules
const MIN_GROUP_SIZE = 3 // creator + at least 2 others (unchanged)
const MAX_NAME = 100

const { makeRateLimiter, LIMITS } = require('./rateLimit.js')

function makeGroupChats({ db, FieldValue, HttpsError, limiter = makeRateLimiter({ db, HttpsError }) }) {
  const fail = (code, message) => new HttpsError(code, message)

  async function requireActiveCaller(request, { mustBeVerified }) {
    const uid = request && request.auth && request.auth.uid
    if (!uid) throw fail('unauthenticated', 'Sign in to manage groups.')
    const snap = await db.collection('users').doc(uid).get()
    const me = snap.exists ? snap.data() : null
    if (!me) throw fail('failed-precondition', 'Profile not found.')
    if (me.moderationStatus === 'suspended') throw fail('permission-denied', 'Your account is suspended.')
    // Same gate as before: starting a new group chat needs a verified campus
    // (firestore.rules isVerified() on chat creation).
    if (mustBeVerified && me.verifiedCampus !== true) throw fail('permission-denied', 'Verify your campus to create groups.')
    return uid
  }

  function cleanUids(raw, selfUid) {
    if (!Array.isArray(raw)) throw fail('invalid-argument', 'Choose the people to add.')
    const out = []
    for (const v of raw) {
      if (typeof v !== 'string' || !v || v.length > 128 || v.includes('/')) throw fail('invalid-argument', 'Invalid member.')
      if (v !== selfUid && !out.includes(v)) out.push(v)
    }
    return out
  }

  async function blockedEitherWay(a, b) {
    const [x, y] = await Promise.all([
      db.doc(`users/${a}/blockedUsers/${b}`).get(),
      db.doc(`users/${b}/blockedUsers/${a}`).get()
    ])
    return x.exists || y.exists
  }

  /** Invitees who exist and are not blocked either way with the inviter. */
  async function filterInvitees(inviter, uids) {
    const allowed = []
    let skipped = 0
    for (const uid of uids) {
      const profile = await db.collection('users').doc(uid).get()
      if (!profile.exists) throw fail('failed-precondition', 'One of these accounts no longer exists.')
      if (await blockedEitherWay(inviter, uid)) skipped += 1
      else allowed.push(uid)
    }
    return { allowed, skipped }
  }

  async function createGroup(request) {
    const uid = await requireActiveCaller(request, { mustBeVerified: true })
    const data = (request && request.data) || {}
    const groupName = typeof data.groupName === 'string' ? data.groupName.trim() : ''
    if (!groupName) throw fail('invalid-argument', 'Give your group a name.')
    if (groupName.length > MAX_NAME) throw fail('invalid-argument', `Keep the group name under ${MAX_NAME} characters.`)
    // A new group always starts with the default avatar. A group photo is set
    // only through manual Admin review (photoReview.js, target 'groupAvatar'):
    // any https URL passed here used to be stored as the group photo.
    const groupAvatar = ''
    const members = cleanUids(data.memberUids, uid)
    if (members.length + 1 > MAX_GROUP_SIZE) throw fail('invalid-argument', `A group can have at most ${MAX_GROUP_SIZE} members.`)
    // Phase 4A (WS10, audit P1-9 / Phase 2 R-H): throttled per user.
    await limiter.consume(`groupCreate_${uid}`, LIMITS.groupCreate)
    const { allowed, skipped } = await filterInvitees(uid, members)
    const participants = [uid, ...allowed]
    if (participants.length < MIN_GROUP_SIZE) {
      throw fail('failed-precondition', `Select at least ${MIN_GROUP_SIZE - 1} other members who can be added to a group.`)
    }
    const ref = db.collection('chats').doc()
    await ref.set({
      type: 'group',
      participants,
      admins: [uid],
      createdBy: uid,
      groupName,
      groupAvatar,
      pinnedBy: [],
      mutedBy: [],
      archivedBy: [],
      lastMessage: '',
      lastMessageAt: FieldValue.serverTimestamp(),
      lastSenderId: null,
      readBy: participants,
      status: 'accepted',
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp()
    })
    return { chatId: ref.id, added: allowed.length, skipped }
  }

  async function addMembers(request) {
    const uid = await requireActiveCaller(request, { mustBeVerified: false })
    const data = (request && request.data) || {}
    const chatId = typeof data.chatId === 'string' && data.chatId && !data.chatId.includes('/') ? data.chatId : null
    if (!chatId) throw fail('invalid-argument', 'Missing group.')
    const members = cleanUids(data.memberUids, uid)
    if (!members.length) throw fail('invalid-argument', 'Choose the people to add.')
    // Phase 4A (WS10): throttled per user, counted per person added.
    await limiter.consume(`groupAddMembers_${uid}`, LIMITS.groupAddMembers, members.length)
    const ref = db.collection('chats').doc(chatId)
    const snap = await ref.get()
    if (!snap.exists) throw fail('not-found', 'This group no longer exists.')
    const chat = snap.data()
    if (chat.type !== 'group') throw fail('failed-precondition', 'Only groups have members to add.')
    const participants = Array.isArray(chat.participants) ? chat.participants : []
    if (!participants.includes(uid) || !(Array.isArray(chat.admins) && chat.admins.includes(uid))) {
      throw fail('permission-denied', 'Only group admins can add members.')
    }
    const fresh = members.filter((m) => !participants.includes(m))
    const { allowed, skipped } = await filterInvitees(uid, fresh)
    if (participants.length + allowed.length > MAX_GROUP_SIZE) throw fail('invalid-argument', `A group can have at most ${MAX_GROUP_SIZE} members.`)
    if (allowed.length) {
      // Transaction: never lose a concurrent leave/remove, never re-add someone twice.
      await db.runTransaction(async (tx) => {
        const cur = await tx.get(ref)
        if (!cur.exists) throw fail('not-found', 'This group no longer exists.')
        const now = Array.isArray(cur.data().participants) ? cur.data().participants : []
        const next = [...now, ...allowed.filter((m) => !now.includes(m))]
        tx.update(ref, { participants: next, updatedAt: FieldValue.serverTimestamp() })
      })
    }
    return { added: allowed.length, skipped }
  }

  return { createGroup, addMembers }
}

module.exports = { makeGroupChats, MAX_GROUP_SIZE, MIN_GROUP_SIZE }
