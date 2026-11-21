// Expired-story cleanup (storyCleanup.js) against the Firestore emulator.
// Storage is a fake that records deleted paths.
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const here = path.dirname(fileURLToPath(import.meta.url))
const FUNCTIONS = path.join(here, '..', '..', 'functions', 'functions')
const require = createRequire(path.join(FUNCTIONS, 'index.js'))
const PORT = Number(process.env.FIRESTORE_EMULATOR_PORT || 8089)
const PROJECT = 'demo-campinity-rules'
process.env.FIRESTORE_EMULATOR_HOST = `127.0.0.1:${PORT}`
const admin = require('firebase-admin')
const { Timestamp } = require('firebase-admin/firestore')
const { makeStoryCleanup, GRACE_MS } = require(path.join(FUNCTIONS, 'storyCleanup.js'))
const app = admin.initializeApp({ projectId: PROJECT }, 'story-cleanup-test')
const db = app.firestore()

const NOW = Date.now()
const DAY = 24 * 60 * 60 * 1000
function fakeBucket(names) {
  const files = new Set(names)
  return { files, file: (name) => ({ delete: async () => { files.delete(name) } }) }
}
const exists = async (p) => (await db.doc(p).get()).exists
async function story(id, userId, expiresInMs, extra = {}) {
  await db.doc(`stories/${id}`).set({ userId, storagePath: `stories/${userId}/${id}.jpg`, expiresAt: Timestamp.fromMillis(NOW + expiresInMs), ...extra })
  await db.doc(`storyViews/${id}_viewer`).set({ storyId: id, viewerUid: 'viewer', storyOwnerUid: userId })
  await db.doc(`storyLikes/${id}_viewer`).set({ storyId: id, uid: 'viewer' })
  await db.doc(`stories/${id}/comments/c1`).set({ userId: 'viewer', text: 'nice' })
}

let bucket
beforeEach(async () => {
  await fetch(`http://127.0.0.1:${PORT}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' })
  await story('old', 'alice', -(GRACE_MS + DAY)) // expired 8 days ago
  await story('recent', 'alice', -DAY) // expired yesterday: within grace
  await story('live', 'bob', 12 * 60 * 60 * 1000) // still showing
  await story('reported', 'bob', -(GRACE_MS + 2 * DAY))
  await db.doc('reports/r1').set({ targetType: 'story', targetId: 'reported', status: 'pending', reporterUid: 'alice' })
  await story('resolved', 'cy', -(GRACE_MS + 3 * DAY))
  await db.doc('reports/r2').set({ targetType: 'story', targetId: 'resolved', status: 'resolved', reporterUid: 'alice' })
  await story('evil', 'mallory', -(GRACE_MS + DAY), { storagePath: 'profileImages/alice' }) // path outside its owner's folder
  bucket = fakeBucket(['stories/alice/old.jpg', 'stories/alice/recent.jpg', 'stories/bob/live.jpg', 'stories/bob/reported.jpg', 'stories/cy/resolved.jpg', 'profileImages/alice'])
})
afterAll(async () => { await app.delete() })

const run = () => makeStoryCleanup({ db, bucket, now: () => NOW }).run()

describe('cleanupExpiredStories', () => {
  test('deletes stories past the 7-day grace with their views, likes, comments and media', async () => {
    const res = await run()
    for (const id of ['old', 'resolved', 'evil']) {
      expect(await exists(`stories/${id}`), id).toBe(false)
      expect(await exists(`stories/${id}/comments/c1`), id).toBe(false)
      expect(await exists(`storyViews/${id}_viewer`), id).toBe(false)
      expect(await exists(`storyLikes/${id}_viewer`), id).toBe(false)
    }
    expect(bucket.files.has('stories/alice/old.jpg')).toBe(false)
    expect(bucket.files.has('stories/cy/resolved.jpg')).toBe(false)
    expect(res).toMatchObject({ deleted: 3, keptForReport: 1, failed: 0 })
  })
  test('keeps live stories and stories still inside the grace period', async () => {
    await run()
    for (const id of ['recent', 'live']) {
      expect(await exists(`stories/${id}`), id).toBe(true)
      expect(await exists(`storyViews/${id}_viewer`), id).toBe(true)
    }
    expect(bucket.files.has('stories/alice/recent.jpg')).toBe(true)
    expect(bucket.files.has('stories/bob/live.jpg')).toBe(true)
  })
  test('keeps a story that has a pending report, until the report is resolved', async () => {
    await run()
    expect(await exists('stories/reported')).toBe(true)
    expect(bucket.files.has('stories/bob/reported.jpg')).toBe(true)
    await db.doc('reports/r1').update({ status: 'resolved' })
    await run()
    expect(await exists('stories/reported')).toBe(false)
    expect(bucket.files.has('stories/bob/reported.jpg')).toBe(false)
  })
  test("never deletes a file outside the story owner's stories/ folder", async () => {
    await run()
    expect(bucket.files.has('profileImages/alice')).toBe(true)
  })
  test('idempotent: a second run finds nothing new and does not fail', async () => {
    await run()
    const again = await run()
    expect(again).toMatchObject({ deleted: 0, failed: 0 })
  })
  test('bounded: maxStories caps the work per run', async () => {
    const res = await makeStoryCleanup({ db, bucket, now: () => NOW }).run({ maxStories: 1 })
    expect(res.examined).toBe(1)
  })
})
