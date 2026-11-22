/**
 * Server-authoritative notification engine.
 *
 * Every notification is created HERE (from Firestore triggers / admin
 * functions), never by another user's app: clients can't write to anyone's
 * inbox (firestore.rules), so names, pictures, text and links can't be forged.
 *
 * notify() — for one recipient:
 *   1. type known; no self-notifications (except "self" types like badges)
 *   2. recipient exists (deleted accounts get nothing); actor exists and is
 *      not suspended; NO block in either direction
 *   3. recipient's preference for the type's category is on
 *   4. feed entry (users/{uid}/notifications): GROUPED (e.g. "Alice and 3
 *      others liked your post" — one entry per post, idempotent per actor)
 *      or DEDUPED (deterministic id: a retried trigger or a re-follow never
 *      duplicates), with the actor's real name + picture resolved here
 *   5. push (FCM) only when the feed entry actually changed (no repeat pushes
 *      on retries), on the right Android channel, respecting quiet hours,
 *      sound/vibration and message-preview preferences; stale device tokens
 *      are disabled.
 * Incoming calls use ringCall(): a data-only, high-priority push the
 * Android app turns into a full-screen ringing notification, with a signed
 * one-tap "Decline" link (callAction tokens, see verifyCallActionToken).
 */
const crypto = require('node:crypto')
const { PREFERENCE_DEFAULTS, CHANNELS, TYPES, DATA_FIELDS, routeFor } = require('./catalog.js')

const MAX_ACTORS_SHOWN = 3
const MAX_ACTOR_IDS = 100
const RING_TTL_MS = 45 * 1000
const CALL_TOKEN_TTL_MS = 2 * 60 * 1000

const hash = (s) => crypto.createHash('sha1').update(String(s)).digest('hex').slice(0, 32)
const b64url = (buf) => Buffer.from(buf).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_')
const fromB64url = (s) => Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64')

function displayNameOf(p) {
  if (!p) return 'Student'
  return p.displayName || p.fullName || (p.username ? `@${p.username}` : '') || 'Student'
}
function avatarOf(p) {
  if (!p) return ''
  if (p.avatarMode === 'campus' && p.campusAvatarUrl) return p.campusAvatarUrl
  return p.avatar || p.campusAvatarUrl || p.photoURL || ''
}

/** Is it currently within the recipient's quiet hours? */
function inQuietHours(prefs, nowMs) {
  const q = prefs && prefs.quietHours
  if (!q || !q.enabled || !/^\d{2}:\d{2}$/.test(q.start || '') || !/^\d{2}:\d{2}$/.test(q.end || '')) return false
  let hhmm
  try {
    hhmm = new Intl.DateTimeFormat('en-GB', { timeZone: prefs.timezone || 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(nowMs))
  } catch {
    hhmm = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(nowMs))
  }
  const toMin = (s) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5))
  const t = toMin(hhmm)
  const a = toMin(q.start)
  const b = toMin(q.end)
  return a === b ? false : a < b ? t >= a && t < b : t >= a || t < b
}

const toData = (obj) => Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => [k, String(v)]))

