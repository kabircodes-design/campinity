// Phase 4A · WS5 Radar privacy (approved decision D5): Radar is OFF by default.
// Only verified, non-suspended, non-restricted users who explicitly opted in
// (users.radarVisible === true) may use it, and they only see other opted-in,
// verified, unrestricted users of the SAME college. Enforced in the radarNearby
// server handler, so an old app version (which still treats "unset" as visible)
// can't bypass it. Real radar.js + firebase-admin against the Firestore emulator.
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const here = path.dirname(fileURLToPath(import.meta.url))
const FUNCTIONS = path.resolve(here, '..', '..', 'functions', 'functions')
const require = createRequire(path.join(FUNCTIONS, 'index.js'))
const PORT = process.env.FIRESTORE_EMULATOR_PORT || '8089'
process.env.FIRESTORE_EMULATOR_HOST = `127.0.0.1:${PORT}`
const admin = require('firebase-admin')
const { HttpsError } = require('firebase-functions/v2/https')
const radar = require(path.join(FUNCTIONS, 'radar.js'))
const PROJECT = 'demo-campinity-rules'
const app = admin.initializeApp({ projectId: PROJECT }, 'phase4a-radar')
const db = app.firestore()
const { FieldValue, Timestamp } = admin.firestore

const BASE = { lat: 19.0728, lng: 72.8826 }
const north = (m) => ({ lat: BASE.lat + m * 0.000009, lng: BASE.lng })
const ON = { verifiedCampus: true, radarVisible: true, collegeId: 'c1' }
async function place(uid, meters) {
  const p = north(meters)
  await db.doc(`radarLocations/${uid}`).set({ geohash: radar.encodeGeohash(p.lat, p.lng, 9), lat: p.lat, lng: p.lng, accuracy: 20, updatedAt: Timestamp.fromMillis(Date.now() - 60_000) })
}
const handler = () => radar.makeRadarNearbyHandler({ db, FieldValue, HttpsError })
const ask = (uid) => handler()({ auth: { uid }, data: { ...BASE, accuracy: 15 } })
const uids = (res) => res.nearby.map((n) => n.uid).sort()

beforeEach(async () => {
  await fetch(`http://127.0.0.1:${PORT}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' })
  const users = {
    me: ON,
    peer: ON, // opted in, verified, same college -> the only legitimate result
    neverOptedIn: { verifiedCampus: true, collegeId: 'c1' }, // radarVisible unset (every existing user)
    optedOut: { ...ON, radarVisible: false },
    otherCollege: { ...ON, collegeId: 'c2' },
    unverified: { radarVisible: true, collegeId: 'c1', verifiedCampus: false },
    suspended: { ...ON, moderationStatus: 'suspended' },
    restricted: { ...ON, moderationStatus: 'restricted' },
    noCollege: { verifiedCampus: true, radarVisible: true }
  }
  await Promise.all(Object.entries(users).map(([uid, d]) => db.doc(`users/${uid}`).set({ displayName: uid, ...d })))
  let m = 20
  for (const uid of Object.keys(users)) if (uid !== 'me') await place(uid, (m += 10))
})
afterAll(() => app.delete())

describe('WS5 Radar: who is returned', () => {
  test('only opted-in, verified, unrestricted users of the SAME college are returned', async () => {
    expect(uids(await ask('me'))).toEqual(['peer'])
  })
  test('exploit: a user who never opted in (radarVisible unset) is NOT discoverable', async () => {
    expect(uids(await ask('me'))).not.toContain('neverOptedIn')
  })
  test('exploit: users from another college are NOT returned', async () => {
    expect(uids(await ask('me'))).not.toContain('otherCollege')
  })
  test('exploit: unverified, suspended and restricted users are NOT returned even if opted in', async () => {
    const got = uids(await ask('me'))
    for (const u of ['unverified', 'suspended', 'restricted', 'noCollege']) expect(got).not.toContain(u)
  })
})

describe('WS5 Radar: who may query', () => {
  test.each([['unverified'], ['suspended'], ['restricted'], ['noCollege']])('exploit: a %s caller is refused (old app versions included)', async (uid) => {
    await expect(ask(uid)).rejects.toMatchObject({ code: 'permission-denied' })
  })
  test("a caller who never opted in gets nothing, and no position is stored for them (an old app's default can't opt them in)", async () => {
    await db.doc('radarLocations/neverOptedIn').delete()
    const res = await ask('neverOptedIn')
    expect(res.nearby).toEqual([])
    expect(res.optedIn).toBe(false)
    expect((await db.doc('radarLocations/neverOptedIn').get()).exists).toBe(false)
  })
  test("an opted-out caller's previously stored position is removed", async () => {
    expect((await db.doc('radarLocations/optedOut').get()).exists).toBe(true)
    await ask('optedOut')
    expect((await db.doc('radarLocations/optedOut').get()).exists).toBe(false)
  })
  test("a refused caller's stored position is removed too", async () => {
    await expect(ask('suspended')).rejects.toMatchObject({ code: 'permission-denied' })
    expect((await db.doc('radarLocations/suspended').get()).exists).toBe(false)
  })
})
