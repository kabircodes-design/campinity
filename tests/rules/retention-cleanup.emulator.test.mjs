// Radar-location and moderation-quarantine retention (retentionCleanup.js).
// Firestore emulator for Radar; fake bucket for quarantine. Local only.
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
const { makeRadarCleanup, makeQuarantineCleanup } = require(path.join(FUNCTIONS, 'retentionCleanup.js'))
const app = admin.initializeApp({ projectId: PROJECT }, 'retention-test')
const db = app.firestore()
const NOW = Date.now()
const MIN = 60 * 1000
const DAY = 24 * 60 * MIN
const loc = (uid, ageMs) => db.doc(`radarLocations/${uid}`).set({ geohash: 'te7u', lat: 19, lng: 72, accuracy: 10, updatedAt: Timestamp.fromMillis(NOW - ageMs) })
const exists = async (p) => (await db.doc(p).get()).exists

beforeEach(async () => {
  await fetch(`http://127.0.0.1:${PORT}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' })
})
afterAll(async () => { await app.delete() })

describe('Radar locations: removed after 1 hour without a refresh', () => {
  test('old locations are deleted; recent ones kept', async () => {
    await loc('old1', 2 * 60 * MIN)
    await loc('old2', 25 * 60 * MIN)
    await loc('fresh', 5 * MIN)
    await loc('edge', 59 * MIN)
    const r = await makeRadarCleanup({ db, now: () => NOW }).run()
    expect(r.deleted).toBe(2)
    expect(await exists('radarLocations/old1')).toBe(false)
    expect(await exists('radarLocations/old2')).toBe(false)
    expect(await exists('radarLocations/fresh')).toBe(true)
    expect(await exists('radarLocations/edge')).toBe(true)
  })
  test('nothing else is touched', async () => {
    await loc('old', 2 * 60 * MIN)
    await db.doc('users/old').set({ displayName: 'Old', radarVisible: true })
    await makeRadarCleanup({ db, now: () => NOW }).run()
    expect(await exists('users/old')).toBe(true)
  })
  test('idempotent and bounded', async () => {
    for (let i = 0; i < 5; i++) await loc(`u${i}`, 3 * 60 * MIN)
    const c = makeRadarCleanup({ db, now: () => NOW })
    expect((await c.run({ maxDocs: 2 })).deleted).toBe(2)
    expect((await c.run()).deleted).toBe(3)
    expect((await c.run()).deleted).toBe(0)
  })
})

describe('Moderation quarantine: files removed after 7 days', () => {
  function fakeBucket(files) {
    const store = new Map(files.map((f) => [f.name, f]))
    return {
      store,
      async getFiles({ prefix }) {
        return [[...store.values()].filter((f) => f.name.startsWith(prefix)).map((f) => ({ name: f.name, metadata: { timeCreated: new Date(f.created).toISOString() }, delete: async () => { store.delete(f.name) } })), null]
      }
    }
  }
  test('old quarantine photos deleted; recent ones and everything outside quarantine kept', async () => {
    const bucket = fakeBucket([
      { name: 'quarantine/profilePhotos/alice/old.jpg', created: NOW - 8 * DAY },
      { name: 'quarantine/profilePhotos/bob/recent.jpg', created: NOW - 2 * DAY },
      { name: 'campusAvatars/alice/live.jpg', created: NOW - 400 * DAY },
      { name: 'verificationDocuments/alice/r/id.jpg', created: NOW - 400 * DAY }
    ])
    const r = await makeQuarantineCleanup({ bucket, now: () => NOW }).run()
    expect(r).toEqual({ deleted: 1, kept: 1 })
    expect([...bucket.store.keys()].sort()).toEqual(['campusAvatars/alice/live.jpg', 'quarantine/profilePhotos/bob/recent.jpg', 'verificationDocuments/alice/r/id.jpg'])
  })
  test('a file with no creation time is kept (never guessed old)', async () => {
    const bucket = { async getFiles() { return [[{ name: 'quarantine/profilePhotos/x/y.jpg', metadata: {}, delete: async () => { throw new Error('should not delete') } }], null] } }
    expect(await makeQuarantineCleanup({ bucket, now: () => NOW }).run()).toEqual({ deleted: 0, kept: 1 })
  })
})
