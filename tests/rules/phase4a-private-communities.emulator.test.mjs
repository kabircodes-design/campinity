// Phase 4A · D3 members-only private-community content. Before: "private"
// only gated JOINING — private-community posts were stored as public, their
// comments, poll votes and the community's announcements were readable by any
// signed-in user, and anyone verified could post into a private community.
// Now:
//  - posts in a private community are visibility 'members' (home/profile
//    feeds query visibility == 'public', so they never include them);
//  - a 'members' post — and its comments and poll votes — is readable only by
//    the community's approved members and staff (owner / admins / moderators);
//  - a private community's announcements likewise;
//  - only members/staff can post into a private community, and only as
//    'members' (never as a public post);
//  - the community feed queries carry a visibility filter, which also fixes
//    the feed query that the previous rules refused outright.
// Pending applicants, rejected/removed users and outsiders get nothing.
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
import { addDoc, collection, doc, getDoc, getDocs, limit, orderBy, query, serverTimestamp, setDoc, where } from 'firebase/firestore'
import { denied, makeHarness, ok } from './phase4a-helpers.mjs'

const h = makeHarness('p4a-private-communities')
const { adb, as, Timestamp } = h
const post = (uid, communityId, visibility, extra = {}) => ({ userId: uid, text: 'hello', visibility, ...(communityId ? { communityId } : {}), likedBy: [], likesCount: 0, commentsCount: 0, createdAt: serverTimestamp(), ...extra })
const feed = (c, communityId, visibilities) => getDocs(query(collection(c, 'posts'), where('communityId', '==', communityId),
  visibilities.length === 1 ? where('visibility', '==', visibilities[0]) : where('visibility', 'in', visibilities), orderBy('createdAt', 'desc'), limit(20)))

beforeEach(async () => {
  await h.reset()
  await h.seedUsers({ owner: {}, adm: {}, modr: {}, member: {}, applicant: {}, outsider: {}, removed: {} })
  await adb.doc('communities/priv').set({ name: 'Private', ownerId: 'owner', admins: ['adm'], moderators: ['modr'], privacy: 'private', membersCount: 2 })
  await adb.doc('communities/pub').set({ name: 'Public', ownerId: 'owner', admins: [], moderators: [], privacy: 'public', membersCount: 1 })
  await adb.doc('communityMembers/priv_owner').set({ uid: 'owner', communityId: 'priv', role: 'owner' })
  await adb.doc('communityMembers/priv_member').set({ uid: 'member', communityId: 'priv', role: 'member' })
  await adb.doc('communityMembers/pub_member').set({ uid: 'member', communityId: 'pub', role: 'member' })
  await adb.doc('communityRequests/priv_applicant').set({ uid: 'applicant', communityId: 'priv', status: 'pending' })
  const t = Timestamp.now()
  await adb.doc('posts/privpost').set({ userId: 'member', text: 'members only', visibility: 'members', communityId: 'priv', likedBy: [], likesCount: 0, createdAt: t })
  await adb.doc('posts/privpost/comments/c1').set({ userId: 'member', text: 'secret reply', parentCommentId: null, replyCount: 0, likedBy: [], likesCount: 0 })
  await adb.doc('posts/privpost/pollVotes/member').set({ optionId: 'a' })
  await adb.doc('posts/pubpost').set({ userId: 'member', text: 'hi all', visibility: 'public', communityId: 'pub', likedBy: [], likesCount: 0, createdAt: t })
  await adb.doc('posts/homepost').set({ userId: 'outsider', text: 'home', visibility: 'public', likedBy: [], likesCount: 0, createdAt: t })
  await adb.doc('communities/priv/announcements/a1').set({ authorUid: 'owner', text: 'members meeting at 6', createdAt: t })
  await adb.doc('communities/pub/announcements/a1').set({ authorUid: 'owner', text: 'open day', createdAt: t })
})
afterAll(() => h.close())

describe('exploits (refused): non-members read or post private content', () => {
  test.each([['outsider'], ['applicant'], ['removed']])('%s reads a members-only post, its comments, its poll votes', async (u) => {
    await denied(getDoc(doc(as(u), 'posts/privpost')))
    await denied(getDocs(collection(as(u), 'posts/privpost/comments')))
    await denied(getDoc(doc(as(u), 'posts/privpost/pollVotes/member')))
  })
  test.each([['outsider'], ['applicant']])("%s lists the private community's feed or its announcements", async (u) => {
    await denied(feed(as(u), 'priv', ['public', 'members']))
    await denied(getDocs(collection(as(u), 'communities/priv/announcements')))
  })
  test('a non-member posts into a private community', () =>
    denied(addDoc(collection(as('outsider'), 'posts'), post('outsider', 'priv', 'members'))))
  test("a member posts into a private community as PUBLIC (would leak it to every feed)", () =>
    denied(addDoc(collection(as('member'), 'posts'), post('member', 'priv', 'public'))))
  test("a members-only post outside any community, or 'members' in a public community", async () => {
    await denied(addDoc(collection(as('member'), 'posts'), post('member', undefined, 'members')))
    await denied(addDoc(collection(as('member'), 'posts'), post('member', 'pub', 'members')))
  })
})

