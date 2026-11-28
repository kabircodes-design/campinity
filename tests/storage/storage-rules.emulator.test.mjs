// storage.rules — private media (chat media, story media) against the
// Storage + Firestore emulators together (cross-service rules). Demo project.
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { initializeApp, deleteApp } from 'firebase/app'
import { connectStorageEmulator, deleteObject, getBytes, getStorage, listAll, ref, uploadBytes } from 'firebase/storage'

const here = path.dirname(fileURLToPath(import.meta.url))
const require = createRequire(path.join(here, '..', '..', 'functions', 'functions', 'index.js'))
const PROJECT = process.env.GCLOUD_PROJECT || 'demo-campinity-storage'
const BUCKET = `${PROJECT}.appspot.com`
const FS_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8389'
const ST_HOST = process.env.FIREBASE_STORAGE_EMULATOR_HOST || '127.0.0.1:9399'
process.env.FIRESTORE_EMULATOR_HOST = FS_HOST
process.env.FIREBASE_STORAGE_EMULATOR_HOST = ST_HOST
const admin = require('firebase-admin')
const adminApp = admin.initializeApp({ projectId: PROJECT, storageBucket: BUCKET }, 'storage-rules-seed')
const adb = adminApp.firestore()
const abucket = adminApp.storage().bucket(BUCKET)

const apps = []
function as(uid) {
  const a = initializeApp({ projectId: PROJECT, apiKey: 'k', storageBucket: BUCKET }, `st-${uid || 'anon'}-${apps.length}`)
  apps.push(a)
  const s = getStorage(a)
  const [host, port] = ST_HOST.split(':')
  connectStorageEmulator(s, host, Number(port), uid ? { mockUserToken: { user_id: uid, sub: uid } } : undefined)
  return s
}
const read = (uid, p) => getBytes(ref(as(uid), p))
const denied = (p) => expect(p).rejects.toMatchObject({ code: 'storage/unauthorized' })
const allowed = (p) => expect(p).resolves.toBeTruthy()
const BYTES = new Uint8Array([1, 2, 3])
const put = (p) => abucket.file(p).save(Buffer.from('secret-bytes'), { contentType: 'image/jpeg' })

