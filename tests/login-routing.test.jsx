// Post-login routing reads the SERVER copy of the user's own profile.
// Regression for: a user whose ID was pending landed on /campus-verification
// right after logging in, because the one-time read returned a partial
// cached users/{uid} (only this device's presence-heartbeat write). Firebase
// is mocked; the real userProfile.js, ProtectedRoute.jsx, googleAuth.js and
// LoginPage.jsx run.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'

vi.setConfig({ testTimeout: 30000 })

const SRC = vi.hoisted(() => process.env.SRC_DIR)
// server: what Firestore's backend holds; cache: what the local cache holds
// (a partial doc right after sign-in). offline: the server can't be reached.
const m = vi.hoisted(() => ({ server: {}, serverSeq: {}, cache: {}, offline: false, otherError: null, reads: [], writes: [], current: null, authCb: null, listeners: [] }))

vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => false } }))
vi.mock(`${SRC}/firebase/firebase.js`, () => ({
  auth: { get currentUser() { return m.current } },
  db: {}, storage: {}, googleProvider: { providerId: 'google.com' }, default: {}
}))
vi.mock('firebase/firestore', async (orig) => {
  const snap = (data) => ({ exists: () => data != null, data: () => data })
  return {
    ...(await orig()),
    doc: (_db, ...p) => ({ path: p.join('/') }),
    getDoc: async (ref) => { m.reads.push(['cache-or-server', ref.path]); return snap(m.cache[ref.path]) },
    getDocFromServer: async (ref) => {
      m.reads.push(['server', ref.path])
      if (m.otherError) throw m.otherError
      if (m.offline) throw Object.assign(new Error('Failed to get document from server.'), { code: 'unavailable' })
      // serverSeq: successive answers for one doc (e.g. the SDK's brief
      // heartbeat-only copy, then the real document).
      const seq = m.serverSeq[ref.path]
      if (seq?.length) return snap(seq.length > 1 ? seq.shift() : seq[0])
      return snap(m.server[ref.path])
    },
    onSnapshot: (ref, next, error) => { const l = { ref, next, error }; m.listeners.push(l); return () => {} },
    setDoc: async (ref, data, opts) => { m.writes.push([ref.path, data, opts]) },
    serverTimestamp: () => 'SERVER_TS'
  }
})
vi.mock('firebase/auth', async (orig) => ({
  ...(await orig()),
  setPersistence: async () => {},
  getRedirectResult: async () => null,
  onAuthStateChanged: (_a, cb) => { m.authCb = cb; return () => {} },
  signInWithEmailAndPassword: async (_a, email) => {
    m.current = { uid: email.split('@')[0], email, emailVerified: true, reload: async () => {} }
    return { user: m.current }
  }
}))
vi.mock(`${SRC}/theme/useTheme.js`, () => ({ useTheme: () => ({ mode: 'system', resolvedIsDark: false, setMode: () => {}, theme: { id: 'default' } }) }))
vi.mock(`${SRC}/context/AuthContext.jsx`, () => ({ useAuth: () => ({ user: null, profile: null, loading: false }) }))
vi.mock(`${SRC}/hooks/useAuthorEnrichment.js`, () => ({ primeAuthorCache: () => {} }))
vi.mock(`${SRC}/auth/utils/accountLocalData.js`, () => ({ syncAccountLocalData: () => {} }))

const { getOwnProfileForRouting, ensureUserDoc } = await import(`${SRC}/auth/utils/userProfile.js`)
const { resolvePostAuthRoute, resolveOnboardingRoute } = await import(`${SRC}/auth/components/ProtectedRoute.jsx`)
const { routeAfterGoogleSignIn } = await import(`${SRC}/auth/utils/googleAuth.js`)
const { MemoryRouter, Routes, Route, useLocation } = await import('react-router-dom')
const { default: LoginPage } = await import(`${SRC}/auth/pages/LoginPage.jsx`)
const { useAuthUser } = await import(`${SRC}/auth/hooks/useAuthUser.js`)

const PENDING = { uid: 'pat', profileCompleted: false, verificationMethod: 'college_id', verificationStatus: 'pending' }
const PARTIAL = { lastActiveAt: 'local-write' } // what the cache held in the traced bug

beforeEach(() => {
  m.server = {}; m.serverSeq = {}; m.cache = {}; m.offline = false; m.otherError = null; m.reads = []; m.writes = []; m.current = null; m.authCb = null; m.listeners = []
})
afterEach(cleanup)

