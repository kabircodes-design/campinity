// Community / Club / Group profile pictures — manual Admin review (final product
// pass). Real photoReview.js on the Firestore emulator, in-memory Storage fake
// (same harness as phase4a-photo-review). Covers:
//  - rules: no client can set community.icon / chat.groupAvatar to a URL or
//    path (only keep or clear), new communities start without an icon,
//    the review status ({communities|chats}/{id}/photoReview/status) is
//    readable only by managers / group members — and reads as EMPTY (not
//    denied) before it exists (denied listens crashed the Firestore SDK);
//  - submit for all three entity types, authorization (owner/admin only, not
//    members, not suspended, not another entity), invalid input;
//  - pending keeps the previous approved picture; approve publishes; reject
//    never replaces it; replacement; withdrawal; demoted submitter; deleted
//    entity; concurrent approvals; the Admin queue labels the entity type;
//  - createGroupChat no longer accepts an arbitrary avatar URL.
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import path from 'node:path'
import { doc, getDoc, setDoc, updateDoc } from 'firebase/firestore'
import { denied, FUNCTIONS, makeHarness, ok, requireFn } from './phase4a-helpers.mjs'

const h = makeHarness('entity-photo')
const { adb, as, FieldValue } = h
class HttpsError extends Error { constructor(code, message, details) { super(message); this.code = code; this.details = details } }

function fakeBucket() {
  const files = new Map()
  return {
    name: 'demo-bucket',
    files,
    file: (p) => ({
      path: p,
      exists: async () => [files.has(p)],
      getMetadata: async () => [{ size: String(files.get(p)?.bytes.length || 0), contentType: files.get(p)?.contentType || 'image/jpeg' }],
      download: async () => [files.get(p).bytes],
      copy: async (dest) => { if (!files.has(p)) throw new Error('no such file'); files.set(dest.path, { ...files.get(p) }) },
      delete: async () => { files.delete(p) },
      setMetadata: async (m) => { files.set(p, { ...files.get(p), meta: m }) }
    })
  }
}
let b, review, clock
const make = () => {
  const { makePhotoReview } = requireFn(path.join(FUNCTIONS, 'photoReview.js'))
  let n = 0
  return makePhotoReview({ db: adb, bucket: () => b, FieldValue, HttpsError, limiter: null, limits: null, randomUUID: () => `tok-${++n}`, now: () => clock, log: { error: () => {} } })
}
let seq = 0
const upload = (uid, bytes = 'IMG') => { const p = `quarantine/profilePhotos/${uid}/${++seq}.jpg`; b.files.set(p, { bytes: Buffer.from(bytes + seq), contentType: 'image/jpeg' }); return p }
const submit = (uid, target, entityId, q = upload(uid)) => review.submit({ auth: { uid }, data: { quarantinePath: q, target, entityId } })
const cancel = (uid, target, entityId) => review.cancel({ auth: { uid }, data: { target, entityId } })
const approve = (submissionId) => review.adminReview({ submissionId, decision: 'approved' })
const reject = (submissionId, reason = 'Not appropriate for a campus group') => review.adminReview({ submissionId, decision: 'rejected', reason })
const data = async (p) => (await adb.doc(p).get()).data()
const OLD_ICON = 'https://firebasestorage.googleapis.com/v0/b/demo-bucket/o/communityIcons%2Fc-rob%2Fold.jpg?alt=media&token=t0'
const OLD_GROUP = 'chatMedia/g1/ana/old-groupAvatar.jpg'

beforeEach(async () => {
  await h.reset()
  b = fakeBucket()
  clock = Date.now()
  review = make()
  await h.seedUsers({ ana: {}, ben: {}, cy: {}, dee: {}, sus: { moderationStatus: 'suspended' } })
  // community: ana owns, ben admin, cy member; club: dee owns; group: ana admin, ben member, cy outsider
  await adb.doc('communities/c-rob').set({ name: 'Robotics', handle: 'robotics', type: 'custom', privacy: 'public', ownerId: 'ana', admins: ['ben'], moderators: [], membersCount: 3, icon: OLD_ICON, coverImage: 'https://cover.example/c.jpg' })
  await adb.doc('communities/club-chess').set({ name: 'Chess Club', handle: 'chess', type: 'official_club', privacy: 'private', ownerId: 'dee', admins: [], moderators: [], membersCount: 2, icon: '' })
  await adb.doc('communities/c-sus').set({ name: 'Suspended owner', type: 'custom', privacy: 'public', ownerId: 'sus', admins: [], moderators: [], membersCount: 1, icon: '' })
  await adb.doc('chats/g1').set({ type: 'group', groupName: 'Study group', participants: ['ana', 'ben'], admins: ['ana'], groupAvatar: OLD_GROUP, status: 'accepted' })
})
afterAll(() => h.close())

