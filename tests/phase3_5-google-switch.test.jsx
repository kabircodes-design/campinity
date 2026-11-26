// Phase 3.5: Google sign-in while another account is still signed in.
// The login/signup pages are shown to half-signed-in accounts (unverified or
// mid-onboarding). "Continue with Google" must never open Google's popup on
// top of that session: it first asks the user to confirm signing out. On
// confirmation, the centralised sign-out (logOut: cleanup, signOut, full page
// load) runs. After the reload, Google opens with the account chooser
// (prompt: select_account) on a clean page. Cancel and failures leave a safe,
// understandable state. Firebase is mocked; the app's real pages,
// accountService, accountLocalData and googleAuth run.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

vi.setConfig({ testTimeout: 30000 })

const SRC = vi.hoisted(() => process.env.SRC_DIR)
const m = vi.hoisted(() => ({ calls: [], current: null, signOutFails: false, popup: null, profile: null }))

vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => false } }))
vi.mock(`${SRC}/firebase/firebase.js`, () => ({
  auth: { get currentUser() { return m.current } },
  db: {}, storage: {}, googleProvider: { providerId: 'google.com', customParameters: { prompt: 'select_account' } }, default: {}
}))
vi.mock('firebase/auth', async (orig) => ({
  ...(await orig()),
  signOut: async () => {
    m.calls.push(['signOut', m.current?.uid || null])
    if (m.signOutFails) throw Object.assign(new Error('network'), { code: 'auth/network-request-failed' })
    m.current = null
  },
  setPersistence: async () => {},
  getRedirectResult: async () => null,
  signInWithRedirect: async () => { m.calls.push(['redirect']) },
  signInWithPopup: async (_auth, provider) => {
    m.calls.push(['popup', m.current?.uid || null, provider?.customParameters?.prompt || null])
    return m.popup()
  }
}))
vi.mock(`${SRC}/firebase/deviceService.js`, () => ({ getOrCreateDeviceId: () => 'dev-1', disableDevice: async () => {} }))
vi.mock(`${SRC}/media/privateMedia.jsx`, () => ({ clearPrivateMediaCache: () => {} }))
vi.mock(`${SRC}/theme/useTheme.js`, () => ({ useTheme: () => ({ mode: 'system', resolvedIsDark: false, setMode: () => {}, theme: { id: 'default' } }) }))
vi.mock(`${SRC}/context/AuthContext.jsx`, () => ({ useAuth: () => ({ user: m.current, profile: null, loading: false }) }))
vi.mock(`${SRC}/auth/utils/userProfile.js`, () => ({ ensureUserDoc: async () => m.profile, getUserProfile: async () => m.profile, createInitialUserDoc: async () => {} }))
vi.mock(`${SRC}/components/SignupCelebration.jsx`, () => ({ default: () => null }))
vi.mock(`${SRC}/firebase/emailVerificationService.js`, () => ({ EMAIL_VERIFICATION_PROVIDER: 'firebase', RESEND_COOLDOWN_SECONDS: 60, sendVerificationEmail: async () => ({ ok: true }), applyFirebaseVerificationCode: async () => ({ ok: true }), verifyEmailVerificationToken: async () => ({ ok: true }) }))

const { MemoryRouter, Routes, Route, useLocation } = await import('react-router-dom')
const { default: LoginPage } = await import(`${SRC}/auth/pages/LoginPage.jsx`)
const { default: SignupPage } = await import(`${SRC}/auth/pages/SignupPage.jsx`)

const realLocation = window.location
let replaced = []
beforeEach(() => {
  m.calls = []; m.current = null; m.signOutFails = false; m.profile = { profileCompleted: true }
  m.popup = async () => { m.current = { uid: 'bob', email: 'bob@gmail.test', emailVerified: true }; return { user: m.current } }
  replaced = []
  delete window.location
  window.location = { ...realLocation, pathname: '/login', replace: (url) => { replaced.push(url); m.calls.push(['reload', url]) } }
  localStorage.clear(); sessionStorage.clear()
})
afterEach(() => { cleanup(); window.location = realLocation })

