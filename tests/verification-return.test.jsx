// Verification return: the waiting tab continues by itself (cross-tab
// signal, bounded re-checks) without ever trusting anything but Firebase's
// emailVerified; and /auth/action (Campinity's own page for Firebase email
// links: verify email, reset password, recover/change email) incl. expired
// and invalid links. Firebase is mocked — no network, no email.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

vi.setConfig({ testTimeout: 30000 })

const SRC = vi.hoisted(() => process.env.SRC_DIR)
const m = vi.hoisted(() => ({ auth: { currentUser: null }, calls: [], resetEmail: 'asha@example.test', errors: {}, profile: { profileCompleted: false, verificationStatus: 'not_started' } }))

vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => false } }))
vi.mock(`${SRC}/firebase/firebase.js`, () => ({ auth: m.auth, db: {}, storage: {}, googleProvider: {}, default: {} }))
vi.mock(`${SRC}/firebase/emailVerificationService.js`, () => ({
  EMAIL_VERIFICATION_PROVIDER: 'firebase',
  RESEND_COOLDOWN_SECONDS: 60,
  sendVerificationEmail: async () => ({ ok: true }),
  applyFirebaseVerificationCode: async (code) => {
    m.calls.push(['applyVerify', code])
    if (m.errors.apply) throw m.errors.apply
    if (m.auth.currentUser) m.auth.currentUser.__verified = true
    return { ok: true }
  },
  verifyEmailVerificationToken: async () => ({ ok: true })
}))
vi.mock(`${SRC}/firebase/passwordResetService.js`, () => ({ requestPasswordReset: async (email) => { m.calls.push(['requestReset', email]); return { ok: true } }, RESET_RESEND_COOLDOWN_SECONDS: 60 }))
vi.mock(`${SRC}/auth/utils/userProfile.js`, () => ({ ensureUserDoc: async () => m.profile, getUserProfile: async () => m.profile, createInitialUserDoc: async () => {} }))
vi.mock(`${SRC}/theme/useTheme.js`, () => ({ useTheme: () => ({ mode: 'light', resolvedIsDark: false, setMode: () => {}, theme: { id: 'default' } }) }))
vi.mock('firebase/auth', async (orig) => ({
  ...(await orig()),
  signOut: async () => { m.auth.currentUser = null },
  verifyPasswordResetCode: async (_a, code) => {
    m.calls.push(['verifyReset', code])
    if (m.errors.verifyReset) throw m.errors.verifyReset
    return m.resetEmail
  },
  confirmPasswordReset: async (_a, code, pw) => {
    m.calls.push(['confirmReset', code, pw])
    if (m.errors.confirmReset) throw m.errors.confirmReset
  },
  checkActionCode: async (_a, code) => {
    m.calls.push(['check', code])
    if (m.errors.check) throw m.errors.check
    return { data: { email: 'old@example.test' } }
  },
  applyActionCode: async (_a, code) => {
    m.calls.push(['apply', code])
    if (m.errors.applyAction) throw m.errors.applyAction
  }
}))

const { MemoryRouter, Route, Routes, useLocation } = await import('react-router-dom')
const { default: VerifyEmailPage } = await import(`${SRC}/auth/pages/VerifyEmailPage.jsx`)
const { default: AuthActionPage } = await import(`${SRC}/auth/pages/AuthActionPage.jsx`)
const { announceEmailVerified, onEmailVerifiedElsewhere } = await import(`${SRC}/auth/verificationSignal.js`)

const fbErr = (code) => Object.assign(new Error(code), { code })
function Where() {
  const loc = useLocation()
  return <p data-testid="where">{loc.pathname + loc.search}</p>
}
function renderAt(entry, element, path) {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <Routes>
        <Route path={path} element={element} />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>
  )
}
/** A signed-in user whose reload() reports what Firebase "says". */
function user({ verifiedAfter = Infinity } = {}) {
  const u = { uid: 'u1', email: 'asha@example.test', emailVerified: false, __verified: false, reloads: 0 }
  u.reload = vi.fn(async () => {
    u.reloads += 1
    if (u.__verified || u.reloads >= verifiedAfter) u.emailVerified = true
  })
  u.getIdToken = vi.fn(async () => 'token')
  return u
}

beforeEach(() => {
  m.calls = []
  m.errors = {}
  m.auth.currentUser = null
  window.sessionStorage.clear()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

// The device's real network state (navigator.onLine): "offline" copy only when it's false.
const withDeviceOffline = async (fn) => {
  Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => false })
  try { await fn() } finally { delete window.navigator.onLine }
}