beforeAll(async () => {
  await fetch(`http://${FS_HOST}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' })
  await adb.doc('chats/alice_bob').set({ type: 'direct', participants: ['alice', 'bob'], status: 'accepted' })
  await adb.doc('chats/grp').set({ type: 'group', participants: ['alice', 'bob', 'cy'], admins: ['alice'] })
  await adb.doc('stories/pub1').set({ userId: 'alice', visibility: 'public' })
  await adb.doc('stories/cf1').set({ userId: 'alice', visibility: 'closeFriends' })
  await adb.doc('stories/fol1').set({ userId: 'alice', visibility: 'followers' })
  await adb.doc('stories/mal1').set({ userId: 'mallory', visibility: 'closeFriends' })
  await adb.doc('users/alice/closeFriends/cy').set({ uid: 'cy' })
  await adb.doc('follows/bob_alice').set({ followerId: 'bob', followingId: 'alice' })
  // Phase 4A (D3): a private community — alice a member, cy the owner, bob an outsider.
  await adb.doc('communities/priv').set({ name: 'Private', ownerId: 'cy', admins: [], moderators: [], privacy: 'private' })
  await adb.doc('communityMembers/priv_alice').set({ uid: 'alice', communityId: 'priv', role: 'member' })
  await Promise.all([
    'chatMedia/alice_bob/alice/1-photo.jpg', 'chatMedia/grp/alice/2-voice.webm', 'chatMedia/nochat/alice/3.jpg',
    'stories/alice/pub1/1.jpg', 'stories/alice/cf1/2.jpg', 'stories/alice/fol1/3.jpg', 'stories/alice/legacy-flat.jpg',
    'stories/mallory/pub1/evil.jpg', 'stories/alice/missing-story/4.jpg'
  ].map(put))
})
afterAll(async () => { await Promise.all(apps.map((a) => deleteApp(a))); await adminApp.delete() })

describe('chat media: uploader-only by path (everyone else via getPrivateMediaUrls)', () => {
  test('the uploader can read their own file', () => allowed(read('alice', 'chatMedia/alice_bob/alice/1-photo.jpg')))
  test('the other participant cannot read by path (must use a short-lived URL)', () => denied(read('bob', 'chatMedia/alice_bob/alice/1-photo.jpg')))
  test('a non-participant cannot read, even with the exact path', () => denied(read('cy', 'chatMedia/alice_bob/alice/1-photo.jpg')))
  test('signed-out users cannot read', () => denied(read(null, 'chatMedia/alice_bob/alice/1-photo.jpg')))
  test('group members cannot read group media by path either', () => denied(read('cy', 'chatMedia/grp/alice/2-voice.webm')))
  test('nobody can list a conversation folder, not even a participant', async () => {
    await denied(listAll(ref(as('cy'), 'chatMedia/alice_bob/alice')))
    await denied(listAll(ref(as('bob'), 'chatMedia/alice_bob/alice')))
  })
  test('participants upload only into their own folder', async () => {
    await allowed(uploadBytes(ref(as('bob'), 'chatMedia/alice_bob/bob/up.jpg'), BYTES, { contentType: 'image/jpeg' }))
    await denied(uploadBytes(ref(as('bob'), 'chatMedia/alice_bob/alice/forged.jpg'), BYTES))
  })
  test('a non-participant cannot upload into a conversation', () =>
    denied(uploadBytes(ref(as('cy'), 'chatMedia/alice_bob/cy/x.jpg'), BYTES)))
  test('a member who left the group can no longer upload into it', async () => {
    await adb.doc('chats/grp').update({ participants: ['alice', 'bob'] })
    await denied(uploadBytes(ref(as('cy'), 'chatMedia/grp/cy/late.jpg'), BYTES))
    await adb.doc('chats/grp').update({ participants: ['alice', 'bob', 'cy'] })
  })
  test('files can only be deleted by their uploader', async () => {
    await denied(deleteObject(ref(as('bob'), 'chatMedia/alice_bob/alice/1-photo.jpg')))
    await allowed(deleteObject(ref(as('bob'), 'chatMedia/alice_bob/bob/up.jpg')).then(() => true))
  })
  test('deeper or odd paths do not match any rule', () => denied(read('alice', 'chatMedia/alice_bob/alice/sub/1-photo.jpg')))
})

describe('story media: owner-only by path (audience via getPrivateMediaUrls)', () => {
  test('the owner can read; nobody else can by path, whatever the audience', async () => {
    await allowed(read('alice', 'stories/alice/cf1/2.jpg'))
    await denied(read('mallory', 'stories/alice/pub1/1.jpg'))
    await denied(read('cy', 'stories/alice/cf1/2.jpg')) // close friend: via short-lived URL only
    await denied(read('bob', 'stories/alice/fol1/3.jpg')) // follower: via short-lived URL only
    await denied(read(null, 'stories/alice/pub1/1.jpg'))
  })
  test("malicious path: a file can't borrow someone else's public story id", () =>
    denied(read('bob', 'stories/mallory/pub1/evil.jpg')))
  test('legacy flat story files: owner only by path', async () => {
    await allowed(read('alice', 'stories/alice/legacy-flat.jpg'))
    await denied(read('cy', 'stories/alice/legacy-flat.jpg'))
  })
  test('uploads only into your own stories folder', async () => {
    await allowed(uploadBytes(ref(as('alice'), 'stories/alice/newstory/x.jpg'), BYTES, { contentType: 'image/jpeg' }))
    await denied(uploadBytes(ref(as('bob'), 'stories/alice/newstory/y.jpg'), BYTES))
  })
  test('only the owner can list a story folder', async () => {
    await denied(listAll(ref(as('cy'), 'stories/alice/cf1')))
    await allowed(listAll(ref(as('alice'), 'stories/alice/cf1')))
  })
})

describe('moderation evidence: no client access at all', () => {
  test('nobody (not even the content owner) can read, list or write evidence', async () => {
    await put('moderationEvidence/case1/abc-photo.jpg')
    await denied(read('alice', 'moderationEvidence/case1/abc-photo.jpg'))
    await denied(listAll(ref(as('alice'), 'moderationEvidence/case1')))
    await denied(uploadBytes(ref(as('alice'), 'moderationEvidence/case1/x.jpg'), BYTES))
  })
})

describe('why tokens must be stripped', () => {
  test('a client SDK upload gets a permanent download token attached by Firebase', async () => {
    await uploadBytes(ref(as('alice'), 'stories/alice/tok/up.jpg'), BYTES, { contentType: 'image/jpeg' })
    const [meta] = await abucket.file('stories/alice/tok/up.jpg').getMetadata()
    expect(typeof meta.metadata?.firebaseStorageDownloadTokens).toBe('string')
  })
})

describe('download URLs (documented limitation)', () => {
  test('a stored download URL with its token is a bearer link: it works without signing in', async () => {
    const p = 'chatMedia/alice_bob/alice/1-photo.jpg'
    await abucket.file(p).setMetadata({ metadata: { firebaseStorageDownloadTokens: 'test-token-123' } })
    const url = `http://${ST_HOST}/v0/b/${BUCKET}/o/${encodeURIComponent(p)}?alt=media&token=test-token-123`
    expect((await fetch(url)).status).toBe(200)
    expect((await fetch(url.replace('test-token-123', 'wrong'))).status).not.toBe(200)
  })
})

