// Phase 4A · server-authoritative XP, badges and counters (audit P1-4, D9).
// Rules: clients can no longer award XP / levels / streaks / badges to anyone
// (themselves included) or write the xpLog; counters keep only the old ±1
// shapes (old app versions) and the SERVER recomputes them from the real
// records. Server: gamification.js (real module, Firestore emulator) —
// idempotent per event, duplicate trigger delivery safe, daily caps, streaks
// with a missed-day restart, levels, badges, counters from real records.
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import path from 'node:path'
import { addDoc, collection, doc, increment, runTransaction, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore'
import { denied, FUNCTIONS, makeHarness, ok, requireFn } from './phase4a-helpers.mjs'

const h = makeHarness('p4a-gamification')
const { adb, as, FieldValue, Timestamp } = h
const G = requireFn(path.join(FUNCTIONS, 'gamification.js'))
let clock
const DAY = 24 * 3600 * 1000
const make = () => {
  const gamification = G.makeGamification({ db: adb, FieldValue, now: () => clock })
  return { gamification, triggers: G.makeGamificationTriggers({ db: adb, FieldValue, gamification }) }
}
const progress = async (uid) => (await adb.doc(`userProgress/${uid}`).get()).data() || {}
const user = async (uid) => (await adb.doc(`users/${uid}`).get()).data()
const hasBadge = async (uid, id) => (await adb.doc(`userBadges/${uid}/earned/${id}`).get()).exists

beforeEach(async () => {
  await h.reset()
  clock = Date.parse('2026-11-27T06:00:00Z') // 11:30 IST
  await h.seedUsers({ alice: { followersCount: 3, followingCount: 2 }, bob: { followersCount: 10, followingCount: 4 }, carol: {} })
  await adb.doc('userProgress/alice').set({ xp: 100, level: 2, collegeId: 'c1', currentStreak: 3, longestStreak: 5, lastActivityDate: '2026-11-26', badgeCount: 0 })
  await adb.doc('posts/bobpost').set({ userId: 'bob', text: 'hi', visibility: 'public', likesCount: 0, likedBy: [], commentsCount: 0, shareCount: 0 })
  await adb.doc('communities/club').set({ name: 'Club', ownerId: 'bob', admins: [], moderators: [], privacy: 'public', membersCount: 1 })
  await adb.doc('posts/clubpost').set({ userId: 'carol', text: 'in club', visibility: 'public', communityId: 'club', likesCount: 0, likedBy: [] })
})
afterAll(() => h.close())

describe('rules: no client-side awarding (exploits refused)', () => {
  test('own XP / level / streak / points / badgeCount', async () => {
    await denied(updateDoc(doc(as('alice'), 'userProgress/alice'), { xp: 105 }))
    await denied(updateDoc(doc(as('alice'), 'userProgress/alice'), { level: 3 }))
    await denied(updateDoc(doc(as('alice'), 'userProgress/alice'), { currentStreak: 4, lastActivityDate: '2026-11-27' }))
    await denied(updateDoc(doc(as('alice'), 'userProgress/alice'), { badgeCount: increment(1) }))
  })
  test("awarding someone else, or creating someone's progress", async () => {
    await denied(updateDoc(doc(as('carol'), 'userProgress/alice'), { xp: increment(2) }))
    await denied(setDoc(doc(as('carol'), 'userProgress/newbie'), { xp: 5 }))
    await denied(setDoc(doc(as('carol'), 'userProgress/carol'), { xp: 25, level: 1 }))
  })
  test('xpLog entries and badges (any, incl. verified_campus) from clients', async () => {
    await denied(addDoc(collection(as('alice'), 'xpLog/alice/entries'), { activityType: 'post_created', xpAwarded: 25 }))
    await denied(addDoc(collection(as('carol'), 'xpLog/bob/entries'), { activityType: 'like_received', xpAwarded: 2 }))
    await denied(setDoc(doc(as('alice'), 'userBadges/alice/earned/verified_campus'), { badgeId: 'verified_campus', seen: false }))
    await denied(setDoc(doc(as('alice'), 'userBadges/alice/earned/legend_streak'), { badgeId: 'legend_streak', seen: false }))
  })
  test('counter forgery: arbitrary values, +1 without the real record, shareCount, communityDeleted', async () => {
    await denied(updateDoc(doc(as('carol'), 'users/bob'), { followersCount: 1000000 }))
    await denied(updateDoc(doc(as('carol'), 'users/bob'), { followersCount: increment(1) }))
    await denied(updateDoc(doc(as('alice'), 'users/alice'), { followersCount: 5000 }))
    await denied(updateDoc(doc(as('carol'), 'posts/bobpost'), { shareCount: increment(1) }))
    await denied(updateDoc(doc(as('carol'), 'posts/bobpost'), { commentsCount: 99999 }))
    await denied(updateDoc(doc(as('carol'), 'communities/club'), { membersCount: 99999 }))
    await denied(updateDoc(doc(as('alice'), 'posts/clubpost'), { communityDeleted: true }))
  })
})

describe('rules: what clients may still do (allowed)', () => {
  test('create an empty progress doc; set collegeId (= profile) and profileCompletionPct; mark a badge seen', async () => {
    await ok(setDoc(doc(as('carol'), 'userProgress/carol'), { xp: 0, level: 1, campusPoints: 0, currentStreak: 0, longestStreak: 0, lastActivityDate: null, reputationScore: 0, profileCompletionPct: 0, contributionsCount: 0, badgeCount: 0, updatedAt: serverTimestamp() }))
    await ok(updateDoc(doc(as('alice'), 'userProgress/alice'), { collegeId: 'c1', profileCompletionPct: 80 }))
    await adb.doc('userBadges/alice/earned/rising_star').set({ badgeId: 'rising_star', seen: false })
    await ok(updateDoc(doc(as('alice'), 'userBadges/alice/earned/rising_star'), { seen: true }))
  })
  test('old app versions: follow/unfollow, comment, join/leave transactions (±1 counters) still work', async () => {
    await ok(runTransaction(as('alice'), async (t) => {
      t.set(doc(as('alice'), 'follows/alice_bob'), { followerId: 'alice', followingId: 'bob', createdAt: serverTimestamp() })
      t.update(doc(as('alice'), 'users/bob'), { followersCount: increment(1) })
      t.update(doc(as('alice'), 'users/alice'), { followingCount: increment(1) })
    }))
    await ok(runTransaction(as('carol'), async (t) => {
      t.update(doc(as('carol'), 'posts/bobpost'), { commentsCount: increment(1) })
      t.set(doc(collection(as('carol'), 'posts/bobpost/comments')), { userId: 'carol', text: 'hey', parentCommentId: null, replyCount: 0, likedBy: [], likesCount: 0, edited: false, editedAt: null, pinned: false, createdAt: serverTimestamp() })
    }))
    await ok(runTransaction(as('carol'), async (t) => {
      t.set(doc(as('carol'), 'communityMembers/club_carol'), { uid: 'carol', communityId: 'club', role: 'member', joinedAt: serverTimestamp() })
      t.update(doc(as('carol'), 'communities/club'), { membersCount: increment(1) })
    }))
  })
  test("the community owner marks its posts communityDeleted", () =>
    ok(updateDoc(doc(as('bob'), 'posts/clubpost'), { communityDeleted: true })))
})

describe('server: idempotent awards, caps, streaks, levels', () => {
  test('the same event awards once — retries and duplicate deliveries do nothing', async () => {
    const { gamification } = make()
    const a = await gamification.award('carol', 'post_created', 'post_created_p1')
    const b = await gamification.award('carol', 'post_created', 'post_created_p1')
    expect(a.awarded).toBe(true)
    expect(b).toMatchObject({ awarded: false, reason: 'duplicate' })
    expect((await progress('carol')).xp).toBe(25)
  })
  test('daily caps are enforced on the server (like_given: 30 a day)', async () => {
    const { gamification } = make()
    for (let i = 0; i < 30; i++) await gamification.award('carol', 'like_given', `like_given_p${i}_carol`)
    expect((await gamification.award('carol', 'like_given', 'like_given_p99_carol')).reason).toBe('daily-cap')
    expect((await progress('carol')).xp).toBe(60)
    clock += DAY
    expect((await gamification.award('carol', 'like_given', 'like_given_p100_carol')).awarded).toBe(true)
  })
  test('streak: next day +1; a missed day restarts at 1 (returning users still get XP); longest kept', async () => {
    const { gamification } = make()
    await gamification.award('alice', 'post_created', 'post_created_a1') // 2026-11-27, last active 11-26
    expect(await progress('alice')).toMatchObject({ currentStreak: 4, longestStreak: 5, lastActivityDate: '2026-11-27' })
    await gamification.award('alice', 'post_created', 'post_created_a2') // same day
    expect((await progress('alice')).currentStreak).toBe(4)
    clock += 3 * DAY // missed two days
    const r = await gamification.award('alice', 'post_created', 'post_created_a3')
    expect(r.awarded).toBe(true)
    expect(await progress('alice')).toMatchObject({ currentStreak: 1, longestStreak: 5, xp: 175 })
  })
  test('level is computed from XP on the server', async () => {
    expect(G.levelForXp(0)).toBe(1)
    expect(G.levelForXp(500)).toBe(5)
    expect(G.levelForXp(1500)).toBe(10)
    const { gamification } = make()
    await adb.doc('userProgress/carol').set({ xp: 490, level: 4 })
    await gamification.award('carol', 'post_created', 'post_created_lv')
    expect(await progress('carol')).toMatchObject({ xp: 515, level: 5 })
  })
})

describe('server: badges', () => {
  test('earned from server counts, once (idempotent); verified_campus on verification', async () => {
    const { gamification, triggers } = make()
    await adb.doc('userProgress/carol').set({ xp: 0, counts: { posts_created: 99 } })
    await gamification.award('carol', 'post_created', 'post_created_100')
    expect(await hasBadge('carol', 'top_writer')).toBe(true)
    await gamification.award('carol', 'post_created', 'post_created_101')
    expect((await progress('carol')).badgeCount).toBe(1)
    await triggers.onUserWritten({ before: { verifiedCampus: false }, after: { verifiedCampus: true }, params: { uid: 'carol' } })
    await triggers.onUserWritten({ before: { verifiedCampus: false }, after: { verifiedCampus: true }, params: { uid: 'carol' } }) // duplicate delivery
    expect(await hasBadge('carol', 'verified_campus')).toBe(true)
    expect((await progress('carol')).badgeCount).toBe(2)
  })
  test('a 7-day streak earns week_streak', async () => {
    const { gamification } = make()
    await adb.doc('userProgress/carol').set({ xp: 0, currentStreak: 6, longestStreak: 6, lastActivityDate: '2026-11-26' })
    await gamification.award('carol', 'comment_created', 'comment_created_x')
    expect(await hasBadge('carol', 'week_streak')).toBe(true)
  })
})

describe('server: counters come from the real records (forged values corrected)', () => {
  test('follow: counts recomputed (forged 1,000,000 corrected); XP once even after unfollow + re-follow', async () => {
    const { triggers } = make()
    await adb.doc('users/bob').update({ followersCount: 1000000 })
    await adb.doc('follows/alice_bob').set({ followerId: 'alice', followingId: 'bob' })
    await triggers.onFollowWritten({ before: null, after: { followerId: 'alice', followingId: 'bob' }, params: {} })
    expect((await user('bob')).followersCount).toBe(1)
    expect((await user('alice')).followingCount).toBe(1)
    await adb.doc('follows/alice_bob').delete()
    await triggers.onFollowWritten({ before: { followerId: 'alice', followingId: 'bob' }, after: null, params: {} })
    expect((await user('bob')).followersCount).toBe(0)
    await adb.doc('follows/alice_bob').set({ followerId: 'alice', followingId: 'bob' })
    await triggers.onFollowWritten({ before: null, after: { followerId: 'alice', followingId: 'bob' }, params: {} })
    expect((await progress('bob')).xp).toBe(5) // 'followed' once
  })
  test('comments and replies: counts recomputed; comment_received only for someone else', async () => {
    const { triggers } = make()
    await adb.doc('posts/bobpost').update({ commentsCount: 777 })
    await adb.doc('posts/bobpost/comments/c1').set({ userId: 'carol', parentCommentId: null, replyCount: 50 })
    await triggers.onCommentWritten({ before: null, after: { userId: 'carol', parentCommentId: null }, params: { postId: 'bobpost', commentId: 'c1' } })
    expect((await adb.doc('posts/bobpost').get()).data().commentsCount).toBe(1)
    await adb.doc('posts/bobpost/comments/r1').set({ userId: 'bob', parentCommentId: 'c1' })
    await triggers.onCommentWritten({ before: null, after: { userId: 'bob', parentCommentId: 'c1' }, params: { postId: 'bobpost', commentId: 'r1' } })
    expect((await adb.doc('posts/bobpost/comments/c1').get()).data().replyCount).toBe(1)
    expect(await progress('bob')).toMatchObject({ reputationScore: 2 }) // comment_received from carol, not from his own reply
  })
  test('members: count recomputed from memberships', async () => {
    const { triggers } = make()
    await adb.doc('communities/club').update({ membersCount: 99999 })
    await adb.doc('communityMembers/club_bob').set({ uid: 'bob', communityId: 'club', role: 'owner' })
    await adb.doc('communityMembers/club_carol').set({ uid: 'carol', communityId: 'club', role: 'member' })
    await triggers.onMemberWritten({ before: null, after: { uid: 'carol', communityId: 'club' }, params: {} })
    expect((await adb.doc('communities/club').get()).data().membersCount).toBe(2)
  })
  test('shares: one per person per post, counted from server-only markers; XP once', async () => {
    const { triggers } = make()
    const msg = { senderId: 'carol', type: 'shared_post', sharedPayload: { referenceId: 'bobpost', referenceType: 'post' } }
    await triggers.onMessageCreated({ data: msg, params: { chatId: 'x', messageId: 'm1' } })
    await triggers.onMessageCreated({ data: msg, params: { chatId: 'y', messageId: 'm2' } }) // shares again elsewhere
    await triggers.onMessageCreated({ data: { ...msg, senderId: 'alice' }, params: { chatId: 'z', messageId: 'm3' } })
    expect((await adb.doc('posts/bobpost').get()).data().shareCount).toBe(2)
    expect((await progress('carol')).campusPoints).toBe(5)
  })
  test('likes: like_given / like_received once per (post, person), even after unlike + relike', async () => {
    const { triggers } = make()
    const before = { userId: 'bob', likedBy: [] }
    await triggers.onPostWritten({ before, after: { userId: 'bob', likedBy: ['carol'] }, params: { postId: 'bobpost' } })
    await triggers.onPostWritten({ before: { userId: 'bob', likedBy: ['carol'] }, after: { userId: 'bob', likedBy: [] }, params: { postId: 'bobpost' } })
    await triggers.onPostWritten({ before, after: { userId: 'bob', likedBy: ['carol'] }, params: { postId: 'bobpost' } })
    expect((await progress('bob')).xp).toBe(2)
    expect((await progress('carol')).xp).toBe(2)
  })
})

// Existing data: a READ-ONLY audit first (no write mode); corrections need
// separate explicit approval.
describe('read-only recount tool (functions/scripts/recount-gamification.cjs)', () => {
  const tool = () => requireFn(path.join(FUNCTIONS, '..', 'scripts', 'recount-gamification.cjs'))
  test('reports forged counters, unsupported XP and too-high levels — and writes nothing', async () => {
    await adb.doc('users/bob').update({ followersCount: 1000000 })
    await adb.doc('follows/alice_bob').set({ followerId: 'alice', followingId: 'bob' })
    await adb.doc('userProgress/carol').set({ xp: 9000, level: 99 })
    await adb.doc('xpLog/carol/entries/e1').set({ xpAwarded: 25 })
    const { AggregateField } = requireFn('firebase-admin/firestore')
    const before = JSON.stringify([(await adb.doc('users/bob').get()).data(), (await adb.doc('userProgress/carol').get()).data()])
    const res = await tool().audit(adb, { AggregateField })
    expect(res.mode).toMatch(/READ-ONLY/)
    expect(res.all.suspicious).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'user', id: 'bob', field: 'followersCount', stored: 1000000, actual: 1 }),
      expect.objectContaining({ kind: 'progress', id: 'carol', field: 'xp', stored: 9000, actual: 25 }),
      expect.objectContaining({ kind: 'progress', id: 'carol', field: 'level', stored: 99 })
    ]))
    const after = JSON.stringify([(await adb.doc('users/bob').get()).data(), (await adb.doc('userProgress/carol').get()).data()])
    expect(after).toBe(before)
  })
  test('there is no write mode', () => {
    expect(() => tool().parseArgs(['node', 'x', '--project=p', '--execute'])).toThrow(/read-only/)
  })
})
