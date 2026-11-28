// Dedicated phone layout for Login and Sign up (< 768 px). The approved
// desktop/tablet design must render exactly as before at 768 px and up, and
// both layouts must run the SAME auth logic (only the frame differs).
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

vi.setConfig({ testTimeout: 30000 })

const SRC = vi.hoisted(() => process.env.SRC_DIR)
const m = vi.hoisted(() => ({ native: false, signIns: [], signInError: null }))

vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => m.native } }))
vi.mock(`${SRC}/firebase/firebase.js`, () => ({ auth: { currentUser: null }, db: {}, storage: {}, googleProvider: {}, default: {} }))
vi.mock('firebase/auth', async (orig) => ({
  ...(await orig()),
  getRedirectResult: async () => null,
  setPersistence: async () => {},
  signInWithEmailAndPassword: async (_a, email) => {
    m.signIns.push(email)
    if (m.signInError) throw m.signInError
    return { user: { uid: 'u1', reload: async () => {} } }
  }
}))
vi.mock(`${SRC}/theme/useTheme.js`, () => ({ useTheme: () => ({ mode: 'system', resolvedIsDark: false, setMode: () => {}, theme: { id: 'default' } }) }))
vi.mock(`${SRC}/context/AuthContext.jsx`, () => ({ useAuth: () => ({ user: null, profile: null, loading: false }) }))
vi.mock(`${SRC}/auth/utils/userProfile.js`, () => ({ ensureUserDoc: async () => null, getUserProfile: async () => null, createInitialUserDoc: async () => {} }))
vi.mock(`${SRC}/components/SignupCelebration.jsx`, () => ({ default: () => null }))
vi.mock(`${SRC}/firebase/emailVerificationService.js`, () => ({ EMAIL_VERIFICATION_PROVIDER: 'firebase', RESEND_COOLDOWN_SECONDS: 60, sendVerificationEmail: async () => ({ ok: true }), applyFirebaseVerificationCode: async () => ({ ok: true }), verifyEmailVerificationToken: async () => ({ ok: true }) }))

const { MemoryRouter } = await import('react-router-dom')
const { default: LoginPage } = await import(`${SRC}/auth/pages/LoginPage.jsx`)
const { default: SignupPage } = await import(`${SRC}/auth/pages/SignupPage.jsx`)
const { default: ForgotPasswordPage } = await import(`${SRC}/auth/pages/ForgotPasswordPage.jsx`)
const { AUTH_MOBILE_QUERY } = await import(`${SRC}/auth/components/AuthLayout.jsx`)

const realMatchMedia = window.matchMedia
let onLine = true
Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => onLine })
function viewport(width) {
  window.matchMedia = (q) => {
    const max = /max-width:\s*(\d+)px/.exec(q)
    const min = /min-width:\s*(\d+)px/.exec(q)
    const matches = max ? width <= Number(max[1]) : min ? width >= Number(min[1]) : false
    return { matches, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }
  }
}
const renderAt = (ui, entry = '/') => render(<MemoryRouter initialEntries={[entry]}>{ui}</MemoryRouter>)
const layout = (c) => c.querySelector('[data-au-layout="mobile"]')

beforeEach(() => { m.native = false; m.signIns = []; m.signInError = null; onLine = true })
afterEach(() => {
  cleanup()
  window.localStorage.clear()
  document.documentElement.removeAttribute('data-site-page')
  window.matchMedia = realMatchMedia
})

test('the phone breakpoint is clearly scoped: below 768 px only', () => {
  expect(AUTH_MOBILE_QUERY).toBe('(max-width: 767px)')
})