describe('rules: pictures only through review', () => {
  test('exploit: an owner/admin points community.icon at an arbitrary URL', async () => {
    await denied(updateDoc(doc(as('ana'), 'communities/c-rob'), { icon: 'https://evil.example/x.jpg' }))
    await denied(updateDoc(doc(as('ben'), 'communities/c-rob'), { icon: 'https://evil.example/x.jpg' }))
  })
  test('legit: managers clear (remove) the picture; other edits keep working; the cover is untouched by this', async () => {
    await ok(updateDoc(doc(as('ben'), 'communities/c-rob'), { description: 'We build robots' }))
    await ok(updateDoc(doc(as('ana'), 'communities/c-rob'), { coverImage: 'https://cover.example/new.jpg' }))
    await ok(updateDoc(doc(as('ana'), 'communities/c-rob'), { icon: '' }))
    expect((await data('communities/c-rob')).icon).toBe('')
  })
  test('exploit: a new community created with an icon URL', async () => {
    await denied(setDoc(doc(as('cy'), 'communities/new1'), { name: 'X', ownerId: 'cy', admins: [], moderators: [], membersCount: 0, icon: 'https://evil.example/x.jpg' }))
    await ok(setDoc(doc(as('cy'), 'communities/new2'), { name: 'X', ownerId: 'cy', admins: [], moderators: [], membersCount: 0, icon: '' }))
  })
  test('exploit: a group admin sets groupAvatar to any path/URL; legit: clear it', async () => {
    await denied(updateDoc(doc(as('ana'), 'chats/g1'), { groupAvatar: 'chatMedia/g1/ana/unreviewed.jpg' }))
    await denied(updateDoc(doc(as('ana'), 'chats/g1'), { groupAvatar: 'https://evil.example/x.jpg' }))
    await denied(updateDoc(doc(as('ben'), 'chats/g1'), { groupAvatar: '' })) // members still can't change group info
    await ok(updateDoc(doc(as('ana'), 'chats/g1'), { groupAvatar: '' }))
  })
  test('review status: managers (community) / members (group) read it; others cannot; nobody writes it', async () => {
    await submit('ben', 'communityIcon', 'c-rob')
    await submit('ana', 'groupAvatar', 'g1')
    await ok(getDoc(doc(as('ana'), 'communities/c-rob/photoReview/status')))
    await ok(getDoc(doc(as('ben'), 'communities/c-rob/photoReview/status')))
    await denied(getDoc(doc(as('cy'), 'communities/c-rob/photoReview/status')))
    await ok(getDoc(doc(as('ben'), 'chats/g1/photoReview/status')))
    await denied(getDoc(doc(as('cy'), 'chats/g1/photoReview/status')))
    await denied(setDoc(doc(as('ana'), 'communities/c-rob/photoReview/status'), { status: 'approved', entityKind: 'community', entityId: 'c-rob' }))
    await denied(updateDoc(doc(as('ana'), 'chats/g1/photoReview/status'), { status: 'approved' }))
  })
  test('device regression: before any submission the status reads as missing for managers (never permission-denied)', async () => {
    const s1 = await getDoc(doc(as('dee'), 'communities/club-chess/photoReview/status')).catch((e) => e) // dee owns the club
    expect(s1.code).toBeUndefined()
    expect(s1.exists()).toBe(false)
    await denied(getDoc(doc(as('ana'), 'communities/club-chess/photoReview/status'))) // ana manages another community, not this club
    const s2 = await getDoc(doc(as('ben'), 'chats/g1/photoReview/status')).catch((e) => e)
    expect(s2.exists()).toBe(false)
    await denied(getDoc(doc(as('cy'), 'communities/c-rob/photoReview/status'))) // non-managers still can't
  })
})

