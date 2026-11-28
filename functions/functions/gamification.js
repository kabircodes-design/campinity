/**
 * Server-authoritative gamification (Phase 4A, audit P1-4 / decision D9).
 *
 * XP, levels, streaks, points, reputation and badges are awarded ONLY here,
 * from real events (Firestore triggers on posts, comments, likes, follows,
 * memberships, stories, saves, messages/shares, Lost & Found and profile
 * changes). Clients can no longer write userProgress XP fields, xpLog entries
 * or badges (firestore.rules).
 *
 *  - Idempotent: each award has a deterministic xpLog entry id derived from
 *    the event (e.g. like_{postId}_{uid}), created in the same transaction as
 *    the progress update — a retried/duplicated trigger, or unlike+relike,
 *    can never award twice.
 *  - Daily caps are enforced server-side (userProgress/{uid}/daily/{date}).
 *  - Streak by calendar day (Asia/Kolkata unless the user saved a timezone):
 *    same day = unchanged, next day = +1, a missed day restarts at 1.
 *  - Badges are evaluated from server-kept counts after each award; manual
 *    badges stay Admin-only.
 *  - Counters (followersCount, followingCount, commentsCount, replyCount,
 *    membersCount, shareCount) are RECOMPUTED from the real records on every
 *    relevant event (count() queries), so any drift or forged value is
 *    corrected — clients' ±1 writes (still accepted for old app versions)
 *    can't make a counter lie for long.
 *
 * The config below must match src/gamification/config.js; a unit test
 * (tests/phase4a-gamification-config.test.jsx) keeps them in sync.
 */
const XP_REWARDS = {
  daily_login: 10, post_created: 25, story_uploaded: 10, notes_uploaded: 15, comment_created: 5, comment_received: 6,
  like_given: 2, like_received: 2, share: 5, save: 2, follow: 3, followed: 5, message_sent: 1, club_joined: 20,
  lostfound_resolved: 10, event_attended: 40, profile_completed: 50, campus_verified: 100, contest_winner: 300
}
const DAILY_CAPS = { like_given: 30, share: 15, message_sent: 20, post_created: 10, comment_created: 30, notes_uploaded: 5, story_uploaded: 5, club_joined: 5 }
const POINTS_REWARDS = { post_created: 10, comment_created: 4, share: 5, like_received: 2, save: 1 }
const REPUTATION_ACTION_REWARDS = { comment_received: 2, like_received: 1 }
const CONTRIBUTION_ACTIVITY_TYPES = ['post_created', 'comment_created', 'notes_uploaded', 'share', 'club_joined', 'story_uploaded', 'lostfound_resolved']
const LEVEL_TIERS = [
  { level: 1, xp: 0 }, { level: 5, xp: 500 }, { level: 10, xp: 1500 }, { level: 20, xp: 4000 },
  { level: 35, xp: 9000 }, { level: 50, xp: 16000 }, { level: 75, xp: 30000 }, { level: 100, xp: 50000 }
]
// Which activity counts toward which badge criterion.
const COUNT_KEYS = {
  comment_received: 'comments_received', like_received: 'likes_received', post_created: 'posts_created',
  notes_uploaded: 'notes_uploaded', club_joined: 'communities_joined', lostfound_resolved: 'lostfound_resolved',
  story_uploaded: 'stories_uploaded', event_attended: 'events_attended'
}
// Server-evaluable badges (manual ones are Admin-only; joined_before is not awarded here).
const BADGE_RULES = {
  campus_legend: ['level_reached', 50], rising_star: ['level_reached', 10],
  conversation_starter: ['comments_received', 50], campus_helper: ['comments_received', 10],
  event_lover: ['events_attended', 10], most_loved: ['likes_received', 500], top_writer: ['posts_created', 100],
  notes_contributor: ['notes_uploaded', 5], knowledge_sharer: ['notes_uploaded', 20], community_builder: ['communities_joined', 3],
  lostfound_hero: ['lostfound_resolved', 3], story_master: ['stories_uploaded', 100],
  streak_master: ['streak_reached', 100], week_streak: ['streak_reached', 7], legend_streak: ['streak_reached', 100],
  verified_campus: ['campus_verified', 1]
}

