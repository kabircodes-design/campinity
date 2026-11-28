import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { browserLocalPersistence, browserSessionPersistence, setPersistence, signInWithEmailAndPassword } from 'firebase/auth'
import AuthLayout from '../components/AuthLayout.jsx'
import Button from '../components/Button.jsx'
import Input from '../components/Input.jsx'
import PasswordInput from '../components/PasswordInput.jsx'
import Divider from '../components/Divider.jsx'
import GoogleGlyph from '../components/GoogleGlyph.jsx'
import { CheckCircle2, Info, KeyRound } from 'lucide-react'
import { useAuthForm } from '../hooks/useAuthForm.js'
import { validateLoginForm } from '../validation/authValidation.js'
import { sanitizeEmail, sanitizePassword } from '../utils/sanitize.js'
import { auth, googleProvider } from '../../firebase/firebase.js'
import { endSession } from '../../firebase/accountService.js'
import { hardNavigate } from '../utils/hardNavigate.js'
import { getUserProfile } from '../utils/userProfile.js'
import { resolveOnboardingRoute } from '../components/ProtectedRoute.jsx'
import { getAuthErrorMessage, logAuthErrorForDebug } from '../utils/authErrorMessages.js'
import { completeGoogleRedirect, googleSignInAvailable, routeAfterGoogleSignIn, signInWithGoogle } from '../utils/googleAuth.js'
import GoogleSwitchConfirm, { GOOGLE_SWITCH_NOTICE, GOOGLE_SWITCH_NOTICE_TEXT, useGoogleAccountSwitch } from '../components/GoogleSwitchConfirm.jsx'