describe('submit: who may, and input validation', () => {
  test('owner and admin of a community, owner of a club, admin of a group → pending; nothing published yet', async () => {
    for (const [uid, target, id] of [['ana', 'communityIcon', 'c-rob'], ['ben', 'communityIcon', 'c-rob'], ['dee', 'communityIcon', 'club-chess'], ['ana', 'groupAvatar', 'g1']]) {
      const r = await submit(uid, target, id)
      expect(r.status).toBe('pending')
    }
    expect((await data('communities/c-rob')).icon).toBe(OLD_ICON) // previous approved picture still shown
    expect((await data('communities/club-chess')).icon).toBe('') // default avatar until approval
    expect((await data('chats/g1')).groupAvatar).toBe(OLD_GROUP)
    const st = await data('communities/c-rob/photoReview/status')
    expect(st).toMatchObject({ status: 'pending', entityKind: 'community', entityId: 'c-rob', target: 'communityIcon', uid: 'ben' })
  })
  test('refused: plain members, outsiders, a suspended owner, another entity, a missing entity', async () => {
    await expect(submit('cy', 'communityIcon', 'c-rob')).rejects.toMatchObject({ code: 'permission-denied' })
    await expect(submit('ana', 'communityIcon', 'club-chess')).rejects.toMatchObject({ code: 'permission-denied' })
    await expect(submit('ben', 'groupAvatar', 'g1')).rejects.toMatchObject({ code: 'permission-denied' }) // member, not admin
    await expect(submit('cy', 'groupAvatar', 'g1')).rejects.toMatchObject({ code: 'permission-denied' })
    await expect(submit('sus', 'communityIcon', 'c-sus')).rejects.toMatchObject({ code: 'permission-denied' })
    await expect(submit('ana', 'communityIcon', 'nope')).rejects.toMatchObject({ code: 'not-found' })
    expect(await data('communities/c-rob/photoReview/status')).toBeUndefined()
  })
  test('refused: bad entity id, unknown target, someone else\'s upload, path tricks, wrong file type or size', async () => {
    await expect(submit('ana', 'communityIcon', '../users/ana')).rejects.toMatchObject({ code: 'invalid-argument' })
    await expect(submit('ana', 'communityIcon', undefined)).rejects.toMatchObject({ code: 'invalid-argument' })
    await expect(submit('ana', 'coverImage', 'c-rob')).rejects.toMatchObject({ code: 'invalid-argument' })
    await expect(submit('ana', 'communityIcon', 'c-rob', upload('ben'))).rejects.toMatchObject({ code: 'permission-denied' })
    await expect(submit('ana', 'communityIcon', 'c-rob', 'quarantine/profilePhotos/ana/../ben/1.jpg')).rejects.toMatchObject({ code: 'permission-denied' })
    const pdf = 'quarantine/profilePhotos/ana/doc.pdf'
    b.files.set(pdf, { bytes: Buffer.from('%PDF'), contentType: 'application/pdf' })
    await expect(submit('ana', 'communityIcon', 'c-rob', pdf)).rejects.toMatchObject({ code: 'invalid-argument' })
    const big = 'quarantine/profilePhotos/ana/big.jpg'
    b.files.set(big, { bytes: Buffer.alloc(11 * 1024 * 1024), contentType: 'image/jpeg' })
    await expect(submit('ana', 'communityIcon', 'c-rob', big)).rejects.toMatchObject({ code: 'invalid-argument' })
  })
})