function makeNotificationEngine({ db, messaging, FieldValue, now = () => Date.now(), log = () => {}, callActionUrl = null }) {
  const users = () => db.collection('users')

  // ---------------------------------------------------------------- checks
  async function getProfile(uid) {
    if (!uid) return null
    const snap = await users().doc(uid).get()
    return snap.exists ? snap.data() : null
  }
  async function blockedEitherWay(a, b) {
    const [x, y] = await Promise.all([users().doc(a).collection('blockedUsers').doc(b).get(), users().doc(b).collection('blockedUsers').doc(a).get()])
    return x.exists || y.exists
  }
  // Preferences live in the owner-only users/{uid}/settings/notifications
  // (quiet hours and time zone aren't public); older app versions saved
  // the category switches on the profile, which still counts underneath.
  function prefsOf(profile, settings) {
    const legacy = (profile && profile.notificationPreferences) || {}
    const stored = { ...legacy, ...(settings || {}) }
    const p = { ...PREFERENCE_DEFAULTS, ...stored, timezone: stored.timezone || null }
    if (stored.announcements === false && stored.campus === undefined) p.campus = false
    if (stored.comments === false && stored.mentions === undefined) p.mentions = false // mentions used to be part of "Comments"
    return p
  }
  async function loadPrefs(uid, profile) {
    const snap = await users().doc(uid).collection('settings').doc('notifications').get()
    return prefsOf(profile, snap.exists ? snap.data() : null)
  }

  // ---------------------------------------------------------------- feed
  async function writeFeed({ recipientUid, type, def, actor, data, preview, display, idempotencyKey }) {
    const col = users().doc(recipientUid).collection('notifications')
    const groupKey = def.group ? def.group(data) : null
    const dedupeKey = !groupKey && def.dedupe ? def.dedupe(data, actor && actor.uid) : null
    // Without a group/dedupe key, an event id (idempotencyKey) still makes
    // a retried trigger land on the same document.
    const ref = groupKey ? col.doc(`g_${hash(groupKey)}`) : dedupeKey ? col.doc(`d_${hash(dedupeKey)}`) : idempotencyKey ? col.doc(`e_${hash(idempotencyKey)}`) : col.doc()
    const fields = {}
    DATA_FIELDS.forEach((f) => { if (data[f] !== undefined && data[f] !== null) fields[f] = data[f] })
    // System notifications show Campinity, or the community/club they come
    // from (display), never a forged person.
    const actorFields = actor
      ? { actorUid: actor.uid, actorName: actor.name, actorAvatar: actor.avatar, actorUsername: actor.username || '' }
      : { actorUid: null, actorName: (display && display.name) || 'Campinity', actorAvatar: (display && display.avatar) || '', actorUsername: '' }
    return db.runTransaction(async (tx) => {
      const snap = await tx.get(ref)
      const ts = FieldValue.serverTimestamp()
      if (!snap.exists || (groupKey && snap.data().read)) {
        const doc = {
          type, category: def.category, ...actorFields,
          actors: actor ? [{ uid: actor.uid, name: actor.name, avatar: actor.avatar }] : [],
          actorUids: actor ? [actor.uid] : [], actorCount: actor ? 1 : 0,
          preview: preview || '', ...fields, groupKey: groupKey || null,
          read: false, createdAt: ts, updatedAt: ts, firstAt: ts,
          server: true
        }
        // Field names older app versions render (notificationText.js).
        if (preview) doc.commentPreview = preview
        if (type === 'announcement' || type === 'campus_announcement') doc.message = data.message || preview || ''
        doc.route = routeFor({ ...doc, id: ref.id })
        tx.set(ref, doc)
        return { id: ref.id, changed: true, doc }
      }
      const cur = snap.data()
      if (!groupKey) return { id: ref.id, changed: false, doc: cur } // deduped: already notified
      if (actor && (cur.actorUids || []).includes(actor.uid)) return { id: ref.id, changed: false, doc: cur } // same actor again (retry / re-like)
      const actors = [{ uid: actor.uid, name: actor.name, avatar: actor.avatar }, ...(cur.actors || []).filter((a) => a.uid !== actor.uid)].slice(0, MAX_ACTORS_SHOWN)
      const actorUids = [actor.uid, ...(cur.actorUids || [])].slice(0, MAX_ACTOR_IDS)
      const update = { ...actorFields, actors, actorUids, actorCount: (cur.actorCount || 1) + 1, preview: preview || cur.preview || '', commentPreview: preview || cur.preview || '', read: false, createdAt: ts, updatedAt: ts }
      tx.update(ref, update)
      return { id: ref.id, changed: true, doc: { ...cur, ...update } }
    })
  }

  // ---------------------------------------------------------------- push
  async function deviceTokens(uid) {
    const snap = await users().doc(uid).collection('devices').where('enabled', '==', true).limit(20).get()
    return snap.docs.filter((d) => typeof d.data().fcmToken === 'string' && d.data().fcmToken).map((d) => ({ ref: d.ref, token: d.data().fcmToken }))
  }
  async function send(uid, message) {
    if (!messaging) return { sent: 0, failed: 0, devices: 0 }
    const devices = await deviceTokens(uid)
    if (!devices.length) return { sent: 0, failed: 0, devices: 0 }
    const res = await messaging.sendEachForMulticast({ ...message, tokens: devices.map((d) => d.token) })
    const stale = []
    res.responses.forEach((r, i) => {
      const code = r.error && r.error.code
      if (!r.success && (code === 'messaging/registration-token-not-registered' || code === 'messaging/invalid-registration-token' || code === 'messaging/invalid-argument')) stale.push(devices[i].ref)
    })
    if (stale.length) {
      const batch = db.batch()
      stale.forEach((ref) => batch.update(ref, { enabled: false, disabledReason: 'token-invalid', updatedAt: FieldValue.serverTimestamp() }))
      await batch.commit().catch((err) => log('disabling stale tokens failed', { uid, message: err && err.message }))
    }
    return { sent: res.successCount, failed: res.failureCount, devices: devices.length }
  }

  function pushMessage({ type, def, notif, notificationId, prefs }) {
    const quiet = inQuietHours(prefs, now()) || prefs.sound === false
    let { title, body } = def.push(notif)
    if (type === 'message' && prefs.messagePreviews === false) body = notif.groupName ? `${notif.actorName}: New message` : 'New message'
    const channelId = quiet ? CHANNELS.quiet : CHANNELS[def.channel] || CHANNELS.social
    const tag = notif.chatId && def.channel === 'messages' ? `chat:${notif.chatId}` : notif.groupKey || notificationId
    const data = toData({ type, notificationId, route: notif.route || routeFor(notif), ...Object.fromEntries(DATA_FIELDS.map((f) => [f, notif[f]])), actorUid: notif.actorUid, actorUsername: notif.actorUsername })
    return {
      notification: { title, body },
      data,
      android: {
        priority: def.channel === 'messages' || def.channel === 'calls' ? 'high' : 'normal',
        ...(notif.chatId ? { collapseKey: `chat_${notif.chatId}` } : {}),
        notification: {
          channelId,
          tag,
          icon: 'ic_stat_notify',
          color: '#2563EB',
          ...(quiet ? {} : { sound: 'default' }),
          ...(quiet || prefs.vibrate === false ? { vibrateTimings: ['0s'] } : { defaultVibrateTimings: true }),
          ...(def.image && def.image(notif) ? { imageUrl: def.image(notif) } : {})
        }
      }
    }
  }

  // ---------------------------------------------------------------- notify
  async function notify({ recipientUid, type, actorUid = null, data = {}, preview = '', display = null, idempotencyKey = null }) {
    const def = TYPES[type]
    if (!def || !recipientUid) return { skipped: 'unknown-type' }
    if (actorUid && actorUid === recipientUid && !def.self) return { skipped: 'self' }
    const recipient = await getProfile(recipientUid)
    if (!recipient) return { skipped: 'recipient-missing' }
    let actor = null
    if (actorUid && !def.system) {
      const a = await getProfile(actorUid)
      if (!a) return { skipped: 'actor-missing' }
      if (a.moderationStatus === 'suspended') return { skipped: 'actor-suspended' }
      if (await blockedEitherWay(recipientUid, actorUid)) return { skipped: 'blocked' }
      actor = { uid: actorUid, name: displayNameOf(a), avatar: avatarOf(a), username: a.username || '' }
    }
    const prefs = await loadPrefs(recipientUid, recipient)
    if (prefs[def.category] === false) return { skipped: 'preference-off' }

    let notificationId = null
    let notif
    if (def.feed !== false) {
      const res = await writeFeed({ recipientUid, type, def, actor, data, preview, display, idempotencyKey })
      if (!res.changed) return { skipped: 'duplicate', id: res.id }
      notificationId = res.id
      notif = res.doc
    } else {
      notif = { type, ...(actor ? { actorUid: actor.uid, actorName: actor.name, actorAvatar: actor.avatar, actorUsername: actor.username } : { actorName: (display && display.name) || 'Campinity' }), preview, actorCount: 1, ...data }
      notif.route = routeFor(notif)
    }
    let push = { sent: 0 }
    if (def.push) {
      try {
        push = await send(recipientUid, pushMessage({ type, def, notif, notificationId, prefs }))
      } catch (err) {
        log('push failed', { recipientUid, type, message: err && err.message })
        push = { sent: 0, error: true }
      }
    }
    return { id: notificationId, push }
  }

  /** notify() for many recipients with bounded concurrency. */
  async function notifyMany(recipientUids, args, { concurrency = 10 } = {}) {
    const results = []
    const queue = [...new Set(recipientUids)]
    await Promise.all(Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
      while (queue.length) {
        const uid = queue.shift()
        results.push(await notify({ ...args, recipientUid: uid }).catch((err) => ({ error: err.message })))
      }
    }))
    return results
  }

  // ---------------------------------------------------------------- calls
  async function callKey() {
    const ref = db.collection('serverSecrets').doc('callActions')
    const key = await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref)
      if (snap.exists && snap.data().key) return snap.data().key
      const fresh = crypto.randomBytes(32).toString('base64')
      tx.set(ref, { key: fresh, createdAt: new Date(now()) })
      return fresh
    })
    return Buffer.from(key, 'base64')
  }
  async function issueCallActionToken({ callId, uid, action = 'decline', collection = 'calls' }) {
    const payload = b64url(JSON.stringify({ c: callId, u: uid, a: action, k: collection, e: now() + CALL_TOKEN_TTL_MS }))
    return `${payload}.${b64url(crypto.createHmac('sha256', await callKey()).update(payload).digest())}`
  }
  async function verifyCallActionToken(token) {
    if (typeof token !== 'string' || !token.includes('.') || token.length > 2048) return null
    const [payload, mac] = token.split('.')
    const expected = b64url(crypto.createHmac('sha256', await callKey()).update(payload).digest())
    const a = Buffer.from(mac || '')
    const b = Buffer.from(expected)
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null
    let d
    try {
      d = JSON.parse(fromB64url(payload).toString('utf8'))
    } catch {
      return null
    }
    if (!d || typeof d.c !== 'string' || typeof d.u !== 'string' || !(d.e > now())) return null
    return { callId: d.c, uid: d.u, action: d.a, collection: d.k === 'groupCalls' ? 'groupCalls' : 'calls' }
  }

  /** Rings the callee's phones: data-only, high priority, short TTL. */
  async function ringCall({ recipientUid, callerUid, callId, callType = 'voice', chatId = '', isGroup = false, groupName = '' }) {
    const def = TYPES[isGroup ? 'group_call' : 'call']
    const recipient = await getProfile(recipientUid)
    if (!recipient) return { skipped: 'recipient-missing' }
    const caller = await getProfile(callerUid)
    if (!caller) return { skipped: 'actor-missing' }
    if (await blockedEitherWay(recipientUid, callerUid)) return { skipped: 'blocked' }
    const prefs = await loadPrefs(recipientUid, recipient)
    if (prefs[def.category] === false) return { skipped: 'preference-off' }
    if (inQuietHours(prefs, now()) && prefs.quietHours && prefs.quietHours.allowCalls === false) return { skipped: 'quiet-hours' }
    const declineToken = await issueCallActionToken({ callId, uid: recipientUid, collection: isGroup ? 'groupCalls' : 'calls' })
    const message = {
      data: toData({
        type: isGroup ? 'group_call_incoming' : 'call_incoming',
        callId, callType, chatId, isGroup: isGroup ? '1' : '0', groupName,
        callerUid, callerName: displayNameOf(caller), callerAvatar: avatarOf(caller),
        declineToken, declineUrl: callActionUrl || '', expiresAtMs: now() + RING_TTL_MS,
        route: chatId ? `/messages/${chatId}` : '/messages'
      }),
      android: { priority: 'high', ttl: RING_TTL_MS }
    }
    return send(recipientUid, message)
  }

  /** Stops the ringing on every device (answered elsewhere, declined, cancelled). */
  async function cancelRing({ recipientUid, callId }) {
    return send(recipientUid, { data: toData({ type: 'call_cancel', callId }), android: { priority: 'high', ttl: RING_TTL_MS } })
  }

  return { notify, notifyMany, ringCall, cancelRing, issueCallActionToken, verifyCallActionToken, _internal: { inQuietHours, prefsOf, displayNameOf, avatarOf, pushMessage } }
}

module.exports = { makeNotificationEngine, inQuietHours, RING_TTL_MS }