describe('Login', () => {
  test('phone (412 px): mobile layout with brand, mascot and every control', () => {
    viewport(412)
    const { container } = renderAt(<LoginPage />, '/login')
    const root = layout(container)
    expect(root).toBeTruthy()
    expect(root.dataset.auVariant).toBe('login')
    expect(container.querySelector('.au-main')).toBeNull() // not the desktop frame
    expect(container.querySelector('.au-panel')).toBeNull()
    expect(screen.getByRole('link', { name: 'Campinity home' })).toBeTruthy()
    expect(container.querySelector('.au-m-hero svg')).toBeTruthy() // mascot
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Welcome back to Campinity')
    expect(screen.getByLabelText('Email')).toBeTruthy()
    expect(screen.getByLabelText('Password')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Show password' })).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Forgot password?' }).getAttribute('href')).toBe('/forgot-password')
    expect(screen.getByRole('button', { name: 'Log in' })).toBeTruthy()
    expect(screen.getByRole('button', { name: /Continue with Google/ })).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Create an account' }).getAttribute('href')).toBe('/signup')
    expect(screen.getByRole('link', { name: 'Terms' }).getAttribute('href')).toBe('/legal/terms')
  })

  test('password visibility toggle works on the phone layout', () => {
    viewport(360)
    renderAt(<LoginPage />, '/login')
    const pw = screen.getByLabelText('Password')
    expect(pw.getAttribute('type')).toBe('password')
    fireEvent.click(screen.getByRole('button', { name: 'Show password' }))
    expect(pw.getAttribute('type')).toBe('text')
  })

  test('verification notice shows on the phone layout', () => {
    viewport(412)
    renderAt(<LoginPage />, '/login?notice=email-verified')
    expect(document.body.textContent).toMatch(/Your email is verified/)
  })

  test('backend unreachable while ONLINE: honest message, one request, no offline pill', async () => {
    viewport(412)
    m.signInError = Object.assign(new Error('Firebase: Error (auth/network-request-failed).'), { code: 'auth/network-request-failed' })
    const { container } = renderAt(<LoginPage />, '/login')
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'asha@campus.edu' } })
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'Secret123!' } })
    const form = container.querySelector('form')
    await act(async () => { fireEvent.submit(form); fireEvent.submit(form) })
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/Campinity is temporarily unavailable/))
    expect(screen.getByRole('alert').textContent).not.toMatch(/internet/i)
    expect(m.signIns).toEqual(['asha@campus.edu']) // double submit → one request
    expect(screen.queryByTestId('auth-offline-pill')).toBeNull()
  })

  test('device offline: offline pill + "check your internet"', async () => {
    viewport(412)
    onLine = false
    m.signInError = Object.assign(new Error('network'), { code: 'auth/network-request-failed' })
    const { container } = renderAt(<LoginPage />, '/login')
    expect(screen.getByTestId('auth-offline-pill').textContent).toMatch(/offline/i)
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'asha@campus.edu' } })
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'Secret123!' } })
    await act(async () => { fireEvent.submit(container.querySelector('form')) })
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/Check your internet connection/))
    act(() => { onLine = true; window.dispatchEvent(new Event('online')) })
    expect(screen.queryByTestId('auth-offline-pill')).toBeNull()
  })

  test('desktop (1280 px) and tablet (768 px): the approved frame, unchanged', () => {
    for (const w of [1280, 768]) {
      viewport(w)
      const { container, unmount } = renderAt(<LoginPage />, '/login')
      expect(layout(container)).toBeNull()
      expect(container.querySelector('.au-main .au-card form')).toBeTruthy()
      expect(container.querySelector('.au-panel')).toBeTruthy()
      expect(container.querySelector('.au-m-hero')).toBeNull()
      unmount()
    }
  })
})

describe('Sign up', () => {
  test('phone: mobile layout with all fields, Google, consent and Terms/Privacy links', () => {
    viewport(390)
    const { container } = renderAt(<SignupPage />, '/signup')
    expect(layout(container).dataset.auVariant).toBe('signup')
    for (const label of ['Full name', 'Email', 'Password', 'Confirm password']) expect(screen.getByLabelText(label)).toBeTruthy()
    expect(screen.getByRole('button', { name: /Continue with Google/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Create account' })).toBeTruthy()
    expect(document.body.textContent).toMatch(/By creating an account you agree to Campinity/)
    expect(screen.getByRole('link', { name: 'Terms' }).getAttribute('href')).toBe('/legal/terms')
    expect(screen.getByRole('link', { name: 'Privacy Policy' }).getAttribute('href')).toBe('/legal/privacy')
    expect(screen.getByRole('link', { name: 'Log in' }).getAttribute('href')).toBe('/login')
  })

  test('existing validation still runs on the phone layout', () => {
    viewport(390)
    renderAt(<SignupPage />, '/signup')
    const email = screen.getByLabelText('Email')
    fireEvent.change(email, { target: { value: 'not-an-email' } })
    fireEvent.blur(email)
    expect(email.getAttribute('aria-invalid')).toBe('true')
    expect(screen.getByRole('button', { name: 'Create account' }).disabled).toBe(true)
  })

  test('desktop: the approved frame, unchanged', () => {
    viewport(1440)
    const { container } = renderAt(<SignupPage />, '/signup')
    expect(layout(container)).toBeNull()
    expect(container.querySelector('.au-main .au-card form')).toBeTruthy()
  })
})

test('other auth screens keep their existing layout on phones (opt-in only)', () => {
  viewport(390)
  const { container } = renderAt(<ForgotPasswordPage />, '/forgot-password')
  expect(layout(container)).toBeNull()
  expect(container.querySelector('.au-main')).toBeTruthy()
})

test('Android app: phone layout, follows the app theme, no website theme switch', () => {
  m.native = true
  viewport(412)
  const { container } = renderAt(<LoginPage />, '/login')
  expect(layout(container)).toBeTruthy()
  expect(container.querySelector('[data-au-theme="light"]')).toBeTruthy()
  expect(screen.queryByRole('button', { name: /theme|dark mode|light mode/i })).toBeNull()
})
