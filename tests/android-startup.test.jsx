// Android startup on the Galaxy A15 (2026-11-30): the installed "Campinity"
// was a LOCAL TEST BUILD (emulator-backed debug APK). Used on its own, without
// the developer's emulators + adb reverse, it can never connect, and the
// truthful-but-generic "Campinity is temporarily unavailable" read like a
// Campinity outage. A test build now says what it is; production builds are
// unaffected (the flag needs a DEV build AND VITE_USE_FIREBASE_EMULATORS).
import { afterEach, describe, expect, test, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import path from 'node:path'

const SRC = vi.hoisted(() => process.env.SRC_DIR)
vi.mock(`${SRC}/firebase/firebase.js`, () => ({ auth: {}, db: {}, storage: {}, default: {} }))
vi.mock(`${SRC}/context/AuthContext.jsx`, () => ({ useAuth: () => ({ user: null, profile: null, loading: false }) }))
vi.mock(`${SRC}/hooks/useIsAdmin.js`, () => ({ useIsAdmin: () => ({ isAdmin: false, loading: false }) }))

const net = await import(`${SRC}/net/connectivity.js`)
const { ProfileUnavailable } = await import(`${SRC}/auth/components/ProtectedRoute.jsx`)
const unreachable = Object.assign(new Error('Failed to fetch'), { code: 'unavailable' })

afterEach(() => { cleanup(); vi.unstubAllEnvs() })

describe('local test build detection', () => {
  test('only a DEV build with the emulator flag is a local test build', () => {
    expect(net.isLocalTestBuild({ DEV: true, VITE_USE_FIREBASE_EMULATORS: 'true' })).toBe(true)
    expect(net.isLocalTestBuild({ DEV: false, VITE_USE_FIREBASE_EMULATORS: 'true' })).toBe(false) // a production `vite build`
    expect(net.isLocalTestBuild({ DEV: true })).toBe(false)
    expect(net.isLocalTestBuild({ DEV: true, VITE_USE_FIREBASE_EMULATORS: 'false' })).toBe(false)
    expect(net.isLocalTestBuild(undefined)).toBe(false)
  })
  test('the same condition firebase.js uses to connect to the emulators', () => {
    const fb = readFileSync(path.join(SRC, 'firebase', 'firebase.js'), 'utf8')
    expect(fb).toMatch(/import\.meta\.env\.DEV && import\.meta\.env\.VITE_USE_FIREBASE_EMULATORS === 'true'/)
  })
})

describe('messages', () => {
  test('a test build that can\'t reach its servers says it is a test build', () => {
    const m = net.connectivityMessage(unreachable, { DEV: true, VITE_USE_FIREBASE_EMULATORS: 'true' })
    expect(m).toMatch(/^Campinity is temporarily unavailable\./)
    expect(m).toContain(net.TEST_BUILD_HINT)
  })
  test('production builds: exactly the previous messages', () => {
    expect(net.connectivityMessage(unreachable, { DEV: false })).toBe(net.CONNECTIVITY_MESSAGES.unavailable)
    expect(net.connectivityMessage(new Error('Missing or insufficient permissions.'), { DEV: true, VITE_USE_FIREBASE_EMULATORS: 'true' })).toBeNull()
  })
  test('offline is offline, test build or not', () => {
    const spy = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    try {
      expect(net.connectivityMessage(unreachable, { DEV: true, VITE_USE_FIREBASE_EMULATORS: 'true' })).toBe(net.CONNECTIVITY_MESSAGES.offline)
    } finally { spy.mockRestore() }
  })
})

describe('the full-screen "unavailable" state at startup', () => {
  test('in a local test build it explains why, and still retries on its own', () => {
    vi.stubEnv('VITE_USE_FIREBASE_EMULATORS', 'true')
    render(<ProfileUnavailable onRetry={() => {}} />)
    const el = screen.getByTestId('profile-unavailable')
    expect(el.dataset.testBuild).toBe('true')
    expect(el.textContent).toContain('This is a test build of Campinity')
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy()
  })
  test('in any other build it is unchanged', () => {
    vi.stubEnv('VITE_USE_FIREBASE_EMULATORS', '')
    render(<ProfileUnavailable onRetry={() => {}} />)
    const el = screen.getByTestId('profile-unavailable')
    expect(el.dataset.testBuild).toBeUndefined()
    expect(el.textContent).toContain("Please try again. We'll keep trying and pick up where you left off.")
    expect(el.textContent).not.toContain('test build')
  })
})
