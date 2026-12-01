// Phase 2 known-issue fixes (Firebase and native plugins mocked):
//  - a submission whose request write is never acknowledged no longer hangs
//    on "Submitting for review…", keeps the uploaded photo, and a retry never
//    creates a second request;
//  - camera captures are removed from the phone after a confirmed submission;
//  - useIsAdmin re-checks when the signed-in account changes.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'

vi.setConfig({ testTimeout: 30000 })
const SRC = vi.hoisted(() => process.env.SRC_DIR)
const m = vi.hoisted(() => ({
  setDocCalls: [], requestWrite: 'hang', serverHas: new Set(), deletes: [], releaseWrite: null,
  authCb: null, adminCalls: [], native: false, cleanupCalls: 0, uid: 'u1', offline: false
}))

vi.mock(`${SRC}/firebase/firebase.js`, () => ({ auth: { get currentUser() { return m.uid ? { uid: m.uid } : null } }, db: {}, storage: {}, googleProvider: {}, default: {} }))
vi.mock('firebase/firestore', async (orig) => ({
  ...(await orig()),
  collection: (_db, name) => ({ name }),
  doc: (a, ...segs) => (a && a.name && segs.length === 0 ? { path: `${a.name}/REQ${m.setDocCalls.length + 1}`, id: `REQ${m.setDocCalls.length + 1}` } : { path: segs.join('/'), id: segs[segs.length - 1] }),
  query: (...a) => a,
  where: (...a) => a,
  serverTimestamp: () => 'SERVER_TS',
  getDoc: async () => ({ exists: () => true, data: () => ({ verifiedCampus: false }) }),
  getDocs: async () => ({ docs: [] }),
  getDocFromServer: async (ref) => {
    if (m.offline) throw Object.assign(new Error('Failed to get document from server.'), { code: 'unavailable' })
    return { exists: () => m.serverHas.has(ref.path) }
  },
  setDoc: (ref, data) => {
    m.setDocCalls.push([ref.path, data])
    if (!ref.path.startsWith('verificationRequests/')) return Promise.resolve()
    if (m.requestWrite === 'ok') return Promise.resolve()
    return new Promise((resolve) => { m.releaseWrite = () => { m.serverHas.add(ref.path); resolve() } }) // never acknowledged… until released
  }
}))
vi.mock('firebase/storage', async (orig) => ({
  ...(await orig()),
  ref: (_s, p) => ({ fullPath: p }),
  uploadBytesResumable: () => ({ on: (_e, progress, _err, done) => { progress({ bytesTransferred: 1, totalBytes: 1 }); setTimeout(done, 0) }, cancel() {} }),
  deleteObject: async (r) => { m.deletes.push(r.fullPath) }
}))
vi.mock('firebase/auth', async (orig) => ({ ...(await orig()), onAuthStateChanged: (_a, cb) => { m.authCb = cb; return () => {} } }))
vi.mock('firebase/functions', async (orig) => ({
  ...(await orig()),
  getFunctions: () => ({}),
  httpsCallable: (_f, name) => async () => { m.adminCalls.push(name); return { data: { isAdmin: true } } }
}))
vi.mock('@capacitor/core', async (orig) => ({
  ...(await orig()),
  Capacitor: { isNativePlatform: () => m.native, isPluginAvailable: () => m.native },
  registerPlugin: () => ({ clearCapturedPhotos: async () => { m.cleanupCalls++; return { deleted: 1 } } })
}))

const svc = await import(`${SRC}/verification/idVerificationService.js`)
const { clearCapturedIdPhotos } = await import(`${SRC}/verification/captureCleanup.js`)
const { useIsAdmin } = await import(`${SRC}/hooks/useIsAdmin.js`)

const jpg = () => { const f = new File(['x'], 'id.jpg', { type: 'image/jpeg' }); Object.defineProperty(f, 'size', { value: 50000 }); return f }
beforeEach(() => {
  m.setDocCalls = []; m.requestWrite = 'hang'; m.serverHas = new Set(); m.deletes = []; m.releaseWrite = null
  m.adminCalls = []; m.native = false; m.cleanupCalls = 0; m.offline = false
  m.uid = `u${++n}` // the service remembers unconfirmed requests per account
})
afterEach(() => { cleanup(); vi.useRealTimers() })

let n = 0
const requestWrites = () => m.setDocCalls.filter(([p]) => p.startsWith('verificationRequests/'))