describe('legitimate access (allowed)', () => {
  test.each([['member'], ['owner'], ['adm'], ['modr']])('%s reads the members-only post, comments, votes, feed and announcements', async (u) => {
    await ok(getDoc(doc(as(u), 'posts/privpost')))
    await ok(getDocs(collection(as(u), 'posts/privpost/comments')))
    await ok(getDoc(doc(as(u), 'posts/privpost/pollVotes/member')))
    const s = await feed(as(u), 'priv', ['public', 'members'])
    expect(s.docs.map((d) => d.id)).toEqual(['privpost'])
    await ok(getDocs(collection(as(u), 'communities/priv/announcements')))
  })
  test('public communities stay public: anyone reads posts, the feed (fixed) and announcements', async () => {
    await ok(getDoc(doc(as('outsider'), 'posts/pubpost')))
    const s = await feed(as('outsider'), 'pub', ['public'])
    expect(s.docs.map((d) => d.id)).toEqual(['pubpost'])
    await ok(getDocs(collection(as('outsider'), 'communities/pub/announcements')))
  })
  test('the home feed (visibility == public) works and never contains members-only posts', async () => {
    const s = await getDocs(query(collection(as('outsider'), 'posts'), where('visibility', '==', 'public'), orderBy('createdAt', 'desc'), limit(20)))
    expect(s.docs.map((d) => d.id).sort()).toEqual(['homepost', 'pubpost'])
  })
  test('members post into the private community as members-only; anyone posts publicly elsewhere', async () => {
    await ok(addDoc(collection(as('member'), 'posts'), post('member', 'priv', 'members')))
    await ok(addDoc(collection(as('owner'), 'posts'), post('owner', 'priv', 'members')))
    await ok(addDoc(collection(as('member'), 'posts'), post('member', 'pub', 'public')))
    await ok(addDoc(collection(as('outsider'), 'posts'), post('outsider', undefined, 'public')))
  })
  test('a member comments on a members-only post', () =>
    ok(setDoc(doc(as('member'), 'posts/privpost/comments/c2'), { userId: 'member', text: 'hi', parentCommentId: null, replyCount: 0, likedBy: [], likesCount: 0, edited: false, editedAt: null, pinned: false, createdAt: serverTimestamp() })))
})

// Photos of members-only posts: communityMedia/{communityId}/{uid}/… — no
// public link; short-lived URLs only for members/staff (getPrivateMediaUrls).
describe('private-community photos (server authorization)', () => {
  const PATH = 'communityMedia/priv/member/1-photo.jpg'
  const media = () => {
    const { requireFn, FUNCTIONS } = h.__helpers
    const { makePrivateMedia } = requireFn(`${FUNCTIONS}/privateMedia.js`)
    class HttpsError extends Error { constructor(code, m) { super(m); this.code = code } }
    const bucket = { file: () => ({ getSignedUrl: async () => { throw new Error('no signing') } }) }
    return makePrivateMedia({ db: adb, bucket, HttpsError, mode: 'proxy' })
  }
  const urlsFor = async (uid) => (await media().handle({ auth: { uid }, data: { paths: [PATH] } }, { proxyBase: 'https://proxy.test/mediaProxy' })).urls
  test.each([['outsider'], ['applicant'], ['removed']])('%s gets no URL', async (u) => {
    expect(await urlsFor(u)).toEqual({})
  })
  test.each([['member'], ['owner'], ['adm'], ['modr']])('%s gets a short-lived URL', async (u) => {
    expect((await urlsFor(u))[PATH].url).toMatch(/^https:\/\/proxy\.test\/mediaProxy\?t=/)
  })
})

// Existing posts in private communities predate D3 (stored as public). The
// backfill is DRY RUN by default; writing needs separate owner approval.
describe('legacy backfill script (functions/scripts/backfill-private-community-posts.cjs)', () => {
  test('dry run lists exactly the public posts of private communities and writes nothing', async () => {
    await adb.doc('posts/legacy1').set({ userId: 'member', text: 'old', visibility: 'public', communityId: 'priv', image: 'https://x/1.jpg', createdAt: Timestamp.now() })
    const { run } = require(`${h.__helpers.FUNCTIONS}/../scripts/backfill-private-community-posts.cjs`)
    const res = await run(adb, { execute: false })
    expect(res.changes.map((c) => c.postId)).toEqual(['legacy1'])
    expect(res.withImages).toEqual(['legacy1'])
    expect((await adb.doc('posts/legacy1').get()).data().visibility).toBe('public')
    expect((await adb.doc('posts/pubpost').get()).data().visibility).toBe('public')
  })
  test('execute (emulator only here) changes only those posts to members-only', async () => {
    await adb.doc('posts/legacy1').set({ userId: 'member', text: 'old', visibility: 'public', communityId: 'priv', createdAt: Timestamp.now() })
    const { run } = require(`${h.__helpers.FUNCTIONS}/../scripts/backfill-private-community-posts.cjs`)
    await run(adb, { execute: true })
    expect((await adb.doc('posts/legacy1').get()).data().visibility).toBe('members')
    expect((await adb.doc('posts/pubpost').get()).data().visibility).toBe('public')
    await denied(getDoc(doc(as('outsider'), 'posts/legacy1')))
  })
})
