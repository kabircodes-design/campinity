import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { browserLocalPersistence, browserSessionPersistence, setPersistence, signInWithEmailAndPassword } from 'firebase/auth'
import AuthLayout from '../components/AuthLayout.jsx'
import Button from '../components/Button.jsx'
import Input from '../components/Input.jsx'
import PasswordInput from '../components/PasswordInput.jsx'
import Divider from '../components/Divider.jsx'
import GoogleGlyph from '../components/GoogleGlyph.jsx'
import Icon from '../../components/Icon.jsx'
import { useAuthForm } from '../hooks/useAuthForm.js'
import { validateLoginForm } from '../validation/authValidation.js'
import { sanitizeEmail, sanitizePassword } from '../utils/sanitize.js'
import { auth, googleProvider } from '../../firebase/firebase.js'
import { getUserProfile } from '../utils/userProfile.js'
import { resolveOnboardingRoute } from '../components/ProtectedRoute.jsx'
import { getAuthErrorMessage, logAuthErrorForDebug } from '../utils/authErrorMessages.js'
import { completeGoogleRedirect, googleSignInAvailable, routeAfterGoogleSignIn, signInWithGoogle } from '../utils/googleAuth.js'

export default function LoginPage() {
  const navigate = useNavigate()
  const location = useLocation()
  // Arriving from an email-verification link opened without a session.
  const verifyNotice = location.state?.emailJustVerified
    ? 'Your email is verified. Log in to start using Campinity.'
    : location.state?.needsVerification
      ? 'Log in and we’ll help you get a fresh verification link.'
      : ''
  const emailRef = useRef(null)
  const [rememberMe, setRememberMe] = useState(true)
  const [googleLoading, setGoogleLoading] = useState(false)
  const [googleError, setGoogleError] = useState('')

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
    await setPersistence(auth, rememberMe ? browserLocalPersistence : browserSessionPersistence)

    const { user } = await signInWithEmailAndPassword(auth, email, password)

    // Spec step 1 of the login flow: always reload before trusting
    // emailVerified, in case verification happened in another tab/session.
    await user.reload()

    if (!auth.currentUser.emailVerified) {
      navigate('/verify-email')
      return
    }

    const profile = await getUserProfile(user.uid)
    navigate(resolveOnboardingRoute(profile))
  })

  const handleGoogle = async () => {
    if (googleLoading) return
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
      eyebrow="Welcome back"
      title="Welcome back to Campinity"
      subtitle="Your campus, right where you left it."
      footer={
        <>
          Don't have an account?{' '}
          <Link to="/signup" className="font-semibold text-accent hover:text-accent-deep transition-colors duration-200">
            Create one
          </Link>
        </>
      }
    >
      {verifyNotice && (
        <p role="status" className="mb-4 rounded-xl2 bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[13px] font-medium px-4 py-3">
          {verifyNotice}
        </p>
      )}
      {googleSignInAvailable() ? (
        <>
          <Button variant="secondary" icon={<GoogleGlyph />} loading={googleLoading} disabled={isSubmitting} onClick={handleGoogle}>
            Continue with Google
          </Button>

          {googleError && (
            <p role="alert" className="mt-3 rounded-xl2 bg-red-50 border border-red-200 text-red-600 dark:bg-red-500/10 dark:border-red-500/30 dark:text-red-400 text-[13px] px-4 py-3">
              {googleError}
            </p>
          )}

          <Divider />
        </>
      ) : (
        <p className="mb-4 rounded-xl2 bg-gray-50 dark:bg-white/5 text-gray-600 dark:text-gray-300 text-[12.5px] px-4 py-3">
          Signed up with Google on the website? Tap “Forgot password” below to set a password for your account, then log in here.
        </p>
      )}

      <form onSubmit={onSubmit} noValidate className="space-y-3.5">
        <Input
          ref={emailRef}
          id="login-email"
          label="Email"
          type="email"
          inputMode="email"
          autoComplete="email"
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
          placeholder="Enter your password"
          value={values.password}
          onChange={handleChange('password')}
          onBlur={handleBlur('password')}
          error={fieldError('password')}
          disabled={isSubmitting}
          required
        />

        <div className="flex items-center justify-between">
          <label className="flex items-center gap-2 text-[13.5px] text-ink-soft cursor-pointer select-none">
            <input
              type="checkbox"
              checked={rememberMe}
              onChange={(e) => setRememberMe(e.target.checked)}
              className="w-4 h-4 rounded border-line text-accent accent-accent focus:ring-2 focus:ring-accent-tint"
            />
            Remember me
          </label>
          <Link
            to="/forgot-password"
            className="text-[13.5px] font-semibold text-accent hover:text-accent-deep transition-colors duration-200"
          >
            Forgot password?
          </Link>
        </div>

        {submitError && (
          <p role="alert" className="rounded-xl2 bg-red-50 border border-red-200 text-red-600 dark:bg-red-500/10 dark:border-red-500/30 dark:text-red-400 text-[13px] px-4 py-3">
            {submitError}
          </p>
        )}

        {submitSuccess && (
          <p
            role="status"
            className="flex items-center gap-2 rounded-xl2 bg-accent-tint dark:bg-blue-500/15 text-accent text-[13px] font-medium px-4 py-3"
          >
            <Icon name="check" className="w-4 h-4" strokeWidth={2.2} />
            Logged in — redirecting…
          </p>
        )}

        <Button type="submit" loading={isSubmitting} disabled={!isValid}>
          {isSubmitting ? 'Logging in…' : 'Log in'}
        </Button>
      </form>
    </AuthLayout>
  )
}