function levelStep(level) {
  const i = LEVEL_TIERS.findIndex((t, k) => level >= t.level && (k === LEVEL_TIERS.length - 1 || level < LEVEL_TIERS[k + 1].level))
  const tier = LEVEL_TIERS[i]
  const next = LEVEL_TIERS[i + 1]
  if (!next) return 1000
  return Math.round((next.xp - tier.xp) / (next.level - tier.level))
}
function levelForXp(xp) {
  let i = 0
  for (let k = 0; k < LEVEL_TIERS.length; k++) {
    if (xp >= LEVEL_TIERS[k].xp) i = k
    else break
  }
  const tier = LEVEL_TIERS[i]
  const next = LEVEL_TIERS[i + 1]
  const into = Math.floor((xp - tier.xp) / levelStep(tier.level))
  return next ? Math.min(tier.level + into, next.level) : tier.level + into
}
function dateKey(ms, timeZone = 'Asia/Kolkata') {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms))
  } catch {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms))
  }
}
const previousDay = (key) => {
  const d = new Date(`${key}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() - 1)
  return d.toISOString().slice(0, 10)
}
const safeId = (s) => String(s).replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 700)

function makeGamification({ db, FieldValue, now = () => Date.now(), log = () => {} }) {
  const progressRef = (uid) => db.collection('userProgress').doc(uid)

  async function timezoneOf(uid) {
    const s = await db.collection('users').doc(uid).collection('settings').doc('notifications').get().catch(() => null)
    const tz = s && s.exists ? s.data().timezone : null
    return typeof tz === 'string' && tz ? tz : 'Asia/Kolkata'
  }

  /** Awards one activity once (dedupeKey). Returns { awarded, reason?, progress? }. */
  async function award(uid, activityType, dedupeKey) {
    if (!uid || typeof uid !== 'string' || !(activityType in XP_REWARDS) || !dedupeKey) return { awarded: false, reason: 'invalid' }
    const day = dateKey(now(), await timezoneOf(uid))
    const entryRef = db.collection('xpLog').doc(uid).collection('entries').doc(safeId(dedupeKey))
    const dailyRef = progressRef(uid).collection('daily').doc(day)
    const result = await db.runTransaction(async (tx) => {
      const [entry, prog, daily] = await Promise.all([tx.get(entryRef), tx.get(progressRef(uid)), tx.get(dailyRef)])
      if (entry.exists) return { awarded: false, reason: 'duplicate' }
      const used = daily.exists ? ((daily.data().counts || {})[activityType] || 0) : 0
      const cap = DAILY_CAPS[activityType]
      if (cap && used >= cap) return { awarded: false, reason: 'daily-cap' }
      const cur = prog.exists ? prog.data() : {}
      const xp = XP_REWARDS[activityType] || 0
      const points = POINTS_REWARDS[activityType] || 0
      const rep = REPUTATION_ACTION_REWARDS[activityType] || 0
      const newXp = (cur.xp || 0) + xp
      const last = cur.lastActivityDate || null
      const streak = last === day ? (cur.currentStreak || 1) : last === previousDay(day) ? (cur.currentStreak || 0) + 1 : 1
      const counts = { ...(cur.counts || {}) }
      if (COUNT_KEYS[activityType]) counts[COUNT_KEYS[activityType]] = (counts[COUNT_KEYS[activityType]] || 0) + 1
      if (activityType === 'campus_verified') counts.campus_verified = 1
      const progress = {
        xp: newXp,
        level: Math.max(levelForXp(newXp), cur.level || 1),
        campusPoints: (cur.campusPoints || 0) + points,
        reputationScore: (cur.reputationScore || 0) + rep,
        contributionsCount: (cur.contributionsCount || 0) + (CONTRIBUTION_ACTIVITY_TYPES.includes(activityType) ? 1 : 0),
        currentStreak: streak,
        longestStreak: Math.max(cur.longestStreak || 0, streak),
        lastActivityDate: day,
        counts,
        updatedAt: FieldValue.serverTimestamp()
      }
      tx.set(progressRef(uid), progress, { merge: true })
      tx.set(entryRef, { activityType, xpAwarded: xp, pointsAwarded: points, reputationAwarded: rep, dedupeKey: String(dedupeKey), source: 'server', createdAt: FieldValue.serverTimestamp() })
      tx.set(dailyRef, { counts: { [activityType]: used + 1 }, updatedAt: FieldValue.serverTimestamp() }, { merge: true })
      return { awarded: true, progress: { ...progress, badgeCount: cur.badgeCount || 0 } }
    })
    if (result.awarded) await awardEarnedBadges(uid, result.progress).catch((err) => log('badge check failed', { uid, message: err && err.message }))
    return result
  }

  /** Creates the earned-badge doc once (create() fails if it exists) and bumps badgeCount. */
  async function awardBadge(uid, badgeId) {
    const ref = db.collection('userBadges').doc(uid).collection('earned').doc(badgeId)
    try {
      await ref.create({ badgeId, earnedAt: FieldValue.serverTimestamp(), seen: false, source: 'server' })
    } catch (err) {
      if (err && (err.code === 6 || /already exists/i.test(String(err.message)))) return false
      throw err
    }
    await progressRef(uid).set({ badgeCount: FieldValue.increment(1), updatedAt: FieldValue.serverTimestamp() }, { merge: true })
    return true
  }

  async function awardEarnedBadges(uid, progress) {
    const value = (kind) => (kind === 'level_reached' ? progress.level : kind === 'streak_reached' ? progress.longestStreak : (progress.counts || {})[kind] || 0)
    const earned = []
    for (const [badgeId, [kind, threshold]] of Object.entries(BADGE_RULES)) {
      if (value(kind) >= threshold && (await awardBadge(uid, badgeId))) earned.push(badgeId)
    }
    return earned
  }

  // ---------------------------------------------------------------- counters
  const count = async (q) => (await q.count().get()).data().count
  const counters = {
    async follows(followerId, followingId) {
      const [followers, following] = await Promise.all([
        count(db.collection('follows').where('followingId', '==', followingId)),
        count(db.collection('follows').where('followerId', '==', followerId))
      ])
      await Promise.all([
        db.collection('users').doc(followingId).set({ followersCount: followers }, { merge: true }),
        db.collection('users').doc(followerId).set({ followingCount: following }, { merge: true })
      ])
    },
    async comments(postId, parentCommentId) {
      const comments = db.collection('posts').doc(postId).collection('comments')
      if (parentCommentId) {
        const replies = await count(comments.where('parentCommentId', '==', parentCommentId))
        const parent = comments.doc(parentCommentId)
        if ((await parent.get()).exists) await parent.update({ replyCount: replies })
      } else {
        const top = await count(comments.where('parentCommentId', '==', null))
        const post = db.collection('posts').doc(postId)
        if ((await post.get()).exists) await post.update({ commentsCount: top })
      }
    },
    async members(communityId) {
      const n = await count(db.collection('communityMembers').where('communityId', '==', communityId))
      const ref = db.collection('communities').doc(communityId)
      if ((await ref.get()).exists) await ref.update({ membersCount: n })
    },
    async shares(postId) {
      const n = await count(db.collection('posts').doc(postId).collection('shares'))
      const ref = db.collection('posts').doc(postId)
      if ((await ref.get()).exists) await ref.update({ shareCount: n })
    }
  }

  return { award, awardBadge, awardEarnedBadges, counters }
}

/** Event handlers (wired as Firestore triggers in index.js). */
function makeGamificationTriggers({ db, FieldValue, gamification }) {
  const g = gamification
  const added = (b, a) => {
    const before = new Set(Array.isArray(b) ? b : [])
    return (Array.isArray(a) ? a : []).filter((x) => typeof x === 'string' && !before.has(x))
  }
  return {
    async onPostWritten({ before, after, params }) {
      if (!after || !after.userId) return
      const { postId } = params
      if (!before) {
        await g.award(after.userId, 'post_created', `post_created_${postId}`)
        if (after.category === 'notes') await g.award(after.userId, 'notes_uploaded', `notes_uploaded_${postId}`)
      }
      for (const uid of added(before && before.likedBy, after.likedBy).slice(0, 25)) {
        await g.award(uid, 'like_given', `like_given_${postId}_${uid}`)
        if (uid !== after.userId) await g.award(after.userId, 'like_received', `like_received_${postId}_${uid}`)
      }
    },
    async onCommentWritten({ before, after, params }) {
      const { postId, commentId } = params
      const doc = after || before
      if (!doc) return
      await g.counters.comments(postId, doc.parentCommentId || null)
      if (before || !after || !after.userId) return
      await g.award(after.userId, 'comment_created', `comment_created_${commentId}`)
      const post = await db.collection('posts').doc(postId).get()
      const owner = post.exists ? post.data().userId : null
      if (owner && owner !== after.userId) await g.award(owner, 'comment_received', `comment_received_${commentId}`)
    },
    async onFollowWritten({ before, after }) {
      const doc = after || before
      if (!doc || typeof doc.followerId !== 'string' || typeof doc.followingId !== 'string') return
      await g.counters.follows(doc.followerId, doc.followingId)
      if (before || !after) return
      await g.award(after.followerId, 'follow', `follow_${after.followerId}_${after.followingId}`)
      await g.award(after.followingId, 'followed', `followed_${after.followerId}_${after.followingId}`)
    },
    async onMemberWritten({ before, after }) {
      const doc = after || before
      if (!doc || typeof doc.communityId !== 'string') return
      await g.counters.members(doc.communityId)
      if (before || !after || typeof after.uid !== 'string') return
      await g.award(after.uid, 'club_joined', `club_joined_${after.communityId}_${after.uid}`)
    },
    async onStoryCreated({ data, params }) {
      if (data && data.userId) await g.award(data.userId, 'story_uploaded', `story_uploaded_${params.storyId}`)
    },
    async onSaveCreated({ params }) {
      await g.award(params.uid, 'save', `save_${params.uid}_${params.postId}`)
    },
    async onMessageCreated({ data, params }) {
      if (!data || typeof data.senderId !== 'string') return
      await g.award(data.senderId, 'message_sent', `message_sent_${params.chatId}_${params.messageId}`)
      // A shared post: one share per person per post (marker), counted from markers.
      const ref = data.type === 'shared_post' && data.sharedPayload && data.sharedPayload.referenceId
      if (typeof ref === 'string' && ref && !ref.includes('/')) {
        const post = db.collection('posts').doc(ref)
        if (!(await post.get()).exists) return
        try {
          await post.collection('shares').doc(data.senderId).create({ uid: data.senderId, at: FieldValue.serverTimestamp() })
        } catch {
          return // already shared this post: no second share, no second award
        }
        await g.counters.shares(ref)
        await g.award(data.senderId, 'share', `share_${ref}_${data.senderId}`)
      }
    },
    async onLostFoundWritten({ before, after, params }) {
      if (!after || !before || before.status === 'resolved' || after.status !== 'resolved' || !after.createdBy) return
      await g.award(after.createdBy, 'lostfound_resolved', `lostfound_resolved_${params.itemId}`)
    },
    async onUserWritten({ before, after, params }) {
      if (!after) return
      const uid = params.uid
      if (after.profileCompleted === true && !(before && before.profileCompleted === true)) await g.award(uid, 'profile_completed', `profile_completed_${uid}`)
      if (after.verifiedCampus === true && !(before && before.verifiedCampus === true)) {
        await g.award(uid, 'campus_verified', `campus_verified_${uid}`)
        await g.awardBadge(uid, 'verified_campus')
      }
    }
  }
}

module.exports = { makeGamification, makeGamificationTriggers, levelForXp, dateKey, XP_REWARDS, DAILY_CAPS, POINTS_REWARDS, REPUTATION_ACTION_REWARDS, CONTRIBUTION_ACTIVITY_TYPES, LEVEL_TIERS, BADGE_RULES }