export default function LoginPage() {
  const navigate = useNavigate()
  const location = useLocation()
  // Arriving from an email-verification link opened without a session, or
  // back from Firebase's password-reset page ("Continue" -> /login?reset=1).
  const noticeParam = new URLSearchParams(location.search).get('notice')
  const verifyNotice = location.state?.emailJustVerified || noticeParam === 'email-verified'
    ? 'Your email is verified. Log in to start using Campinity.'
    : location.state?.needsVerification
      ? 'Log in and we’ll help you get a fresh verification link.'
      : new URLSearchParams(location.search).get('reset') === '1'
        ? 'Password changed? Log in with your new password.'
        : ''
  const googleSwitchNotice = noticeParam === GOOGLE_SWITCH_NOTICE ? GOOGLE_SWITCH_NOTICE_TEXT : ''
  const emailRef = useRef(null)
  const [rememberMe, setRememberMe] = useState(true)
  const [googleLoading, setGoogleLoading] = useState(false)
  const [googleError, setGoogleError] = useState('')
  const googleSwitch = useGoogleAccountSwitch('/login')

  const { values, fieldError, handleChange, handleBlur, handleSubmit, isValid, isSubmitting, submitError, submitSuccess } =
    useAuthForm({
      initialValues: { email: '', password: '' },
      sanitizers: { email: sanitizeEmail, password: sanitizePassword },
      validate: validateLoginForm
    })

  useEffect(() => {
    emailRef.current?.focus()
  }, [])

  // Picks up the result of a signInWithRedirect() from the previous page
  // load — the fallback path handleGoogle below uses when a popup can't
  // be shown (blocked, or an environment that doesn't support it).
  useEffect(() => {
    let cancelled = false
    completeGoogleRedirect(auth)
      .then((user) => {
        if (user && !cancelled) return routeAfterGoogleSignIn(user, navigate)
      })
      .catch((err) => {
        if (cancelled) return
        logAuthErrorForDebug('LoginPage.completeGoogleRedirect', err)
        setGoogleError(getAuthErrorMessage(err))
      })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const onSubmit = handleSubmit(async ({ email, password }) => {
    // "Remember me" was previously decorative — this is what actually
    // makes it do something: local persistence survives closing the
    // browser entirely, session persistence clears when the tab/browser
    // closes. Must be set before signIn for it to apply to this session.
    // Account isolation (Phase 3): if a DIFFERENT account is still signed in
    // here (unverified or mid-onboarding — this page is shown to them), end
    // its session properly first (push release, data cleanup, sign-out), and
    // land the new account with a full page load instead of an in-app hop.
    const previous = auth.currentUser
    const switching = Boolean(previous) && (previous.email || '').toLowerCase() !== String(email).toLowerCase()
    if (switching) await endSession()
    const go = (to) => (switching ? hardNavigate(to) : navigate(to))

    await setPersistence(auth, rememberMe ? browserLocalPersistence : browserSessionPersistence)

    const { user } = await signInWithEmailAndPassword(auth, email, password)

    // Spec step 1 of the login flow: always reload before trusting
    // emailVerified, in case verification happened in another tab/session.
    await user.reload()

    if (!auth.currentUser.emailVerified) {
      go('/verify-email')
      return
    }

    const profile = await getUserProfile(user.uid)
    go(resolveOnboardingRoute(profile))
  })

  const handleGoogle = async () => {
    if (googleLoading) return
    // Phase 3.5: never open Google on top of a signed-in account; ask to sign out first.
    if (googleSwitch.requiresSignOut()) {
      setGoogleError('')
      return
    }
    setGoogleLoading(true)
    setGoogleError('')
    try {
      const { user, redirecting } = await signInWithGoogle(auth, googleProvider)
      if (redirecting) return // page is navigating away to complete sign-in
      await routeAfterGoogleSignIn(user, navigate)
    } catch (err) {
      logAuthErrorForDebug('LoginPage.handleGoogle', err)
      setGoogleError(getAuthErrorMessage(err))
    } finally {
      setGoogleLoading(false)
    }
  }

  return (
    <AuthLayout
      mobileVariant="login"
      eyebrow="Log in"
      title="Welcome back to Campinity"
      subtitle="Your campus, right where you left it."
      documentTitle="Log in"
      footer={
        <>
          New to Campinity?{' '}
          <Link to="/signup" className="au-link">
            Create an account
          </Link>
        </>
      }
    >
      {verifyNotice && (
        <p role="status" className="au-note au-note--success mb-5">
          <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
          {verifyNotice}
        </p>
      )}
      {googleSwitchNotice && (
        <p role="status" className="au-note au-note--info mb-5">
          <Info className="w-4 h-4" aria-hidden="true" />
          {googleSwitchNotice}
        </p>
      )}
      {googleSignInAvailable() ? (
        <>
          {googleSwitch.pendingEmail ? (
            <GoogleSwitchConfirm
              email={googleSwitch.pendingEmail}
              busy={googleSwitch.busy}
              onConfirm={googleSwitch.confirm}
              onCancel={googleSwitch.cancel}
            />
          ) : (
            <Button variant="secondary" icon={<GoogleGlyph />} loading={googleLoading} disabled={isSubmitting} onClick={handleGoogle}>
              Continue with Google
            </Button>
          )}

          {(googleError || googleSwitch.error) && (
            <p role="alert" className="au-note au-note--error mt-3">
              {googleError || googleSwitch.error}
            </p>
          )}

          <Divider label="or with email" />
        </>
      ) : (
        <p className="au-note au-note--neutral mb-5">
          <Info className="w-4 h-4" aria-hidden="true" />
          <span>Signed up with Google on the website? Tap “Forgot password” below to set a password for your account, then log in here.</span>
        </p>
      )}

      <form onSubmit={onSubmit} noValidate className="space-y-4">
        <Input
          ref={emailRef}
          id="login-email"
          label="Email"
          type="email"
          inputMode="email"
          autoComplete="email"
          autoCapitalize="none"
          spellCheck={false}
          enterKeyHint="next"
          placeholder="you@campus.edu"
          value={values.email}
          onChange={handleChange('email')}
          onBlur={handleBlur('email')}
          error={fieldError('email')}
          disabled={isSubmitting}
          required
        />

        <PasswordInput
          id="login-password"
          label="Password"
          autoComplete="current-password"
          enterKeyHint="go"
          placeholder="Your password"
          value={values.password}
          onChange={handleChange('password')}
          onBlur={handleBlur('password')}
          error={fieldError('password')}
          disabled={isSubmitting}
          required
        />

        <div className="flex items-center justify-between gap-3 pt-0.5">
          {/* Firebase session persistence: on = stays signed in after the
              browser closes (local), off = ends with the browser session. */}
          <label className="au-check">
            <input type="checkbox" checked={rememberMe} onChange={(e) => setRememberMe(e.target.checked)} />
            Remember me
          </label>
          <Link to="/forgot-password" className="au-link text-[14px]">
            Forgot password?
          </Link>
        </div>

        {submitError && (
          <p role="alert" className="au-note au-note--error">
            <KeyRound className="w-4 h-4" aria-hidden="true" />
            <span>{submitError}</span>
          </p>
        )}

        {submitSuccess && (
          <p role="status" className="au-note au-note--info">
            <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
            Logged in — redirecting…
          </p>
        )}

        <div className="pt-1">
          <Button type="submit" loading={isSubmitting} disabled={!isValid}>
            {isSubmitting ? 'Logging in…' : 'Log in'}
          </Button>
        </div>
      </form>
    </AuthLayout>
  )
}