describe('revoke-media-tokens.cjs (prepared; never run against production)', () => {
  const { execFileSync } = require('node:child_process')
  const script = (...args) => execFileSync(process.execPath, [path.join(here, '..', '..', 'functions', 'scripts', 'revoke-media-tokens.cjs'), `--project=${PROJECT}`, `--bucket=${BUCKET}`, `--emulator=${ST_HOST}`, ...args], { encoding: 'utf8' })
  test('dry run counts permanent links, writes nothing, prints no names; execute revokes them; public files untouched', async () => {
    await abucket.file('chatMedia/alice_bob/alice/legacy.jpg').save(Buffer.from('x'), { metadata: { metadata: { firebaseStorageDownloadTokens: 'legacy-token' } } })
    await abucket.file('campusAvatars/alice/a.jpg').save(Buffer.from('x'), { metadata: { metadata: { firebaseStorageDownloadTokens: 'avatar-token' } } })
    const dry = script()
    expect(dry).toMatch(/DRY RUN/)
    expect(dry).toMatch(/withPermanentLink: [1-9]/)
    expect(dry).not.toMatch(/legacy\.jpg|legacy-token|alice_bob/)
    expect((await abucket.file('chatMedia/alice_bob/alice/legacy.jpg').getMetadata())[0].metadata.firebaseStorageDownloadTokens).toBe('legacy-token')
    expect(() => script('--execute')).toThrow()
    const run = script('--execute', `--confirm=${PROJECT}`)
    expect(run).toMatch(/revoked: [1-9]/)
    // EMULATOR LIMITATION: the Storage emulator manages download tokens itself
    // (null doesn't delete the key; a new value is APPENDED), so whether the
    // old link stops working can't be proven here. Production Cloud Storage
    // treats this as ordinary metadata (the console's "revoke" uses it); the
    // deploy plan verifies on one test object first. Here: the script marked it.
    const after = (await abucket.file('chatMedia/alice_bob/alice/legacy.jpg').getMetadata())[0].metadata?.firebaseStorageDownloadTokens
    expect(after === undefined || String(after).includes('revoked-')).toBe(true)
    expect((await abucket.file('campusAvatars/alice/a.jpg').getMetadata())[0].metadata.firebaseStorageDownloadTokens).toBe('avatar-token')
    expect(script()).toMatch(/withPermanentLink: 0/)
  })
})