const ALICE = { uid: 'alice', email: 'alice@campus.test', emailVerified: false }
function Where() { const l = useLocation(); return <p data-testid="where">{l.pathname}</p> }
const renderAt = (path, Page) => render(
  <MemoryRouter initialEntries={[path]}>
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/signup" element={<SignupPage />} />
      <Route path="*" element={<Where />} />
    </Routes>
  </MemoryRouter>
)
const googleButton = () => screen.getByRole('button', { name: /Continue with Google/ })
const kinds = () => m.calls.map((c) => c[0])

describe.each([
  ['login', '/login'],
  ['signup', '/signup']
])('%s page: Google while another account is still signed in', (_name, path) => {
  test('never opens Google on top of the current session; asks to sign out first', async () => {
    m.current = { ...ALICE }
    renderAt(path)
    fireEvent.click(googleButton())
    const dialog = await screen.findByRole('alertdialog')
    expect(dialog.textContent).toMatch(/alice@campus\.test/)
    expect(dialog.textContent).toMatch(/sign(ed)? out/i)
    expect(kinds()).not.toContain('popup')
    expect(kinds()).not.toContain('redirect')
    expect(kinds()).not.toContain('signOut')
    expect(m.current?.uid).toBe('alice')
  })

  test('cancel: nothing changes, the current account stays signed in, no reload', async () => {
    m.current = { ...ALICE }
    localStorage.setItem('campinity:postDraft', 'kept')
    renderAt(path)
    fireEvent.click(googleButton())
    fireEvent.click(await screen.findByRole('button', { name: /Cancel/ }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(m.calls).toEqual([])
    expect(replaced).toEqual([])
    expect(m.current?.uid).toBe('alice')
    expect(localStorage.getItem('campinity:postDraft')).toBe('kept')
    expect(googleButton()).toBeTruthy()
  })

  test('confirm: the centralised sign-out runs (cleanup + signOut) and the page fully reloads, without opening Google', async () => {
    m.current = { ...ALICE }
    localStorage.setItem('campinity:postDraft', 'alice draft')
    localStorage.setItem('campinity:theme', 'dark')
    renderAt(path)
    fireEvent.click(googleButton())
    fireEvent.click(await screen.findByRole('button', { name: /Sign out and continue/ }))
    await waitFor(() => expect(replaced).toEqual([`${path}?notice=google-switch`]))
    expect(kinds()).toEqual(['signOut', 'reload'])
    expect(m.calls[0][1]).toBe('alice')
    expect(localStorage.getItem('campinity:postDraft')).toBeNull()
    expect(localStorage.getItem('campinity:theme')).toBe('dark')
  })

  test('sign-out fails: an error is shown, the account is still signed in, no reload, Google never opened', async () => {
    m.current = { ...ALICE }
    m.signOutFails = true
    renderAt(path)
    fireEvent.click(googleButton())
    fireEvent.click(await screen.findByRole('button', { name: /Sign out and continue/ }))
    await screen.findByRole('alert')
    expect(replaced).toEqual([])
    expect(kinds()).not.toContain('popup')
    expect(m.current?.uid).toBe('alice')
  })

  test('after the reload (nobody signed in): a clear notice, then Google opens directly with the account chooser', async () => {
    renderAt(`${path}?notice=google-switch`)
    expect(screen.getByText(/signed out/i)).toBeTruthy()
    fireEvent.click(googleButton())
    await waitFor(() => expect(kinds()).toContain('popup'))
    const popup = m.calls.find((c) => c[0] === 'popup')
    expect(popup[1]).toBeNull() // nobody was signed in when Google opened
    expect(popup[2]).toBe('select_account')
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })

  test('cancelling Google after the reload: an error message, nobody signed in, no navigation', async () => {
    m.popup = async () => { throw Object.assign(new Error('closed'), { code: 'auth/popup-closed-by-user' }) }
    renderAt(`${path}?notice=google-switch`)
    fireEvent.click(googleButton())
    await screen.findByRole('alert')
    expect(m.current).toBeNull()
    expect(replaced).toEqual([])
    expect(googleButton()).toBeTruthy()
  })
})

describe('nobody signed in: unchanged behaviour', () => {
  test('Google opens straight away, no confirmation, no sign-out', async () => {
    renderAt('/login')
    fireEvent.click(googleButton())
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/home'))
    expect(kinds()).toEqual(['popup'])
    expect(replaced).toEqual([])
  })
})