describe('server-first profile read for routing', () => {
  test('a complete SERVER profile wins over an incomplete cached one (the traced bug)', async () => {
    m.server['users/pat'] = PENDING
    m.cache['users/pat'] = PARTIAL
    const r = await getOwnProfileForRouting('pat')
    expect(r).toEqual({ profile: PENDING, confirmed: true })
    expect(m.reads).toEqual([['server', 'users/pat']]) // the cache is never consulted
    expect(resolvePostAuthRoute(r)).toBe('/create-profile')
    // …whereas routing on the partial cached doc is exactly what went wrong:
    expect(resolveOnboardingRoute(PARTIAL)).toBe('/campus-verification')
  })

  test('every verification state routes correctly', () => {
    const route = (profile) => resolvePostAuthRoute({ profile, confirmed: true })
    expect(route({ verificationStatus: 'not_started', profileCompleted: false })).toBe('/campus-verification')
    expect(route(null)).toBe('/campus-verification') // brand-new account
    expect(route(PENDING)).toBe('/create-profile')
    expect(route({ verificationMethod: 'skipped', verificationStatus: 'not_started', profileCompleted: false })).toBe('/create-profile')
    expect(route({ ...PENDING, profileCompleted: true })).toBe('/home')
    expect(route({ verifiedCampus: true, profileCompleted: true })).toBe('/home')
  })

  test('offline: never routes on the cache — goes to /home, whose guard waits for the server profile', async () => {
    m.offline = true
    m.cache['users/pat'] = PARTIAL
    const r = await getOwnProfileForRouting('pat')
    expect(r).toEqual({ profile: null, confirmed: false })
    expect(resolvePostAuthRoute(r)).toBe('/home')
    expect(m.reads).toEqual([['server', 'users/pat']])
  })

  test('a heartbeat-only "server" copy (the SDK race traced in a real browser) is re-read until the real profile arrives', async () => {
    m.serverSeq['users/pat'] = [{ lastActiveAt: 'ts' }, PENDING]
    const r = await getOwnProfileForRouting('pat')
    expect(r).toEqual({ profile: PENDING, confirmed: true })
    expect(m.reads).toEqual([['server', 'users/pat'], ['server', 'users/pat']])
    expect(resolvePostAuthRoute(r)).toBe('/create-profile')
  })

  test('if the server really holds only heartbeat data, that is accepted after a few re-reads (no hang, same routing as before)', async () => {
    m.serverSeq['users/odd'] = [{ lastActiveAt: 'ts' }]
    const r = await getOwnProfileForRouting('odd')
    expect(r).toEqual({ profile: { lastActiveAt: 'ts' }, confirmed: true })
    expect(m.reads).toHaveLength(4)
    expect(resolvePostAuthRoute(r)).toBe('/campus-verification')
  })

  test('other errors (e.g. permission-denied) still surface instead of being guessed around', async () => {
    m.otherError = Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied' })
    await expect(getOwnProfileForRouting('pat')).rejects.toMatchObject({ code: 'permission-denied' })
  })
})

describe('ensureUserDoc (Google sign-in and email-verification continuation)', () => {
  test('creates the doc only when the server confirms it is missing', async () => {
    expect(await ensureUserDoc({ uid: 'newbie', email: 'n@campus.test' })).toBe(null)
    expect(m.writes).toHaveLength(1)
    expect(m.writes[0][0]).toBe('users/newbie')
  })

  test('an existing account is returned from the server and never overwritten', async () => {
    m.server['users/pat'] = PENDING
    m.cache['users/pat'] = PARTIAL
    expect(await ensureUserDoc({ uid: 'pat', email: 'pat@campus.test' })).toEqual(PENDING)
    expect(m.writes).toHaveLength(0)
  })

  test('offline: throws (code unavailable) and creates nothing — a cached/missing doc is never trusted', async () => {
    m.offline = true
    await expect(ensureUserDoc({ uid: 'pat', email: 'pat@campus.test' })).rejects.toMatchObject({ code: 'unavailable' })
    expect(m.writes).toHaveLength(0)
  })

  test('Google sign-in: a pending user goes to Create Profile; offline shows a clear message', async () => {
    m.server['users/pat'] = PENDING
    m.cache['users/pat'] = PARTIAL
    const nav = vi.fn()
    await routeAfterGoogleSignIn({ uid: 'pat', email: 'pat@gmail.test', emailVerified: true }, nav)
    expect(nav).toHaveBeenCalledWith('/create-profile')
    m.offline = true
    await expect(routeAfterGoogleSignIn({ uid: 'pat', email: 'pat@gmail.test', emailVerified: true }, vi.fn())).rejects.toThrow(/couldn’t reach Campinity/)
  })

  test('Google sign-in with an unverified email still goes to /verify-email first', async () => {
    const nav = vi.fn()
    await routeAfterGoogleSignIn({ uid: 'u', email: 'u@gmail.test', emailVerified: false }, nav)
    expect(nav).toHaveBeenCalledWith('/verify-email')
    expect(m.reads).toHaveLength(0)
  })
})

