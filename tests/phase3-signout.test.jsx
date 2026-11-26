// Phase 3 — account isolation: ONE sign-out function for every path, which
// releases the device's push registration, clears every account-scoped local
// key and in-memory cache, signs out and HARD-RELOADS; signing in while another
// account is still signed in signs that one out first and reloads afterwards;
// Google always shows the account chooser. Firebase is mocked; the app's real
// modules (accountService, accountLocalData, LoginPage, SignupPage) run.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import fs from 'node:fs'
import path from 'node:path'

vi.setConfig({ testTimeout: 30000 })

const SRC = vi.hoisted(() => process.env.SRC_DIR)
const m = vi.hoisted(() => ({ native: true, calls: [], current: null, disableFails: false, profile: null }))

vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => m.native } }))
vi.mock(`${SRC}/firebase/firebase.js`, () => ({
  auth: { get currentUser() { return m.current } },
  db: {}, storage: {}, googleProvider: {}, default: {}
}))
vi.mock('firebase/auth', async (orig) => ({
  ...(await orig()),
  signOut: async () => { m.calls.push(['signOut', m.current?.uid || null]); m.current = null },
  setPersistence: async () => {},
  getRedirectResult: async () => null,
  updateProfile: async () => {},
  signInWithEmailAndPassword: async (_a, email) => {
    m.calls.push(['signIn', email])
    m.current = { uid: email.split('@')[0], email, emailVerified: true, reload: async () => {} }
    return { user: m.current }
  },
  createUserWithEmailAndPassword: async (_a, email) => {
    m.calls.push(['createUser', email])
    m.current = { uid: email.split('@')[0], email, emailVerified: false, reload: async () => {} }
    return { user: m.current }
  }
}))
vi.mock(`${SRC}/firebase/deviceService.js`, () => ({
  getOrCreateDeviceId: () => 'dev-1',
  disableDevice: async (uid, deviceId) => { m.calls.push(['disableDevice', uid, deviceId]); if (m.disableFails) throw new Error('offline') }
}))
vi.mock(`${SRC}/media/privateMedia.jsx`, () => ({ clearPrivateMediaCache: () => m.calls.push(['clearMediaCache']) }))
vi.mock(`${SRC}/theme/useTheme.js`, () => ({ useTheme: () => ({ mode: 'system', resolvedIsDark: false, setMode: () => {}, theme: { id: 'default' } }) }))
vi.mock(`${SRC}/context/AuthContext.jsx`, () => ({ useAuth: () => ({ user: null, profile: null, loading: false }) }))
vi.mock(`${SRC}/auth/utils/userProfile.js`, () => ({ ensureUserDoc: async () => m.profile, getUserProfile: async () => m.profile, createInitialUserDoc: async () => {} }))
vi.mock(`${SRC}/components/SignupCelebration.jsx`, () => ({ default: () => null }))
vi.mock(`${SRC}/firebase/emailVerificationService.js`, () => ({ EMAIL_VERIFICATION_PROVIDER: 'firebase', RESEND_COOLDOWN_SECONDS: 60, sendVerificationEmail: async () => ({ ok: true }), applyFirebaseVerificationCode: async () => ({ ok: true }), verifyEmailVerificationToken: async () => ({ ok: true }) }))

const { MemoryRouter, Routes, Route, useLocation } = await import('react-router-dom')
const { logOut } = await import(`${SRC}/firebase/accountService.js`)
const { default: LoginPage } = await import(`${SRC}/auth/pages/LoginPage.jsx`)
const { default: SignupPage } = await import(`${SRC}/auth/pages/SignupPage.jsx`)

// window.location.replace is the hard reload; jsdom doesn't implement navigation.
const realLocation = window.location
let replaced = []
beforeEach(() => {
  m.native = true; m.calls = []; m.current = null; m.disableFails = false; m.profile = { profileCompleted: true }
  replaced = []
  delete window.location
  window.location = { ...realLocation, pathname: '/settings', replace: (url) => { replaced.push(url); m.calls.push(['reload', url]) }, reload: () => { replaced.push('reload'); m.calls.push(['reload', 'same']) } }
  localStorage.clear(); sessionStorage.clear()
})
afterEach(() => { cleanup(); window.location = realLocation })