describe('waiting tab continues by itself', () => {
  test('another tab finishing verification → this tab re-checks and continues into onboarding', async () => {
    const u = user()
    m.auth.currentUser = u
    renderAt('/verify-email', <VerifyEmailPage />, '/verify-email')
    await screen.findByRole('heading', { name: 'Verify your email' })
    await waitFor(() => expect(u.reload).toHaveBeenCalled()) // the silent check on open
    u.__verified = true // Firebase now says verified (e.g. link opened in another tab)
    act(() => announceEmailVerified())
    expect(await screen.findByTestId('where')).toBeTruthy()
    expect(screen.getByTestId('where').textContent).toBe('/campus-verification')
  })

  test('a signal alone never grants access: if Firebase still says unverified, the user stays', async () => {
    const u = user()
    m.auth.currentUser = u
    renderAt('/verify-email', <VerifyEmailPage />, '/verify-email')
    await screen.findByRole('heading', { name: 'Verify your email' })
    const before = u.reload.mock.calls.length
    act(() => announceEmailVerified())
    await waitFor(() => expect(u.reload.mock.calls.length).toBeGreaterThan(before))
    expect(screen.queryByTestId('where')).toBeNull()
    expect(screen.getByRole('heading', { name: 'Verify your email' })).toBeTruthy()
  })

  test('verified on another device: picked up by the bounded re-check, without pressing anything', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const u = user({ verifiedAfter: 3 }) // 1 = on open, 2 = first poll, 3 = second poll
    m.auth.currentUser = u
    renderAt('/verify-email', <VerifyEmailPage />, '/verify-email')
    await screen.findByRole('heading', { name: 'Verify your email' })
    await act(async () => { await vi.advanceTimersByTimeAsync(6000) })
    expect(screen.queryByTestId('where')).toBeNull()
    await act(async () => { await vi.advanceTimersByTimeAsync(6000) })
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/campus-verification'))
  })

  test('the re-check is bounded: it stops after 10 minutes and points to the manual button', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const u = user()
    m.auth.currentUser = u
    renderAt('/verify-email', <VerifyEmailPage />, '/verify-email')
    await screen.findByRole('heading', { name: 'Verify your email' })
    await act(async () => { await vi.advanceTimersByTimeAsync(11 * 60 * 1000) })
    const total = u.reload.mock.calls.length
    expect(total).toBeLessThanOrEqual(1 + 20 + 24 + 2) // open + 2 min @6s + 8 min @20s (+ focus slack)
    await act(async () => { await vi.advanceTimersByTimeAsync(10 * 60 * 1000) })
    expect(u.reload.mock.calls.length).toBe(total) // no more requests
    expect(screen.getByText(/Verified already\? Tap “I’ve verified my email”/)).toBeTruthy()
    expect(screen.getByRole('button', { name: "I've verified my email" })).toBeTruthy()
  })

  test('a hidden tab makes no requests; it checks again when it becomes visible', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const u = user()
    m.auth.currentUser = u
    const vis = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    renderAt('/verify-email', <VerifyEmailPage />, '/verify-email')
    await screen.findByRole('heading', { name: 'Verify your email' })
    const atStart = u.reload.mock.calls.length
    await act(async () => { await vi.advanceTimersByTimeAsync(60 * 1000) })
    expect(u.reload.mock.calls.length).toBe(atStart)
    vis.mockReturnValue('visible')
    u.__verified = true
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/campus-verification'))
    vis.mockRestore()
  })
})

describe('success page', () => {
  test('?verified=1 success tells other tabs, and says the original tab will continue', async () => {
    const u = user()
    u.__verified = true
    m.auth.currentUser = u
    const heard = vi.fn()
    const off = onEmailVerifiedElsewhere(heard)
    renderAt('/verify-email?verified=1', <VerifyEmailPage />, '/verify-email')
    expect(await screen.findByText('Email verified')).toBeTruthy()
    expect(screen.getByText(/continues there automatically/)).toBeTruthy()
    await waitFor(() => expect(heard).toHaveBeenCalled())
    off()
  })
})

