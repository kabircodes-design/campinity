// Device regression (Galaxy A15): with the backend unreachable on a cold start,
// the 4 s profile safety net settled with profile = null and a fully onboarded
// student was routed into Campus Verification ("Verify you're a real student")
// until the connection came back. "Couldn't reach the profile" must not be
// treated like "this account has no profile yet".
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { act, cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'

const SRC = vi.hoisted(() => process.env.SRC_DIR)
const m = vi.hoisted(() => ({ authCb: null, subs: [], authValue: null, touches: [] }))

vi.mock(`${SRC}/firebase/firebase.js`, () => ({ auth: {}, db: {}, storage: {}, default: {} }))
vi.mock(`${SRC}/firebase/presenceService.js`, () => ({ HEARTBEAT_INTERVAL_MS: 60000, touchPresence: async (uid) => { m.touches.push(uid) } }))
vi.mock(`${SRC}/hooks/useAuthorEnrichment.js`, () => ({ primeAuthorCache: () => {} }))
vi.mock(`${SRC}/auth/utils/accountLocalData.js`, () => ({ syncAccountLocalData: () => {} }))
vi.mock('firebase/auth', () => ({ onAuthStateChanged: (_a, cb) => { m.authCb = cb; return () => {} } }))
vi.mock('firebase/firestore', () => ({
  doc: (_db, ...p) => p.join('/'),
  onSnapshot: (ref, next, error) => { const s = { ref, next, error }; m.subs.push(s); return () => {} }
}))
vi.mock(`${SRC}/context/AuthContext.jsx`, () => ({ useAuth: () => m.authValue }))
vi.mock(`${SRC}/hooks/useIsAdmin.js`, () => ({ useIsAdmin: () => ({ isAdmin: false, loading: false }) }))

const { useAuthUser } = await import(`${SRC}/auth/hooks/useAuthUser.js`)
const { default: ProtectedRoute } = await import(`${SRC}/auth/components/ProtectedRoute.jsx`)

let state
function Probe() { state = useAuthUser(); return null }
const snap = (data, fromCache = false) => ({ exists: () => !!data, data: () => data, metadata: { fromCache } })

beforeEach(() => { m.subs = []; m.authCb = null; m.touches = []; state = null })
afterEach(() => { cleanup(); try { sessionStorage.clear() } catch {} vi.useRealTimers() })

describe('auth hook: unreachable vs missing profile', () => {
  test('no server answer before the safety net → settled but UNAVAILABLE; recovers when the profile arrives', () => {
    vi.useFakeTimers()
    render(<Probe />)
    act(() => m.authCb({ uid: 'bob', emailVerified: true }))
    act(() => vi.advanceTimersByTime(4500))
    expect(state.profileSettled).toBe(true)
    expect(state.profile).toBeNull()
    expect(state.profileUnavailable).toBe(true)
    act(() => m.subs[0].next(snap({ fullName: 'Bob Dsouza', profileCompleted: true })))
    expect(state.profileUnavailable).toBe(false)
    expect(state.profile.profileCompleted).toBe(true)
  })
  test('the server saying "no document" is a genuinely new user, not unavailable', () => {
    render(<Probe />)
    act(() => m.authCb({ uid: 'new', emailVerified: true }))
    act(() => m.subs[0].next(snap(null)))
    expect(state.profileSettled).toBe(true)
    expect(state.profileUnavailable).toBe(false)
  })
  test('listener giving up after retries → unavailable', () => {
    vi.useFakeTimers()
    render(<Probe />)
    act(() => m.authCb({ uid: 'bob', emailVerified: true }))
    for (let i = 0; i < 5; i++) {
      act(() => m.subs[m.subs.length - 1].error({ code: 'unavailable' }))
      act(() => vi.advanceTimersByTime(10000))
    }
    expect(state.profileUnavailable).toBe(true)
  })
  test('device bug: a partial cached doc (queued local write) does not cancel "unavailable"', () => {
    vi.useFakeTimers()
    render(<Probe />)
    act(() => m.authCb({ uid: 'bob', emailVerified: true }))
    act(() => vi.advanceTimersByTime(4500))
    act(() => m.subs[0].next(snap({ lastActiveAt: 'x' }, true)))
    expect(state.profile).not.toBeNull() // the partial doc is there…
    expect(state.profileUnavailable).toBe(true) // …but it is not a profile
  })
  test('privacy: no presence heartbeat while the profile (and its activity-status choice) is unknown', () => {
    vi.useFakeTimers()
    render(<Probe />)
    act(() => m.authCb({ uid: 'bob', emailVerified: true }))
    act(() => vi.advanceTimersByTime(4500))
    expect(state.profileUnavailable).toBe(true)
    expect(m.touches).toEqual([])
    act(() => m.subs[0].next(snap({ profileCompleted: true, activityStatusVisible: false })))
    expect(m.touches).toEqual([]) // user turned it off: still nothing
  })
  test('a cached COMPLETED profile may proceed while the server is unreachable', () => {
    vi.useFakeTimers()
    render(<Probe />)
    act(() => m.authCb({ uid: 'bob', emailVerified: true }))
    act(() => m.subs[0].next(snap({ profileCompleted: true }, true)))
    act(() => vi.advanceTimersByTime(4500))
    expect(state.profileUnavailable).toBe(false)
  })
  test('signed out is never "unavailable"', () => {
    render(<Probe />)
    act(() => m.authCb(null))
    expect(state.profileUnavailable).toBe(false)
  })
})

describe('route guard', () => {
  function Where() { const l = useLocation(); return <p data-testid="where">{l.pathname}</p> }
  const renderGuarded = (stage = 'home') => render(
    <MemoryRouter initialEntries={['/home']}>
      <Routes>
        <Route path="/home" element={<ProtectedRoute stage={stage}><p>inside</p></ProtectedRoute>} />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>
  )
  test('unreachable profile (device online) → "Campinity is temporarily unavailable", NOT campus verification', () => {
    m.authValue = { user: { uid: 'bob', emailVerified: true }, profile: null, loading: false, profileSettled: true, profileUnavailable: true }
    renderGuarded()
    expect(screen.getByTestId('profile-unavailable').textContent).toMatch(/Campinity is temporarily unavailable/)
    expect(screen.getByTestId('profile-unavailable').textContent).not.toMatch(/internet/i)
    expect(screen.getByRole('alert')).toBeTruthy()
    expect(screen.queryByTestId('where')).toBeNull()
  })
  test('a genuinely missing profile still goes to onboarding (unchanged)', () => {
    m.authValue = { user: { uid: 'new', emailVerified: true }, profile: null, loading: false, profileSettled: true, profileUnavailable: false }
    renderGuarded()
    expect(screen.getByTestId('where').textContent).toBe('/campus-verification')
  })
  test('a completed profile renders the page (unchanged)', () => {
    m.authValue = { user: { uid: 'bob', emailVerified: true }, profile: { profileCompleted: true }, loading: false, profileSettled: true, profileUnavailable: false }
    renderGuarded()
    expect(screen.getByText('inside')).toBeTruthy()
  })
})

describe('"Can\'t reach Campinity" recovers on its own (device finding)', () => {
  test('retries when the device comes back online, and on a backoff otherwise; Try again works', async () => {
    vi.useFakeTimers()
    const { ProfileUnavailable } = await import(`${SRC}/auth/components/ProtectedRoute.jsx`)
    const onRetry = vi.fn()
    render(<ProfileUnavailable onRetry={onRetry} />)
    act(() => { window.dispatchEvent(new Event('online')) })
    expect(onRetry).toHaveBeenCalledTimes(1)
    act(() => vi.advanceTimersByTime(15000))
    expect(onRetry).toHaveBeenCalledTimes(2)
    act(() => { screen.getByRole('button', { name: 'Try again' }).click() })
    expect(onRetry).toHaveBeenCalledTimes(3)
  })
})

test('device regression: re-renders do not restart the retry timer', async () => {
  vi.useFakeTimers()
  const { ProfileUnavailable } = await import(`${SRC}/auth/components/ProtectedRoute.jsx`)
  const calls = []
  const { rerender } = render(<ProfileUnavailable onRetry={() => calls.push(1)} />)
  for (let i = 0; i < 6; i++) { act(() => vi.advanceTimersByTime(3000)); rerender(<ProfileUnavailable onRetry={() => calls.push(1)} />) }
  expect(calls.length).toBe(1) // fired at 15 s despite a re-render every 3 s
})
