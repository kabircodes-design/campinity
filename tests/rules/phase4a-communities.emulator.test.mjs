// Phase 4A · WS3 private-community membership and role integrity (audit P1-5).
// communityMembers create let a user write their OWN membership for ANY
// community (private ones included) with ANY role, under ANY document id, and
// let owners/admins add anyone without a join request. Now:
//  - the document id is always {communityId}_{uid};
//  - self-join only as 'member' and only for a non-private community;
//  - the 'owner' membership only together with creating the community;
//  - owners/admins add a member only by approving a pending join request
//    (deleted in the same write) — never an arbitrary user, never staff role;
//  - a membership's uid/communityId can't be rewritten, and only the
//    community owner can hand out 'owner'.
// Members-only CONTENT for private communities (decision D3) is separate.
import { afterAll, beforeEach, describe, test } from 'vitest'
import { doc, increment, runTransaction, serverTimestamp, setDoc, updateDoc, writeBatch, collection } from 'firebase/firestore'
import { denied, makeHarness, ok } from './phase4a-helpers.mjs'

const h = makeHarness('p4a-communities')
const { adb, as } = h
const member = (cid, uid, role = 'member') => ({ uid, communityId: cid, role, joinedAt: serverTimestamp() })

beforeEach(async () => {
  await h.reset()
  await h.seedUsers({ owner: {}, mod: {}, carol: {}, dave: {}, banned: {} })
  await adb.doc('communities/priv').set({ name: 'Private', ownerId: 'owner', admins: ['mod'], moderators: [], privacy: 'private', membersCount: 2 })
  await adb.doc('communities/pub').set({ name: 'Public', ownerId: 'owner', admins: ['mod'], moderators: [], privacy: 'public', membersCount: 2 })
  await adb.doc('communityMembers/priv_owner').set({ uid: 'owner', communityId: 'priv', role: 'owner' })
  await adb.doc('communityMembers/pub_owner').set({ uid: 'owner', communityId: 'pub', role: 'owner' })
  await adb.doc('communityMembers/pub_dave').set({ uid: 'dave', communityId: 'pub', role: 'member' })
  await adb.doc('communityBans/pub_banned').set({ communityId: 'pub', uid: 'banned' })
})
afterAll(() => h.close())

describe('exploits (refused)', () => {
  test('self-join a PRIVATE community as member (bypassing the join request)', () =>
    denied(setDoc(doc(as('carol'), 'communityMembers/priv_carol'), member('priv', 'carol'))))
  test("self-join a private community as 'admin'", () =>
    denied(setDoc(doc(as('carol'), 'communityMembers/priv_carol'), member('priv', 'carol', 'admin'))))
  test("self-join a PUBLIC community with a staff role ('admin' / 'owner' / 'moderator')", async () => {
    for (const role of ['admin', 'owner', 'moderator']) await denied(setDoc(doc(as('carol'), 'communityMembers/pub_carol'), member('pub', 'carol', role)))
  })
  test('a membership under an arbitrary document id (defeats the ban lookup)', async () => {
    await denied(setDoc(doc(as('carol'), 'communityMembers/anything-123'), member('pub', 'carol')))
    await denied(setDoc(doc(as('banned'), 'communityMembers/x-banned'), member('pub', 'banned')))
  })
  test('an admin adds someone who never asked to join', () =>
    denied(setDoc(doc(as('mod'), 'communityMembers/priv_carol'), member('priv', 'carol'))))
  test('an admin "approves" a request but makes the member an admin', async () => {
    await adb.doc('communityRequests/priv_carol').set({ uid: 'carol', communityId: 'priv', status: 'pending' })
    const b = writeBatch(as('mod'))
    b.set(doc(as('mod'), 'communityMembers/priv_carol'), member('priv', 'carol', 'admin'))
    b.delete(doc(as('mod'), 'communityRequests/priv_carol'))
    await denied(b.commit())
  })
  test("a second 'owner' membership for an existing community", () =>
    denied(setDoc(doc(as('owner'), 'communityMembers/pub_owner2'), member('pub', 'owner', 'owner'))))
  test("rewriting a membership to another user / community, or an admin granting 'owner'", async () => {
    await denied(updateDoc(doc(as('mod'), 'communityMembers/pub_dave'), { uid: 'carol' }))
    await denied(updateDoc(doc(as('mod'), 'communityMembers/pub_dave'), { communityId: 'priv' }))
    await denied(updateDoc(doc(as('mod'), 'communityMembers/pub_dave'), { role: 'owner' }))
  })
})

describe('legitimate flows (allowed)', () => {
  test('join a public community (joinCommunity transaction shape)', () =>
    ok(runTransaction(as('carol'), async (t) => {
      t.set(doc(as('carol'), 'communityMembers/pub_carol'), member('pub', 'carol'))
      t.update(doc(as('carol'), 'communities/pub'), { membersCount: increment(1) })
    })))
  test('request to join a private community, then an admin accepts (acceptRequest shape)', async () => {
    await ok(setDoc(doc(as('carol'), 'communityRequests/priv_carol'), { uid: 'carol', communityId: 'priv', status: 'pending', requestedAt: serverTimestamp() }))
    await ok(runTransaction(as('mod'), async (t) => {
      await t.get(doc(as('mod'), 'communityRequests/priv_carol'))
      t.set(doc(as('mod'), 'communityMembers/priv_carol'), member('priv', 'carol'))
      t.update(doc(as('mod'), 'communities/priv'), { membersCount: increment(1) })
      t.delete(doc(as('mod'), 'communityRequests/priv_carol'))
    }))
  })
  test("create a community with the owner's membership (createCommunity transaction shape)", async () => {
    const ref = doc(collection(as('carol'), 'communities'))
    await ok(runTransaction(as('carol'), async (t) => {
      t.set(doc(as('carol'), 'communityHandles/carols-club'), { communityId: ref.id, uid: 'carol' })
      t.set(ref, { name: "Carol's club", handle: 'carols-club', privacy: 'private', ownerId: 'carol', admins: [], moderators: [], membersCount: 1, createdAt: serverTimestamp() })
      t.set(doc(as('carol'), `communityMembers/${ref.id}_carol`), member(ref.id, 'carol', 'owner'))
    }))
  })
  test('the owner promotes a member; a member mutes their own membership; a member leaves', async () => {
    await ok(updateDoc(doc(as('owner'), 'communityMembers/pub_dave'), { role: 'admin' }))
    await ok(updateDoc(doc(as('dave'), 'communityMembers/pub_dave'), { muted: true }))
    await ok(runTransaction(as('dave'), async (t) => {
      t.delete(doc(as('dave'), 'communityMembers/pub_dave'))
      t.update(doc(as('dave'), 'communities/pub'), { membersCount: increment(-1) })
    }))
  })
  test('ownership transfer by the owner (transferOwnership shape)', async () => {
    const b = writeBatch(as('owner'))
    b.update(doc(as('owner'), 'communityMembers/pub_dave'), { role: 'owner' })
    b.update(doc(as('owner'), 'communityMembers/pub_owner'), { role: 'admin' })
    await ok(b.commit())
  })
})