describe('LoginPage (email + password)', () => {
  function Where() { const l = useLocation(); return <p data-testid="where">{l.pathname}</p> }
  const renderLogin = () => render(
    <MemoryRouter initialEntries={['/login']}>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>
  )
  const logIn = async (email) => {
    renderLogin()
    fireEvent.change(document.querySelector('#login-email'), { target: { value: email } })
    fireEvent.change(document.querySelector('#login-password'), { target: { value: 'Campus!Pass2026' } })
    fireEvent.click(screen.getByRole('button', { name: /^Log in/ }))
    await waitFor(() => expect(screen.getByTestId('where')).toBeTruthy())
    return screen.getByTestId('where').textContent
  }

  test('fresh login: pending user (incomplete cache) → Create Profile', async () => {
    m.server['users/pat'] = PENDING
    m.cache['users/pat'] = PARTIAL
    expect(await logIn('pat@campus.test')).toBe('/create-profile')
  })

  test('account switch: each login reads ITS OWN server profile, never the previous account’s', async () => {
    m.server['users/done'] = { profileCompleted: true }
    m.server['users/pat'] = PENDING
    m.server['users/newb'] = { verificationStatus: 'not_started', profileCompleted: false }
    expect(await logIn('done@campus.test')).toBe('/home')
    cleanup()
    expect(await logIn('pat@campus.test')).toBe('/create-profile')
    cleanup()
    expect(await logIn('newb@campus.test')).toBe('/campus-verification')
    expect(m.reads.map((r) => r[1])).toEqual(['users/done', 'users/pat', 'users/newb'])
  })

  test('skipped user → Create Profile; completed → Home', async () => {
    m.server['users/skip'] = { verificationMethod: 'skipped', verificationStatus: 'not_started', profileCompleted: false }
    m.server['users/fin'] = { profileCompleted: true, verificationStatus: 'pending' }
    expect(await logIn('skip@campus.test')).toBe('/create-profile')
    cleanup()
    expect(await logIn('fin@campus.test')).toBe('/home')
  })

  test('offline after sign-in → /home (guarded), not a guess from the cache', async () => {
    m.offline = true
    m.cache['users/pat'] = PARTIAL
    expect(await logIn('pat@campus.test')).toBe('/home')
  })
})

describe('presence heartbeat waits for the server profile (root cause of the race)', () => {
  const heartbeats = () => m.writes.filter(([, data]) => data && 'lastActiveAt' in data && Object.keys(data).length === 1)
  const snapshot = (data, fromCache) => ({ exists: () => data != null, data: () => data, metadata: { fromCache } })

  test('no users/{uid} heartbeat write while only cached/partial data is known; it starts once the server copy arrives', async () => {
    const { result } = renderHook(() => useAuthUser())
    await act(async () => m.authCb({ uid: 'pat', email: 'pat@campus.test', emailVerified: true }))
    expect(heartbeats()).toHaveLength(0)
    const l = m.listeners.find((x) => x.ref.path === 'users/pat')
    await act(async () => l.next(snapshot({ lastActiveAt: 'local' }, true))) // cached first snapshot
    expect(result.current.profileSettled).toBe(false)
    expect(heartbeats()).toHaveLength(0)
    await act(async () => l.next(snapshot(PENDING, false))) // server copy
    expect(result.current.profileSettled).toBe(true)
    await waitFor(() => expect(heartbeats()).toHaveLength(1))
    expect(heartbeats()[0][0]).toBe('users/pat')
  })

  test('switching accounts: the new account’s heartbeat also waits for ITS server profile', async () => {
    renderHook(() => useAuthUser())
    await act(async () => m.authCb({ uid: 'done', email: 'd@campus.test', emailVerified: true }))
    await act(async () => m.listeners.find((x) => x.ref.path === 'users/done').next(snapshot({ profileCompleted: true }, false)))
    await waitFor(() => expect(heartbeats().map((w) => w[0])).toEqual(['users/done']))
    await act(async () => m.authCb(null))
    await act(async () => m.authCb({ uid: 'pat', email: 'pat@campus.test', emailVerified: true }))
    expect(heartbeats().map((w) => w[0])).toEqual(['users/done']) // nothing for pat yet
    await act(async () => m.listeners.find((x) => x.ref.path === 'users/pat').next(snapshot(PENDING, false)))
    await waitFor(() => expect(heartbeats().map((w) => w[0])).toEqual(['users/done', 'users/pat']))
  })
})
