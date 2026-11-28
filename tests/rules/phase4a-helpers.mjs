// Shared scaffolding for the Phase 4A regression suites: the REAL
// firestore.rules in the Firestore emulator (throwaway project
// demo-campinity-rules, started by run-rules-tests.mjs), client SDK
// connections per test user, and an Admin SDK handle for seeding.
import { expect } from 'vitest'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { initializeApp, deleteApp } from 'firebase/app'
import { connectFirestoreEmulator, getFirestore } from 'firebase/firestore'

const here = path.dirname(fileURLToPath(import.meta.url))
export const FUNCTIONS = path.join(here, '..', '..', 'functions', 'functions')
export const requireFn = createRequire(path.join(FUNCTIONS, 'index.js'))
export const PORT = Number(process.env.FIRESTORE_EMULATOR_PORT || 8089)
export const PROJECT = 'demo-campinity-rules'
process.env.FIRESTORE_EMULATOR_HOST = `127.0.0.1:${PORT}`

export function makeHarness(name) {
  const admin = requireFn('firebase-admin')
  const { FieldValue, Timestamp } = requireFn('firebase-admin/firestore')
  const adminApp = admin.initializeApp({ projectId: PROJECT }, `${name}-admin`)
  const adb = adminApp.firestore()
  const apps = []
  const clients = {}
  const as = (uid) => {
    if (clients[uid]) return clients[uid]
    const a = initializeApp({ projectId: PROJECT, apiKey: 'k' }, `${name}-${uid}-${apps.length}`)
    apps.push(a)
    const c = getFirestore(a)
    connectFirestoreEmulator(c, '127.0.0.1', PORT, { mockUserToken: { user_id: uid, sub: uid } })
    return (clients[uid] = c)
  }
  const reset = () => fetch(`http://127.0.0.1:${PORT}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' })
  const close = async () => { await Promise.all(apps.map((a) => deleteApp(a))); await adminApp.delete() }
  // Seed users (Admin SDK, bypasses rules). Default: verified student at c1.
  const seedUsers = async (users) => {
    for (const [uid, extra] of Object.entries(users)) {
      await adb.doc(`users/${uid}`).set({ displayName: uid, username: uid, verifiedCampus: true, profileCompleted: true, collegeId: 'c1', ...extra })
    }
  }
  const follow = (a, b) => adb.doc(`follows/${a}_${b}`).set({ followerId: a, followingId: b, createdAt: FieldValue.serverTimestamp() })
  return { admin, adb, FieldValue, Timestamp, as, reset, close, seedUsers, follow, __helpers: { requireFn, FUNCTIONS } }
}

export const denied = (p) => expect(p).rejects.toMatchObject({ code: 'permission-denied' })
export const ok = (p) => expect(p).resolves.not.toThrow()
