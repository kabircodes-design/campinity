// Phase 2E (S3): Storage LISTING. In Storage rules `read` covers both get and
// list, so a folder that is readable by every signed-in user could also be
// LISTED by anyone, revealing every file name in it (e.g. the images of a
// followers-only or private-community post, whose paths are otherwise only
// known to people who can read the post). Single-file reads by path stay as
// designed; listing another user's folders is refused.
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { initializeApp, deleteApp } from 'firebase/app'
import { connectStorageEmulator, getBytes, getStorage, listAll, ref } from 'firebase/storage'

const here = path.dirname(fileURLToPath(import.meta.url))
const require = createRequire(path.join(here, '..', '..', 'functions', 'functions', 'index.js'))
const PROJECT = process.env.GCLOUD_PROJECT || 'demo-campinity-storage'
const BUCKET = `${PROJECT}.appspot.com`
const ST_HOST = process.env.FIREBASE_STORAGE_EMULATOR_HOST || '127.0.0.1:9399'
process.env.FIREBASE_STORAGE_EMULATOR_HOST = ST_HOST
const admin = require('firebase-admin')
const adminApp = admin.initializeApp({ projectId: PROJECT, storageBucket: BUCKET }, 'storage-listing-seed')
const abucket = adminApp.storage().bucket(BUCKET)

const apps = []
function as(uid) {
  const a = initializeApp({ projectId: PROJECT, apiKey: 'k', storageBucket: BUCKET }, `stl-${uid}-${apps.length}`)
  apps.push(a)
  const s = getStorage(a)
  const [host, port] = ST_HOST.split(':')
  connectStorageEmulator(s, host, Number(port), { mockUserToken: { user_id: uid, sub: uid } })
  return s
}
const denied = (p) => expect(p).rejects.toMatchObject({ code: 'storage/unauthorized' })

// Every folder whose files any signed-in user may read by path.
const FOLDERS = [
  ['profileImages/alice', 'profileImages/alice'],
  ['campusAvatars/alice', 'campusAvatars/alice/a.jpg'],
  ['postImages/alice', 'postImages/alice/p.jpg'],
  ['products/alice', 'products/alice/x.jpg'],
  ['brandLogos/alice', 'brandLogos/alice/l.jpg'],
  ['lostFound/alice', 'lostFound/alice/l.jpg'],
  ['communityIcons/c1', 'communityIcons/c1/i.jpg'],
  ['communities/c1', 'communities/c1/cover.jpg']
]

beforeAll(async () => {
  for (const [, file] of FOLDERS) await abucket.file(file).save(Buffer.from('img'), { contentType: 'image/jpeg' })
})
afterAll(async () => { await Promise.all(apps.map((a) => deleteApp(a))); await adminApp.delete() })

describe('folders readable by path can not be listed by other users', () => {
  test.each(FOLDERS)('%s: listing refused for another user; the file itself still readable by path', async (folder, file) => {
    await denied(listAll(ref(as('mallory'), folder)))
    await expect(getBytes(ref(as('mallory'), file))).resolves.toBeTruthy()
  })
  test.each(FOLDERS.filter(([f]) => f.endsWith('/alice') && f !== 'profileImages/alice'))('%s: the owner can still list their own folder', async (folder) => {
    await expect(listAll(ref(as('alice'), folder))).resolves.toMatchObject({ items: [expect.anything()] })
  })
})
