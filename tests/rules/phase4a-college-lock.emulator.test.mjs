// Phase 4A · WS4 verified-college lock (audit P1-2, decision D4). A verified
// student could change collegeId in Edit Profile and stay verified, appearing
// as a verified member of another college (badge, campus notices, Marketplace
// student identity, leaderboards). Now, while verifiedCampus is true:
//  - collegeId can't change (an Admin resets verification for a real move);
//  - the displayed college name can only stay the same or be that college's
//    canonical name (colleges/{collegeId}.name);
//  - verifiedCollegeId (written by the Admin verification functions) is
//    server-only;
//  - the leaderboard's userProgress.collegeId must equal the profile's.
import { afterAll, beforeEach, describe, test } from 'vitest'
import { doc, setDoc, updateDoc } from 'firebase/firestore'
import { denied, makeHarness, ok } from './phase4a-helpers.mjs'

const h = makeHarness('p4a-college')
const { adb, as } = h

beforeEach(async () => {
  await h.reset()
  await adb.doc('colleges/c1').set({ name: 'College One' })
  await adb.doc('colleges/c2').set({ name: 'College Two' })
  await h.seedUsers({
    alice: { college: 'College One', verifiedCollegeId: 'c1' },
    legacy: { college: 'College One' }, // verified before verifiedCollegeId existed
    fresh: { collegeId: null, college: null, verifiedCollegeId: 'c1' }, // verified, profile not finished yet
    dave: { verifiedCampus: false, college: 'College One' }
  })
  await adb.doc('userProgress/alice').set({ xp: 0, level: 1, collegeId: 'c1' })
})
afterAll(() => h.close())

describe('exploits (refused)', () => {
  test('a verified student switches collegeId (Edit Profile write shape)', () =>
    denied(updateDoc(doc(as('alice'), 'users/alice'), { displayName: 'Alice', collegeId: 'c2', college: 'College Two' })))
  test('a verified student switches only collegeId', () =>
    denied(updateDoc(doc(as('alice'), 'users/alice'), { collegeId: 'c2' })))
  test("a verified student keeps the id but shows another college's name", () =>
    denied(updateDoc(doc(as('alice'), 'users/alice'), { college: 'College Two' })))
  test('legacy verified account (no verifiedCollegeId) switches college', () =>
    denied(updateDoc(doc(as('legacy'), 'users/legacy'), { collegeId: 'c2', college: 'College Two' })))
  test('a verified account without a college yet picks a college other than the verified one', () =>
    denied(updateDoc(doc(as('fresh'), 'users/fresh'), { collegeId: 'c2', college: 'College Two' })))
  test('the owner writes verifiedCollegeId (on update or at sign-up)', async () => {
    await denied(updateDoc(doc(as('dave'), 'users/dave'), { verifiedCollegeId: 'c1' }))
    await denied(updateDoc(doc(as('alice'), 'users/alice'), { verifiedCollegeId: 'c2' }))
    await denied(setDoc(doc(as('newbie'), 'users/newbie'), { displayName: 'n', verifiedCampus: false, verifiedCollegeId: 'c1' }))
  })
  test("the leaderboard college (userProgress.collegeId) differs from the profile's", () =>
    denied(updateDoc(doc(as('alice'), 'userProgress/alice'), { collegeId: 'c2' })))
})

describe('legitimate (allowed)', () => {
  test('Edit Profile save by a verified student with the same college (other fields change)', () =>
    ok(updateDoc(doc(as('alice'), 'users/alice'), { displayName: 'Alice A', bio: 'hi', collegeId: 'c1', college: 'College One' })))
  test("the college name normalised to the college's canonical name", async () => {
    await adb.doc('users/alice').update({ college: 'college one (old spelling)' })
    await ok(updateDoc(doc(as('alice'), 'users/alice'), { collegeId: 'c1', college: 'College One' }))
  })
  test('a verified account without a college yet sets the verified college (onboarding)', () =>
    ok(updateDoc(doc(as('fresh'), 'users/fresh'), { collegeId: 'c1', college: 'College One', profileCompleted: true })))
  test('an unverified student changes college freely', () =>
    ok(updateDoc(doc(as('dave'), 'users/dave'), { collegeId: 'c2', college: 'College Two' })))
  test('after an Admin resets verification, the student can change college', async () => {
    await adb.doc('users/alice').update({ verifiedCampus: false })
    await ok(updateDoc(doc(as('alice'), 'users/alice'), { collegeId: 'c2', college: 'College Two' }))
  })
  test("the leaderboard college equal to the profile's", () =>
    ok(updateDoc(doc(as('alice'), 'userProgress/alice'), { collegeId: 'c1' })))
})
