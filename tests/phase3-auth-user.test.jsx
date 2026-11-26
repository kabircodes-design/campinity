// Phase 3 — the profile in useAuthUser always belongs to the signed-in Firebase
// UID: a direct A → B switch must never expose A's profile while B is signed in
// (not even while B's profile listener is retrying after an error), and a
// direct A → B switch inside a running page (e.g. another tab signed in as B)
// hard-reloads so nothing from A survives in memory. Firebase mocked; real hook.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'

const SRC = vi.hoisted(() => process.env.SRC_DIR)
const m = vi.hoisted(() => ({ authCb: null, subs: [] }))

vi.mock(`${SRC}/firebase/firebase.js`, () => ({ auth: {}, db: {}, storage: {}, default: {} }))
vi.mock(`${SRC}/firebase/presenceService.js`, () => ({ HEARTBEAT_INTERVAL_MS: 60000, touchPresence: async () => {} }))
vi.mock(`${SRC}/hooks/useAuthorEnrichment.js`, () => ({ primeAuthorCache: () => {} }))
vi.mock(`${SRC}/auth/utils/accountLocalData.js`, () => ({ syncAccountLocalData: () => {} }))
vi.mock('firebase/auth', () => ({ onAuthStateChanged: (_a, cb) => { m.authCb = cb; return () => {} } }))
vi.mock('firebase/firestore', () => ({
  doc: (_db, ...p) => p.join('/'),
  onSnapshot: (ref, next, error) => { const s = { ref, next, error, active: true }; m.subs.push(s); return () => { s.active = false } }
}))

const { useAuthUser } = await import(`${SRC}/auth/hooks/useAuthUser.js`)
let state
function Probe() { state = useAuthUser(); return null }
const snap = (data) => ({ exists: () => !!data, data: () => data, metadata: { fromCache: false } })
const latest = (uid) => [...m.subs].reverse().find((s) => s.ref === `users/${uid}` && s.active)

const realLocation = window.location
let reloads = []
beforeEach(() => {
  vi.useFakeTimers(); m.subs = []; m.authCb = null; state = null; reloads = []
  delete window.location
  window.location = { ...realLocation, pathname: '/home', search: '', replace: (u) => reloads.push(u), reload: () => reloads.push('reload') }
})
afterEach(() => { cleanup(); vi.useRealTimers(); window.location = realLocation })

describe('profile always matches the signed-in UID', () => {
  test("direct switch A → B: A's profile is never exposed while B is signed in", () => {
    render(<Probe />)
    act(() => m.authCb({ uid: 'alice', emailVerified: true }))
    act(() => latest('alice').next(snap({ uid: 'alice', fullName: 'Alice Mehta', profileCompleted: true })))
    expect(state.profile.displayName).toBe('Alice Mehta')
    act(() => m.authCb({ uid: 'bob', emailVerified: true })) // no sign-out in between
    expect(state.user.uid).toBe('bob')
    expect(state.profile).toBeNull() // NOT Alice's
    expect(state.profileSettled).toBe(false)
  })
  test("B's listener errors and retries: A's profile still never shows; B's arrives after the retry", () => {
    render(<Probe />)
    act(() => m.authCb({ uid: 'alice', emailVerified: true }))
    act(() => latest('alice').next(snap({ uid: 'alice', fullName: 'Alice Mehta', profileCompleted: true })))
    act(() => m.authCb({ uid: 'bob', emailVerified: true }))
    act(() => latest('bob').error({ code: 'permission-denied' }))
    expect(state.profile).toBeNull()
    act(() => vi.advanceTimersByTime(1000))
    expect(state.profile).toBeNull()
    act(() => latest('bob').next(snap({ uid: 'bob', fullName: 'Bob Dsouza', profileCompleted: true })))
    expect(state.profile.displayName).toBe('Bob Dsouza')
  })
  test('a late snapshot from the previous account (already unsubscribed) cannot overwrite the new one', () => {
    render(<Probe />)
    act(() => m.authCb({ uid: 'alice', emailVerified: true }))
    const aliceSub = latest('alice')
    act(() => m.authCb({ uid: 'bob', emailVerified: true }))
    act(() => latest('bob').next(snap({ uid: 'bob', fullName: 'Bob Dsouza', profileCompleted: true })))
    act(() => aliceSub.next(snap({ uid: 'alice', fullName: 'Alice Mehta', profileCompleted: true }))) // stale callback
    expect(state.profile.displayName).toBe('Bob Dsouza')
  })
})

describe('direct account switch in a running page', () => {
  test('A → B without sign-out (e.g. another tab) hard-reloads the page', () => {
    render(<Probe />)
    act(() => m.authCb({ uid: 'alice', emailVerified: true }))
    act(() => m.authCb({ uid: 'bob', emailVerified: true }))
    expect(reloads.length).toBe(1)
  })
  test('normal sign-in (nobody → A) and sign-out (A → nobody → B) do not force a reload here', () => {
    render(<Probe />)
    act(() => m.authCb(null))
    act(() => m.authCb({ uid: 'alice', emailVerified: true }))
    act(() => m.authCb(null))
    act(() => m.authCb({ uid: 'bob', emailVerified: true }))
    expect(reloads).toEqual([])
  })
})
