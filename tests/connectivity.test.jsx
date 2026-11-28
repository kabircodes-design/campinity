// False "Check your internet connection" (Galaxy A15, 2026-11-28): the phone had
// validated Wi-Fi, but the backend was unreachable (emulator build with its
// local emulators stopped). "Check your internet" must be reserved for a device
// that is actually offline; an online device gets "Campinity is temporarily
// unavailable".
import { afterEach, describe, expect, test, vi } from 'vitest'
import { act, cleanup, render, screen } from '@testing-library/react'

const SRC = vi.hoisted(() => process.env.SRC_DIR)
vi.mock(`${SRC}/firebase/firebase.js`, () => ({ auth: {}, db: {}, storage: {}, default: {} }))
vi.mock(`${SRC}/context/AuthContext.jsx`, () => ({ useAuth: () => ({ user: null, profile: null, loading: false }) }))
vi.mock(`${SRC}/hooks/useIsAdmin.js`, () => ({ useIsAdmin: () => ({ isAdmin: false, loading: false }) }))
const net = await import(`${SRC}/net/connectivity.js`)
const { getAuthErrorMessage } = await import(`${SRC}/auth/utils/authErrorMessages.js`)
const { ProfileUnavailable } = await import(`${SRC}/auth/components/ProtectedRoute.jsx`)
const { useAuthForm } = await import(`${SRC}/auth/hooks/useAuthForm.js`)
vi.setConfig({ testTimeout: 30000 })

let onLine = true
Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => onLine })
const goOffline = () => { onLine = false; window.dispatchEvent(new Event('offline')) }
const goOnline = () => { onLine = true; window.dispatchEvent(new Event('online')) }
afterEach(() => { cleanup(); try { sessionStorage.clear() } catch {} onLine = true; vi.useRealTimers() })

const authNet = Object.assign(new Error('Firebase: Error (auth/network-request-failed).'), { code: 'auth/network-request-failed' })
const fsUnavailable = Object.assign(new Error('Failed to get document because the client is offline.'), { code: 'unavailable' })
const fnUnavailable = Object.assign(new Error('unavailable'), { code: 'functions/unavailable' })

describe('classification', () => {
  test('a network failure while ONLINE is the service, not the user', () => {
    for (const err of [authNet, fsUnavailable, fnUnavailable, new TypeError('Failed to fetch'), { code: 'deadline-exceeded' }]) {
      expect(net.connectivityKind(err)).toBe('unavailable')
    }
    expect(getAuthErrorMessage(authNet)).toBe(net.CONNECTIVITY_MESSAGES.unavailable)
    expect(getAuthErrorMessage(authNet)).not.toMatch(/internet/i)
  })
  test('the same failure while the DEVICE is offline says so', () => {
    onLine = false
    expect(net.connectivityKind(authNet)).toBe('offline')
    expect(getAuthErrorMessage(authNet)).toMatch(/Check your internet connection/)
  })
  test('real errors are never relabelled as connectivity — online or offline', () => {
    const wrongPw = { code: 'auth/invalid-credential', message: 'Firebase: Error (auth/invalid-credential).' }
    const reasoned = { code: 'functions/unavailable', message: 'Admin backend paused', details: { reason: 'maintenance' } }
    for (const state of [true, false]) {
      onLine = state
      expect(net.connectivityKind(wrongPw)).toBeNull()
      expect(net.connectivityKind(reasoned)).toBeNull()
      expect(net.connectivityKind({ code: 'permission-denied', message: 'Missing or insufficient permissions.' })).toBeNull()
    }
    onLine = true
    expect(getAuthErrorMessage(wrongPw)).not.toMatch(/internet|unavailable/i)
  })
})

describe('"unavailable" full-screen state follows the device live', () => {
  test('online → temporarily unavailable; goes offline → check your internet; back online → retries', async () => {
    const onRetry = vi.fn()
    render(<ProfileUnavailable onRetry={onRetry} />)
    const el = () => screen.getByTestId('profile-unavailable')
    expect(el().dataset.reason).toBe('unavailable')
    expect(el().textContent).toMatch(/Campinity is temporarily unavailable/)
    expect(el().textContent).not.toMatch(/internet/i)
    act(goOffline)
    expect(el().dataset.reason).toBe('offline')
    expect(el().textContent).toMatch(/You're offline/)
    expect(el().textContent).toMatch(/Check your internet connection/)
    expect(onRetry).not.toHaveBeenCalled()
    act(goOnline)
    expect(onRetry).toHaveBeenCalledTimes(1)
    expect(el().dataset.reason).toBe('unavailable')
  })
  test('bounded backoff: 15 s, 30 s, 60 s, then every 60 s — never a tight loop, never while offline', async () => {
    vi.useFakeTimers()
    const onRetry = vi.fn()
    render(<ProfileUnavailable onRetry={onRetry} />)
    act(() => vi.advanceTimersByTime(14999)); expect(onRetry).toHaveBeenCalledTimes(0)
    act(() => vi.advanceTimersByTime(1)); expect(onRetry).toHaveBeenCalledTimes(1)
    act(() => vi.advanceTimersByTime(30000)); expect(onRetry).toHaveBeenCalledTimes(2)
    act(() => vi.advanceTimersByTime(60000)); expect(onRetry).toHaveBeenCalledTimes(3)
    act(() => vi.advanceTimersByTime(60000)); expect(onRetry).toHaveBeenCalledTimes(4)
    onLine = false
    act(() => vi.advanceTimersByTime(180000))
    expect(onRetry).toHaveBeenCalledTimes(4) // no reloads while the device has no network
  })
})

describe('no duplicate submissions', () => {
  test('two submits in the same tick start ONE request (slow network double-tap)', async () => {
    let form
    const validate = () => ({})
    function F() { form = useAuthForm({ initialValues: { email: 'a@b.co' }, validate }); return null }
    render(<F />)
    let release
    const onValid = vi.fn(() => new Promise((r) => { release = r }))
    const submit = form.handleSubmit(onValid)
    const ev = { preventDefault() {} }
    await act(async () => { submit(ev); submit(ev) })
    expect(onValid).toHaveBeenCalledTimes(1)
    await act(async () => { release() })
    onValid.mockImplementation(async () => {})
    await act(async () => { await form.handleSubmit(onValid)(ev) }) // a later, deliberate retry still works
    expect(onValid).toHaveBeenCalledTimes(2)
  })
})