describe('/auth/action — Campinity page for Firebase email links', () => {
  test('verifyEmail: applies the code with Firebase, then offers to continue', async () => {
    m.auth.currentUser = user()
    renderAt('/auth/action?mode=verifyEmail&oobCode=CODE1', <AuthActionPage />, '/auth/action')
    expect(await screen.findByText('Email verified')).toBeTruthy()
    expect(m.calls).toContainEqual(['applyVerify', 'CODE1'])
    expect(screen.getByRole('button', { name: 'Continue to Campinity' })).toBeTruthy()
  })

  test('verifyEmail on another device (signed out): success + log in', async () => {
    renderAt('/auth/action?mode=verifyEmail&oobCode=CODE2', <AuthActionPage />, '/auth/action')
    expect(await screen.findByText('Email verified')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Log in to continue' })).toBeTruthy()
  })

  test('verifyEmail: expired and invalid links get clear states', async () => {
    m.errors.apply = fbErr('auth/expired-action-code')
    renderAt('/auth/action?mode=verifyEmail&oobCode=OLD', <AuthActionPage />, '/auth/action')
    expect(await screen.findByText('This link has expired')).toBeTruthy()
    cleanup()
    m.errors.apply = fbErr('auth/invalid-action-code')
    renderAt('/auth/action?mode=verifyEmail&oobCode=BAD', <AuthActionPage />, '/auth/action')
    expect(await screen.findByText("This link isn't valid")).toBeTruthy()
  })

  test('resetPassword: checks the code, enforces the sign-up rules, saves via Firebase, then log in', async () => {
    renderAt('/auth/action?mode=resetPassword&oobCode=R1', <AuthActionPage />, '/auth/action')
    expect(await screen.findByRole('heading', { name: 'Choose a new password' })).toBeTruthy()
    expect(screen.getByText('asha@example.test')).toBeTruthy()
    const save = () => screen.getByRole('button', { name: /Save new password/ })
    fireEvent.change(screen.getByLabelText('New password'), { target: { value: 'weak' } })
    fireEvent.change(screen.getByLabelText('Confirm new password'), { target: { value: 'weak' } })
    expect(save().disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('New password'), { target: { value: 'Campus!Pass2026' } })
    fireEvent.change(screen.getByLabelText('Confirm new password'), { target: { value: 'Campus!Pass2027' } })
    expect(save().disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('Confirm new password'), { target: { value: 'Campus!Pass2026' } })
    await act(async () => { fireEvent.click(save()) })
    expect(await screen.findByRole('heading', { name: 'Password updated' })).toBeTruthy()
    expect(m.calls).toContainEqual(['confirmReset', 'R1', 'Campus!Pass2026'])
    fireEvent.click(screen.getByRole('button', { name: 'Log in' }))
    expect(screen.getByTestId('where').textContent).toBe('/login?reset=1')
  })

  test('resetPassword: expired link → offer a new reset link (nothing saved)', async () => {
    m.errors.verifyReset = fbErr('auth/expired-action-code')
    renderAt('/auth/action?mode=resetPassword&oobCode=R2', <AuthActionPage />, '/auth/action')
    expect(await screen.findByText('This link has expired')).toBeTruthy()
    expect(m.calls.some((c) => c[0] === 'confirmReset')).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: 'Send a new reset link' }))
    expect(screen.getByTestId('where').textContent).toBe('/forgot-password')
  })

  test('resetPassword: unreachable while online → "temporarily unavailable"; device offline → offline copy; try again', async () => {
    m.errors.verifyReset = fbErr('auth/network-request-failed')
    const first = renderAt('/auth/action?mode=resetPassword&oobCode=R3', <AuthActionPage />, '/auth/action')
    expect(await screen.findByText('Campinity is temporarily unavailable')).toBeTruthy()
    first.unmount()
    await withDeviceOffline(async () => {
      renderAt('/auth/action?mode=resetPassword&oobCode=R3', <AuthActionPage />, '/auth/action')
      expect(await screen.findByText("You're offline")).toBeTruthy()
    })
    m.errors.verifyReset = null
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('heading', { name: 'Choose a new password' })).toBeTruthy()
  })

  test('recoverEmail: restores the email via Firebase and offers a password reset', async () => {
    renderAt('/auth/action?mode=recoverEmail&oobCode=E1', <AuthActionPage />, '/auth/action')
    expect(await screen.findByRole('heading', { name: 'Email restored' })).toBeTruthy()
    expect(m.calls).toContainEqual(['check', 'E1'])
    expect(m.calls).toContainEqual(['apply', 'E1'])
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Reset my password/ })) })
    expect(m.calls).toContainEqual(['requestReset', 'old@example.test'])
  })

  test('verifyAndChangeEmail: confirms the new email', async () => {
    renderAt('/auth/action?mode=verifyAndChangeEmail&oobCode=E2', <AuthActionPage />, '/auth/action')
    expect(await screen.findByRole('heading', { name: 'Email updated' })).toBeTruthy()
  })

  test('missing code or unknown mode → not valid', async () => {
    renderAt('/auth/action?mode=resetPassword', <AuthActionPage />, '/auth/action')
    expect(await screen.findByText("This link isn't valid")).toBeTruthy()
    cleanup()
    renderAt('/auth/action?mode=somethingElse&oobCode=X', <AuthActionPage />, '/auth/action')
    expect(await screen.findByText("This link isn't valid")).toBeTruthy()
    expect(m.calls).toHaveLength(0)
  })
})
