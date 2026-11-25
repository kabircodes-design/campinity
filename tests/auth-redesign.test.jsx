// Auth redesign: the real password-reset flow (Firebase built-in
// sendPasswordResetEmail), the reset-return notice on Login, the auth
// screens' theme source (website vs app vs Android), and Google sign-in
// availability. Firebase is mocked — no network, no email.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

vi.setConfig({ testTimeout: 30000 })

const SRC = vi.hoisted(() => process.env.SRC_DIR)
const m = vi.hoisted(() => ({ native: false, resetCalls: [], resetErrors: [], appDark: false }))

vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => m.native } }))
vi.mock(`${SRC}/firebase/firebase.js`, () => ({ auth: { currentUser: null }, db: {}, storage: {}, googleProvider: {}, default: {} }))
vi.mock('firebase/auth', async (orig) => ({
  ...(await orig()),
  sendPasswordResetEmail: async (_auth, email, settings) => {
    m.resetCalls.push({ email, settings })
    const err = m.resetErrors.shift()
    if (err) throw err
  },
  getRedirectResult: async () => null,
  setPersistence: async () => {}
}))
vi.mock(`${SRC}/theme/useTheme.js`, () => ({ useTheme: () => ({ mode: 'system', resolvedIsDark: m.appDark, setMode: () => {}, theme: { id: 'default' } }) }))
vi.mock(`${SRC}/context/AuthContext.jsx`, () => ({ useAuth: () => ({ user: null, profile: null, loading: false }) }))
vi.mock(`${SRC}/auth/utils/userProfile.js`, () => ({ ensureUserDoc: async () => null, getUserProfile: async () => null, createInitialUserDoc: async () => {} }))
vi.mock(`${SRC}/components/SignupCelebration.jsx`, () => ({ default: () => null }))
vi.mock(`${SRC}/firebase/emailVerificationService.js`, () => ({ EMAIL_VERIFICATION_PROVIDER: 'firebase', RESEND_COOLDOWN_SECONDS: 60, sendVerificationEmail: async () => ({ ok: true }), applyFirebaseVerificationCode: async () => ({ ok: true }), verifyEmailVerificationToken: async () => ({ ok: true }) }))

const { MemoryRouter } = await import('react-router-dom')
const { requestPasswordReset, passwordResetContinueUrl } = await import(`${SRC}/firebase/passwordResetService.js`)
const { default: ForgotPasswordPage } = await import(`${SRC}/auth/pages/ForgotPasswordPage.jsx`)
const { default: LoginPage } = await import(`${SRC}/auth/pages/LoginPage.jsx`)
const { default: SignupPage } = await import(`${SRC}/auth/pages/SignupPage.jsx`)
const { default: AuthLayout } = await import(`${SRC}/auth/components/AuthLayout.jsx`)

const fbErr = (code) => Object.assign(new Error(code), { code })
const renderAt = (ui, entry = '/') => render(<MemoryRouter initialEntries={[entry]}>{ui}</MemoryRouter>)
const realMatchMedia = window.matchMedia
function systemPrefers(scheme) {
  window.matchMedia = (q) => ({ matches: q.includes('prefers-color-scheme: dark') ? scheme === 'dark' : false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })
}

beforeEach(() => {
  m.native = false
  m.resetCalls = []
  m.resetErrors = []
  m.appDark = false
})
afterEach(() => {
  cleanup()
  window.localStorage.clear()
  document.documentElement.removeAttribute('data-site-theme')
  document.documentElement.removeAttribute('data-site-page')
  window.matchMedia = realMatchMedia
})