describe('interrupted submission (request write never acknowledged)', () => {
  test('after REQUEST_CONFIRM_MS: "unconfirmed" (not a hang, not a failure); the uploaded photo is kept', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const p = svc.submitIdVerification({ uid: m.uid, file: jpg() })
    const settled = expect(p).rejects.toMatchObject({ code: 'unconfirmed' })
    await vi.advanceTimersByTimeAsync(svc.REQUEST_CONFIRM_MS + 50)
    await settled
    expect(m.deletes).toEqual([]) // photo kept: the queued request may still land
    expect(requestWrites()).toHaveLength(1)
  })

  test('retry while it is still unconfirmed and offline → no second request', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const first = svc.submitIdVerification({ uid: m.uid, file: jpg() }).catch((e) => e)
    await vi.advanceTimersByTimeAsync(svc.REQUEST_CONFIRM_MS + 50)
    expect((await first).code).toBe('unconfirmed')
    m.offline = true // server unreachable
    const retry = svc.submitIdVerification({ uid: m.uid, file: jpg() }).catch((e) => e)
    await vi.advanceTimersByTimeAsync(20000)
    expect((await retry).code).toBe('unconfirmed')
    expect(requestWrites()).toHaveLength(1)
  })

  test('once the queued write lands, a retry confirms THAT request (alreadyPending) — still one request', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const first = svc.submitIdVerification({ uid: m.uid, file: jpg() }).catch((e) => e)
    await vi.advanceTimersByTimeAsync(svc.REQUEST_CONFIRM_MS + 50)
    await first
    m.releaseWrite()
    const r = await svc.submitIdVerification({ uid: m.uid, file: jpg() })
    expect(r).toEqual({ requestId: requestWrites()[0][0].split('/')[1], alreadyPending: true })
    expect(requestWrites()).toHaveLength(1)
  })

  test('confirmPendingSubmission: nothing outstanding → none; server has it → confirmed', async () => {
    expect(await svc.confirmPendingSubmission('nobody')).toEqual({ status: 'none' })
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const first = svc.submitIdVerification({ uid: m.uid, file: jpg() }).catch((e) => e)
    await vi.advanceTimersByTimeAsync(svc.REQUEST_CONFIRM_MS + 50)
    await first
    m.serverHas.add(requestWrites()[0][0])
    const c = svc.confirmPendingSubmission(m.uid)
    await vi.advanceTimersByTimeAsync(2000)
    expect(await c).toEqual({ status: 'confirmed', requestId: requestWrites()[0][0].split('/')[1] })
  })

  test('normal (acknowledged) submission is unchanged: one request, resolves', async () => {
    m.requestWrite = 'ok'
    const r = await svc.submitIdVerification({ uid: m.uid, file: jpg() })
    expect(r.alreadyPending).toBe(false)
    expect(requestWrites()).toHaveLength(1)
  })
})

describe('camera captures are removed from the phone after upload', () => {
  test('web / no plugin → no-op', async () => {
    expect(await clearCapturedIdPhotos()).toBe(0)
    expect(m.cleanupCalls).toBe(0)
  })
  test('Android app (plugin present) → native cleanup runs', async () => {
    m.native = true
    expect(await clearCapturedIdPhotos()).toBe(1)
    expect(m.cleanupCalls).toBe(1)
  })
})

describe('useIsAdmin follows the signed-in account (legacy route bug)', () => {
  test('waits for sign-in to be restored, then checks; re-checks when the account changes', async () => {
    m.uid = null // signed-out at start (auth not restored yet)
    const { result } = renderHook(() => useIsAdmin(true))
    expect(result.current.loading).toBe(true)
    await act(async () => m.authCb({ uid: 'admin1' }))
    await waitFor(() => expect(result.current.isAdmin).toBe(true))
    expect(m.adminCalls).toEqual(['checkAdminStatus'])
    await act(async () => m.authCb(null))
    await waitFor(() => expect(result.current.isAdmin).toBe(false))
    await act(async () => m.authCb({ uid: 'admin2' }))
    await waitFor(() => expect(m.adminCalls).toHaveLength(2))
  })
  test('disabled → no server call', async () => {
    renderHook(() => useIsAdmin(false))
    await act(async () => m.authCb({ uid: 'x' }))
    expect(m.adminCalls).toHaveLength(0)
  })
})