const DEVICE_KEYS = { 'campinity:appearanceMode': 'dark', 'campinity:theme': 'dark', 'campinity:themePack': 'ocean', 'campinity:siteTheme': 'light', 'campinity:deviceId': 'dev-1' }
const ACCOUNT_KEYS = {
  'campinity:postDraft': '{"text":"A draft"}', 'campinity:recentSearches': '["a"]', 'campinity:recentEmojis': '["🔥"]',
  'campinity:notificationPromptDismissed': '1', 'campinity:profileGridLayout': 'grid', 'campinity:mascotGreeted': 'true',
  'campinity_verification_modal_seen': 'true', 'campinity:pendingEmailChange:alice': '{}', 'campinity:lastAccountUid': 'alice',
  'campinity:someFutureAccountKey': 'x'
}
const seedStorage = () => {
  for (const [k, v] of Object.entries({ ...DEVICE_KEYS, ...ACCOUNT_KEYS })) localStorage.setItem(k, v)
  sessionStorage.setItem('campinity:justOnboarded', '1'); sessionStorage.setItem('campinity:verifyResendAt:alice', '1')
  localStorage.setItem('unrelated-key', 'kept')
}
const accountKeysLeft = () => [...Object.keys(localStorage), ...Object.keys(sessionStorage)].filter((k) => /^campinity[:_]/.test(k) && !(k in DEVICE_KEYS))

describe('logOut — the one sign-out path', () => {
  test('releases the push registration, clears ALL account-scoped data, clears media URLs, signs out, then hard-reloads to /login', async () => {
    m.current = { uid: 'alice' }
    seedStorage()
    await logOut()
    expect(accountKeysLeft()).toEqual([])
    for (const [k, v] of Object.entries(DEVICE_KEYS)) expect(localStorage.getItem(k)).toBe(v)
    expect(localStorage.getItem('unrelated-key')).toBe('kept')
    const order = m.calls.map((c) => c[0])
    expect(order).toEqual(['disableDevice', 'clearMediaCache', 'signOut', 'reload'])
    expect(m.calls[0]).toEqual(['disableDevice', 'alice', 'dev-1'])
    expect(replaced).toEqual(['/login'])
  })
  test('custom destination and notice (no router state, which a reload would lose)', async () => {
    m.current = { uid: 'alice' }
    await logOut({ to: '/signup' })
    await logOut({ to: '/login', notice: 'email-verified' })
    expect(replaced).toEqual(['/signup', '/login?notice=email-verified'])
  })
  test('a failing device release never blocks signing out', async () => {
    m.current = { uid: 'alice' }
    m.disableFails = true
    await logOut()
    expect(m.calls.map((c) => c[0])).toContain('signOut')
    expect(replaced).toEqual(['/login'])
  })
  test('on the web (no native push) it skips the device step but still clears, signs out and reloads', async () => {
    m.native = false
    m.current = { uid: 'alice' }
    seedStorage()
    await logOut()
    expect(m.calls.map((c) => c[0])).toEqual(['clearMediaCache', 'signOut', 'reload'])
    expect(accountKeysLeft()).toEqual([])
  })
})