describe('upload limits: size caps and no web-active file types', () => {
  const big = (mb) => new Uint8Array(Math.round(mb * 1024 * 1024))
  beforeAll(async () => {
    await adb.doc('users/alice').set({ verifiedCampus: true })
    await adb.doc('users/bob').set({ verifiedCampus: true })
    await adb.doc('communities/c1').set({ ownerId: 'alice', admins: [], name: 'Robotics' })
  })
  test('chat attachments up to 15 MB are accepted, larger ones refused', async () => {
    await allowed(uploadBytes(ref(as('alice'), 'chatMedia/alice_bob/alice/ok.jpg'), big(14.9), { contentType: 'image/jpeg' }))
    await denied(uploadBytes(ref(as('alice'), 'chatMedia/alice_bob/alice/huge.jpg'), big(15.5), { contentType: 'image/jpeg' }))
  })
  test('HTML, SVG and script files are refused everywhere (no phishing pages on our bucket)', async () => {
    await denied(uploadBytes(ref(as('alice'), 'chatMedia/alice_bob/alice/page.html'), BYTES, { contentType: 'text/html' }))
    await denied(uploadBytes(ref(as('alice'), 'profileImages/alice'), BYTES, { contentType: 'image/svg+xml' }))
    await denied(uploadBytes(ref(as('alice'), 'products/alice/x.js'), BYTES, { contentType: 'Application/JavaScript' }))
    await allowed(uploadBytes(ref(as('alice'), 'chatMedia/alice_bob/alice/notes.pdf'), BYTES, { contentType: 'application/pdf' }))
    await allowed(uploadBytes(ref(as('alice'), 'chatMedia/alice_bob/alice/voice.webm'), BYTES, { contentType: 'audio/webm' }))
  })
  test('empty files are refused', () => denied(uploadBytes(ref(as('alice'), 'profileImages/alice'), new Uint8Array(0), { contentType: 'image/jpeg' })))
  test('story videos up to 50 MB; profile photos (to quarantine) up to 10 MB', async () => {
    await allowed(uploadBytes(ref(as('alice'), 'stories/alice/s9/v.mp4'), big(30), { contentType: 'video/mp4' }))
    await denied(uploadBytes(ref(as('alice'), 'stories/alice/s9/w.mp4'), big(51), { contentType: 'video/mp4' }))
    await allowed(uploadBytes(ref(as('alice'), 'quarantine/profilePhotos/alice/1.jpg'), big(9.9), { contentType: 'image/jpeg' }))
    await denied(uploadBytes(ref(as('alice'), 'quarantine/profilePhotos/alice/2.jpg'), big(11), { contentType: 'image/jpeg' }))
  })
  // Phase 4A (WS9, audit P1-8, decision D6b): profile images reach the public
  // folders only through moderateProfilePhoto (Admin SDK). Before, any user
  // (verified ones by design) could upload straight to them, skipping the check.
  test('exploit: direct upload to profileImages/ or campusAvatars/ (moderation bypass) is refused', async () => {
    await denied(uploadBytes(ref(as('alice'), 'profileImages/alice'), BYTES, { contentType: 'image/jpeg' }))
    await denied(uploadBytes(ref(as('alice'), 'campusAvatars/alice/1.jpg'), BYTES, { contentType: 'image/jpeg' }))
  })
  // Phase 4A (D3): private-community post photos.
  test('private-community photos: members/staff upload their own; outsiders and non-photos refused; no direct reads by others', async () => {
    await allowed(uploadBytes(ref(as('alice'), 'communityMedia/priv/alice/1.jpg'), BYTES, { contentType: 'image/jpeg' }))
    await allowed(uploadBytes(ref(as('cy'), 'communityMedia/priv/cy/2.jpg'), BYTES, { contentType: 'image/jpeg' }))
    await denied(uploadBytes(ref(as('bob'), 'communityMedia/priv/bob/3.jpg'), BYTES, { contentType: 'image/jpeg' }))
    await denied(uploadBytes(ref(as('bob'), 'communityMedia/priv/alice/4.jpg'), BYTES, { contentType: 'image/jpeg' }))
    await denied(uploadBytes(ref(as('alice'), 'communityMedia/priv/alice/5.pdf'), BYTES, { contentType: 'application/pdf' }))
    await denied(getBytes(ref(as('bob'), 'communityMedia/priv/alice/1.jpg')))
    await denied(getBytes(ref(as('cy'), 'communityMedia/priv/alice/1.jpg'))) // even staff go through getPrivateMediaUrls
  })
  test("quarantine is the owner's own, private staging area", async () => {
    await allowed(uploadBytes(ref(as('alice'), 'quarantine/profilePhotos/alice/3.jpg'), BYTES, { contentType: 'image/jpeg' }))
    await denied(uploadBytes(ref(as('bob'), 'quarantine/profilePhotos/alice/4.jpg'), BYTES, { contentType: 'image/jpeg' }))
    await denied(getBytes(ref(as('bob'), 'quarantine/profilePhotos/alice/3.jpg')))
  })
  test('deletes still work (no upload to check), including an existing profile photo', async () => {
    await abucket.file('profileImages/alice').save(Buffer.from('x'), { contentType: 'image/jpeg' })
    await allowed(deleteObject(ref(as('alice'), 'profileImages/alice')).then(() => true))
    await allowed(deleteObject(ref(as('alice'), 'stories/alice/s9/v.mp4')).then(() => true))
  })
  test('only a community owner/admin can change its images', async () => {
    await allowed(uploadBytes(ref(as('alice'), 'communities/c1/cover-1.jpg'), BYTES, { contentType: 'image/jpeg' }))
    await denied(uploadBytes(ref(as('bob'), 'communities/c1/cover-2.jpg'), BYTES, { contentType: 'image/jpeg' }))
    await adb.doc('communities/c1').update({ admins: ['bob'] })
    await allowed(uploadBytes(ref(as('bob'), 'communities/c1/cover-3.jpg'), BYTES, { contentType: 'image/jpeg' }))
    await denied(deleteObject(ref(as('cy'), 'communities/c1/cover-1.jpg')))
  })
  test('profile pictures go through review: no direct icon upload; communityIcons/ is server-only', async () => {
    // even the owner can't publish an unreviewed square picture any more
    await denied(uploadBytes(ref(as('alice'), 'communities/c1/icon-1.jpg'), BYTES, { contentType: 'image/jpeg' }))
    await denied(uploadBytes(ref(as('alice'), 'communityIcons/c1/1.jpg'), BYTES, { contentType: 'image/jpeg' }))
    await denied(uploadBytes(ref(as('bob'), 'communityIcons/c1/1.jpg'), BYTES, { contentType: 'image/jpeg' }))
    // the server-published picture: readable by signed-in users (like the other community images), never anonymously
    await put('communityIcons/c1/approved.jpg')
    await allowed(read('cy', 'communityIcons/c1/approved.jpg'))
    await denied(read(null, 'communityIcons/c1/approved.jpg'))
    await denied(deleteObject(ref(as('alice'), 'communityIcons/c1/approved.jpg')))
  })
})