describe('requestPasswordReset (Firebase built-in reset email)', () => {
  test('sends the reset email with a continue link back to /login?reset=1', async () => {
    await expect(requestPasswordReset('asha@example.test')).resolves.toEqual({ ok: true })
    expect(m.resetCalls).toHaveLength(1)
    expect(m.resetCalls[0].email).toBe('asha@example.test')
    expect(m.resetCalls[0].settings).toEqual({ url: `${window.location.origin}/login?reset=1`, handleCodeInApp: false })
  })

  test('unknown address resolves exactly like a known one (no account enumeration)', async () => {
    m.resetErrors.push(fbErr('auth/user-not-found'))
    await expect(requestPasswordReset('nobody@example.test')).resolves.toEqual({ ok: true })
  })

  test('an unauthorized continue URL never blocks the email: retried without it', async () => {
    m.resetErrors.push(fbErr('auth/unauthorized-continue-uri'))
    await expect(requestPasswordReset('asha@example.test')).resolves.toEqual({ ok: true })
    expect(m.resetCalls).toHaveLength(2)
    expect(m.resetCalls[1].settings).toBeUndefined()
  })

  test('real failures are thrown (rate limit, network, invalid email)', async () => {
    for (const code of ['auth/too-many-requests', 'auth/network-request-failed', 'auth/invalid-email']) {
      m.resetErrors.push(fbErr(code))
      await expect(requestPasswordReset('asha@example.test')).rejects.toMatchObject({ code })
    }
  })

  test('inside the Android app the continue link points at the public web app', () => {
    m.native = true
    expect(passwordResetContinueUrl()).toMatch(/^https:\/\/.+\/login\?reset=1$/)
    expect(passwordResetContinueUrl()).not.toContain('localhost')
  })
})

describe('Forgot password page', () => {
  const fill = (value) => fireEvent.change(screen.getByLabelText('Email'), { target: { value } })
  const submit = () => screen.getByRole('button', { name: /Send reset link/i })

  test('validates the email before anything is sent', async () => {
    renderAt(<ForgotPasswordPage />, '/forgot-password')
    expect(submit().disabled).toBe(true)
    fill('not-an-email')
    fireEvent.blur(screen.getByLabelText('Email'))
    expect(screen.getByText('Enter a valid email address')).toBeTruthy()
    expect(submit().disabled).toBe(true)
    expect(m.resetCalls).toHaveLength(0)
  })

  test('sends the real reset email and shows a neutral confirmation with a resend cooldown', async () => {
    renderAt(<ForgotPasswordPage />, '/forgot-password')
    fill('  Asha@Example.test ')
    await act(async () => { fireEvent.click(submit()) })
    expect(await screen.findByRole('heading', { name: 'Check your email' })).toBeTruthy()
    expect(m.resetCalls).toHaveLength(1)
    expect(m.resetCalls[0].email).toMatch(/asha@example\.test/i)
    expect(screen.getByText(/If an account exists for/)).toBeTruthy()
    expect(screen.getByRole('button', { name: /Resend link in \d+s/ }).disabled).toBe(true)
  })

  test('shows a useful error and stays on the form when Firebase refuses', async () => {
    m.resetErrors.push(fbErr('auth/too-many-requests'))
    renderAt(<ForgotPasswordPage />, '/forgot-password')
    fill('asha@example.test')
    await act(async () => { fireEvent.click(submit()) })
    expect(await screen.findByText(/Too many attempts/)).toBeTruthy()
    expect(screen.queryByRole('heading', { name: 'Check your email' })).toBeNull()
  })

  test('"Use a different email" goes back to the form with the address kept', async () => {
    renderAt(<ForgotPasswordPage />, '/forgot-password')
    fill('asha@example.test')
    await act(async () => { fireEvent.click(submit()) })
    await screen.findByRole('heading', { name: 'Check your email' })
    fireEvent.click(screen.getByRole('button', { name: 'Use a different email' }))
    expect(screen.getByLabelText('Email').value).toBe('asha@example.test')
  })
})