describe('Admin review', () => {
  test('approve (community): publishes a server-owned copy and sets icon; cover untouched', async () => {
    const { submissionId } = await submit('ben', 'communityIcon', 'c-rob')
    const r = await approve(submissionId)
    expect(r.status).toBe('approved')
    const c = await data('communities/c-rob')
    expect(c.icon).toMatch(/^https:\/\/firebasestorage\.googleapis\.com\/v0\/b\/demo-bucket\/o\/communityIcons%2Fc-rob%2F.+\?alt=media&token=tok-/)
    expect(c.coverImage).toBe('https://cover.example/c.jpg')
    expect([...b.files.keys()].some((k) => k.startsWith('photoReviews/'))).toBe(false)
    expect((await data('communities/c-rob/photoReview/status')).status).toBe('approved')
  })
  test('approve (club, private): published into the club; (group): a PRIVATE chat-media path', async () => {
    const club = await submit('dee', 'communityIcon', 'club-chess')
    await approve(club.submissionId)
    expect((await data('communities/club-chess')).icon).toMatch(/communityIcons%2Fclub-chess%2F/)
    const grp = await submit('ana', 'groupAvatar', 'g1')
    await approve(grp.submissionId)
    const g = await data('chats/g1')
    expect(g.groupAvatar).toMatch(/^chatMedia\/g1\/ana\/\d+-groupAvatar-.+\.jpg$/) // path, not a public URL
    expect(b.files.has(g.groupAvatar)).toBe(true)
  })
  test('reject: the previous approved picture stays; reason recorded', async () => {
    const { submissionId } = await submit('ana', 'groupAvatar', 'g1')
    const r = await reject(submissionId)
    expect(r.status).toBe('rejected')
    expect((await data('chats/g1')).groupAvatar).toBe(OLD_GROUP)
    expect(await data('chats/g1/photoReview/status')).toMatchObject({ status: 'rejected', rejectionReason: 'Not appropriate for a campus group' })
    await expect(review.adminReview({ submissionId, decision: 'rejected', reason: 'x' })).rejects.toMatchObject({ code: 'invalid-argument' })
  })
  test('replacement: a newer submission (any manager) cancels the older pending one; only the newer can be approved', async () => {
    const first = await submit('ana', 'communityIcon', 'c-rob')
    const second = await submit('ben', 'communityIcon', 'c-rob')
    expect((await data(`profilePhotoSubmissions/${first.submissionId}`))).toMatchObject({ status: 'cancelled', cancelReason: 'replaced' })
    await expect(approve(first.submissionId)).rejects.toMatchObject({ code: 'failed-precondition' })
    expect((await data('communities/c-rob')).icon).toBe(OLD_ICON)
    await approve(second.submissionId)
    expect((await data('communities/c-rob')).icon).not.toBe(OLD_ICON)
  })
  test('withdraw: another manager may withdraw it; a member may not; it can no longer be approved', async () => {
    const { submissionId } = await submit('ana', 'communityIcon', 'c-rob')
    await expect(cancel('cy', 'communityIcon', 'c-rob')).rejects.toMatchObject({ code: 'permission-denied' })
    expect((await cancel('ben', 'communityIcon', 'c-rob')).status).toBe('cancelled')
    await expect(approve(submissionId)).rejects.toMatchObject({ code: 'failed-precondition' })
    expect((await data('communities/c-rob')).icon).toBe(OLD_ICON)
  })
  test('submitter demoted before review → not published (cancelled), picture unchanged', async () => {
    const { submissionId } = await submit('ben', 'communityIcon', 'c-rob')
    await adb.doc('communities/c-rob').update({ admins: [] })
    expect(await approve(submissionId)).toMatchObject({ status: 'cancelled', reason: 'submitter-not-manager' })
    expect((await data('communities/c-rob')).icon).toBe(OLD_ICON)
    expect([...b.files.keys()].some((k) => k.startsWith('communityIcons/'))).toBe(false) // nothing left published
  })
  test('group admin who left the group → not published', async () => {
    const { submissionId } = await submit('ana', 'groupAvatar', 'g1')
    await adb.doc('chats/g1').update({ participants: ['ben'] })
    expect(await approve(submissionId)).toMatchObject({ status: 'cancelled', reason: 'submitter-not-manager' })
    expect((await data('chats/g1')).groupAvatar).toBe(OLD_GROUP)
  })
  test('entity deleted before review → cancelled, nothing recreated', async () => {
    const { submissionId } = await submit('dee', 'communityIcon', 'club-chess')
    await adb.doc('communities/club-chess').delete()
    expect(await approve(submissionId)).toMatchObject({ status: 'cancelled', reason: 'entity-deleted' })
    expect(await data('communities/club-chess')).toBeUndefined()
  })
  test('concurrent approvals / replay: exactly one publishes', async () => {
    const { submissionId } = await submit('ana', 'communityIcon', 'c-rob')
    const results = await Promise.allSettled([approve(submissionId), approve(submissionId), approve(submissionId)])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    await expect(approve(submissionId)).rejects.toMatchObject({ code: 'failed-precondition' })
    expect([...b.files.keys()].filter((k) => k.startsWith('communityIcons/'))).toHaveLength(1)
  })
  test('the Admin queue says what each picture is for (Community / Club / Group) with context', async () => {
    await submit('ana', 'communityIcon', 'c-rob')
    await submit('dee', 'communityIcon', 'club-chess')
    await submit('ana', 'groupAvatar', 'g1')
    const { items } = await review.adminList({ status: 'pending' })
    const byKind = Object.fromEntries(items.map((i) => [i.entity?.kind, i.entity]))
    expect(byKind.community).toMatchObject({ id: 'c-rob', name: 'Robotics', privacy: 'public', hasCurrentPicture: true })
    expect(byKind.club).toMatchObject({ id: 'club-chess', name: 'Chess Club', privacy: 'private', hasCurrentPicture: false })
    expect(byKind.group).toMatchObject({ id: 'g1', name: 'Study group', membersCount: 2, hasCurrentPicture: true })
  })
  test('existing student photo review is unchanged (no entity fields)', async () => {
    const r = await review.submit({ auth: { uid: 'cy' }, data: { quarantinePath: upload('cy') } })
    await approve(r.submissionId)
    expect((await data('users/cy')).avatar).toMatch(/campusAvatars%2Fcy%2F/)
    expect(await data('profilePhotoStatus/cy_photo')).toMatchObject({ status: 'approved' })
  })
})

describe('group creation', () => {
  test('createGroupChat ignores an avatar URL (photos only through review)', async () => {
    const { makeGroupChats } = requireFn(path.join(FUNCTIONS, 'groupChats.js'))
    const groups = makeGroupChats({ db: adb, FieldValue, HttpsError })
    const r = await groups.createGroup({ auth: { uid: 'ana' }, data: { memberUids: ['ben', 'cy'], groupName: 'New group', groupAvatar: 'https://evil.example/x.jpg' } })
    expect((await data(`chats/${r.chatId}`)).groupAvatar).toBe('')
  })
})