describe('every sign-out path goes through logOut', () => {
  const files = []
  const walk = (dir) => { for (const f of fs.readdirSync(dir)) { const p = path.join(dir, f); if (fs.statSync(p).isDirectory()) walk(p); else if (/\.(js|jsx)$/.test(f)) files.push(p) } }
  walk(SRC)
  test('no file except accountService.js calls Firebase signOut directly', () => {
    const offenders = files.filter((f) => !f.replace(/\\/g, '/').endsWith('firebase/accountService.js'))
      // Code only — comments may mention signOut(auth).
      .filter((f) => /signOut\s*\(\s*auth/.test(fs.readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')))
      .map((f) => path.relative(SRC, f).replace(/\\/g, '/'))
    expect(offenders).toEqual([])
  })
  test.each([
    ['pages/SecuritySettingsPage.jsx'],
    ['pages/SettingsPage.jsx'],
    ['auth/pages/VerifyEmailPage.jsx'],
    ['pages/ChangeEmailPage.jsx']
  ])('%s signs out with logOut()', (rel) => {
    expect(fs.readFileSync(path.join(SRC, rel), 'utf8')).toMatch(/logOut\(/)
  })
  test('account deletion ends the session through the same cleanup', () => {
    const src = fs.readFileSync(path.join(SRC, 'firebase/accountService.js'), 'utf8')
    const del = src.slice(src.indexOf('export async function deleteAccount'))
    expect(del).toMatch(/endSession\(|logOut\(/)
  })
})

function Where() { const l = useLocation(); return <p data-testid="where">{l.pathname}</p> }
const renderLogin = () => render(<MemoryRouter initialEntries={['/login']}><Routes><Route path="/login" element={<LoginPage />} /><Route path="*" element={<Where />} /></Routes></MemoryRouter>)
const fill = (id, v) => fireEvent.change(document.getElementById(id), { target: { value: v } })

describe('signing in while another account is still signed in', () => {
  test('login: the previous account is signed out (with cleanup) BEFORE the new sign-in, then the app hard-reloads', async () => {
    m.current = { uid: 'probe', email: 'probe@x.test', emailVerified: false }
    seedStorage()
    renderLogin()
    fill('login-email', 'bob@x.test'); fill('login-password', 'secret-pass-1')
    fireEvent.click(screen.getByRole('button', { name: 'Log in' }))
    await waitFor(() => expect(replaced).toContain('/home'))
    const order = m.calls.map((c) => c[0])
    expect(order.indexOf('signOut')).toBeGreaterThan(-1)
    expect(order.indexOf('signOut')).toBeLessThan(order.indexOf('signIn'))
    expect(m.calls.find((c) => c[0] === 'signOut')[1]).toBe('probe')
    expect(accountKeysLeft()).toEqual([])
  })
  test('login with nobody signed in: normal in-app navigation, no extra sign-out or reload', async () => {
    renderLogin()
    fill('login-email', 'bob@x.test'); fill('login-password', 'secret-pass-1')
    fireEvent.click(screen.getByRole('button', { name: 'Log in' }))
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/home'))
    expect(m.calls.map((c) => c[0])).toEqual(['signIn'])
    expect(replaced).toEqual([])
  })
  test('signup: the previous account is signed out first, then the new account continues to /verify-email after a reload', async () => {
    m.current = { uid: 'probe', email: 'probe@x.test', emailVerified: false }
    render(<MemoryRouter initialEntries={['/signup']}><Routes><Route path="/signup" element={<SignupPage />} /><Route path="*" element={<Where />} /></Routes></MemoryRouter>)
    fill('signup-name', 'Bob Dsouza'); fill('signup-email', 'bob@x.test'); fill('signup-password', 'Str0ng!Passw0rd'); fill('signup-confirm-password', 'Str0ng!Passw0rd')
    const terms = document.querySelector('input[type="checkbox"]'); if (terms && !terms.checked) fireEvent.click(terms)
    await waitFor(() => expect(screen.getByRole('button', { name: 'Create account' }).disabled).toBe(false))
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }))
    await waitFor(() => expect(replaced.some((u) => u.startsWith('/verify-email'))).toBe(true))
    const order = m.calls.map((c) => c[0])
    expect(order.indexOf('signOut')).toBeLessThan(order.indexOf('createUser'))
  })
})

describe('Google sign-in', () => {
  test('always shows the account chooser (prompt=select_account)', () => {
    const src = fs.readFileSync(path.join(SRC, 'firebase/firebase.js'), 'utf8')
    expect(src).toMatch(/googleProvider\.setCustomParameters\(\{\s*prompt:\s*['"]select_account['"]\s*\}\)/)
  })
})