describe('Marketplace: listing photos, brand logos, private brand evidence', () => {
  beforeAll(async () => {
    await adb.doc('users/mp-stu').set({ verifiedCampus: true })
    await adb.doc('users/mp-unv').set({ verifiedCampus: false })
    await adb.doc('users/mp-brand').set({ verifiedCampus: false })
    await adb.doc('brands/mp-brand').set({ ownerUid: 'mp-brand', name: 'Chai Co', verified: true, status: 'active' })
    await adb.doc('users/mp-gone').set({ verifiedCampus: false })
    await adb.doc('brands/mp-gone').set({ ownerUid: 'mp-gone', name: 'Old Co', verified: true, status: 'suspended' })
    await put('brandEvidence/mp-brand/gst.pdf')
  })
  const up = (uid, p, contentType = 'image/jpeg', bytes = BYTES) => uploadBytes(ref(as(uid), p), bytes, { contentType })

  test('verified students and approved brands upload listing photos into their own folder', async () => {
    await allowed(up('mp-stu', 'products/mp-stu/1.jpg'))
    await allowed(up('mp-brand', 'products/mp-brand/1.webp', 'image/webp'))
    await denied(up('mp-unv', 'products/mp-unv/1.jpg'))
    await denied(up('mp-gone', 'products/mp-gone/1.jpg')) // suspended brand, not a verified student
    await denied(up('mp-stu', 'products/mp-brand/x.jpg')) // someone else's folder
  })
  test('listing photos must be real images, at most 8 MB', async () => {
    await denied(up('mp-stu', 'products/mp-stu/doc.pdf', 'application/pdf'))
    await denied(up('mp-stu', 'products/mp-stu/a.zip', 'application/zip'))
    await denied(up('mp-stu', 'products/mp-stu/v.mp4', 'video/mp4'))
    await denied(up('mp-stu', 'products/mp-stu/s.svg', 'image/svg+xml'))
    await denied(up('mp-stu', 'products/mp-stu/big.jpg', 'image/jpeg', new Uint8Array(8 * 1024 * 1024 + 10)))
  })
  test('brand logos: owner only, images only', async () => {
    await allowed(up('mp-brand', 'brandLogos/mp-brand/logo.png', 'image/png'))
    await denied(up('mp-stu', 'brandLogos/mp-brand/logo.png', 'image/png'))
    await denied(up('mp-brand', 'brandLogos/mp-brand/logo.html', 'text/html'))
  })
  test('brand evidence is private to the applicant (Admins use a Cloud Function)', async () => {
    await allowed(up('mp-brand', 'brandEvidence/mp-brand/udyam.pdf', 'application/pdf'))
    await allowed(read('mp-brand', 'brandEvidence/mp-brand/gst.pdf'))
    await denied(read('mp-stu', 'brandEvidence/mp-brand/gst.pdf'))
    await denied(read(null, 'brandEvidence/mp-brand/gst.pdf'))
    await denied(up('mp-stu', 'brandEvidence/mp-brand/fake.pdf', 'application/pdf'))
    await denied(up('mp-brand', 'brandEvidence/mp-brand/run.exe', 'application/x-msdownload'))
    await expect(listAll(ref(as('mp-stu'), 'brandEvidence/mp-brand'))).rejects.toMatchObject({ code: 'storage/unauthorized' })
  })
})