describe('Login page', () => {
  test('back from the reset page (/login?reset=1): tells them to use the new password', async () => {
    renderAt(<LoginPage />, '/login?reset=1')
    expect(screen.getByText('Password changed? Log in with your new password.')).toBeTruthy()
  })

  test('keeps Remember me, the password show/hide control and Forgot password', async () => {
    renderAt(<LoginPage />, '/login')
    expect(screen.getByLabelText('Remember me').checked).toBe(true)
    const pw = screen.getByLabelText('Password')
    expect(pw.type).toBe('password')
    fireEvent.click(screen.getByRole('button', { name: 'Show password' }))
    expect(pw.type).toBe('text')
    expect(screen.getByRole('button', { name: 'Hide password' }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('link', { name: 'Forgot password?' }).getAttribute('href')).toBe('/forgot-password')
  })
})

describe('Google sign-in availability', () => {
  test('offered on the web (login and sign-up)', async () => {
    renderAt(<LoginPage />, '/login')
    expect(screen.getByRole('button', { name: 'Continue with Google' })).toBeTruthy()
    cleanup()
    renderAt(<SignupPage />, '/signup')
    expect(screen.getByRole('button', { name: 'Continue with Google' })).toBeTruthy()
  })

  test('never offered inside the Android app (no embedded-WebView Google sign-in)', async () => {
    const prev = window.Capacitor
    window.Capacitor = { isNativePlatform: () => true }
    m.native = true
    try {
      renderAt(<LoginPage />, '/login')
      expect(screen.queryByRole('button', { name: 'Continue with Google' })).toBeNull()
      expect(screen.getByText(/Tap “Forgot password” below to set a password/)).toBeTruthy()
      cleanup()
      renderAt(<SignupPage />, '/signup')
      expect(screen.queryByRole('button', { name: 'Continue with Google' })).toBeNull()
    } finally {
      window.Capacitor = prev
    }
  })
})

describe('Auth screens theme', () => {
  const themeOf = () => document.querySelector('.au').getAttribute('data-au-theme')
  const toggle = () => screen.queryByRole('button', { name: /switch to (light|dark) theme/i })

  test("public pages on the web follow the website theme and offer its switch — which never writes the app's setting", async () => {
    systemPrefers('dark')
    window.localStorage.setItem('campinity:appearanceMode', 'light')
    renderAt(<AuthLayout title="T">x</AuthLayout>)
    expect(themeOf()).toBe('dark')
    await act(async () => { fireEvent.click(toggle()) })
    expect(themeOf()).toBe('light')
    expect(window.localStorage.getItem('campinity:siteTheme')).toBe('light')
    expect(window.localStorage.getItem('campinity:appearanceMode')).toBe('light')
    expect(document.documentElement.classList.contains('dark')).toBe(false)
  })

  test('a saved website theme is used on the public auth pages', async () => {
    systemPrefers('light')
    window.localStorage.setItem('campinity:siteTheme', 'dark')
    renderAt(<AuthLayout title="T">x</AuthLayout>)
    expect(themeOf()).toBe('dark')
  })

  test("signed-in steps (themeSource=\"app\") follow the app's own setting, with no website switch", async () => {
    systemPrefers('light')
    window.localStorage.setItem('campinity:siteTheme', 'light')
    m.appDark = true
    renderAt(<AuthLayout themeSource="app" title="T">x</AuthLayout>)
    expect(themeOf()).toBe('dark')
    expect(toggle()).toBeNull()
  })

  test("in the Android app every auth screen follows the app's setting (no website switch)", async () => {
    m.native = true
    m.appDark = false
    window.localStorage.setItem('campinity:siteTheme', 'dark')
    renderAt(<AuthLayout title="T">x</AuthLayout>)
    expect(themeOf()).toBe('light')
    expect(toggle()).toBeNull()
  })

  test('sets a page title and restores the previous one', async () => {
    document.title = 'Before'
    const { unmount } = renderAt(<AuthLayout title="Welcome" documentTitle="Log in">x</AuthLayout>)
    await waitFor(() => expect(document.title).toBe('Log in — Campinity'))
    unmount()
    expect(document.title).toBe('Before')
  })
})
