import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { createUserWithEmailAndPassword, updateProfile } from 'firebase/auth'
import AuthLayout from '../components/AuthLayout.jsx'
import Button from '../components/Button.jsx'
import Input from '../components/Input.jsx'
import PasswordInput from '../components/PasswordInput.jsx'
import PasswordStrengthMeter from '../components/PasswordStrengthMeter.jsx'
import Divider from '../components/Divider.jsx'
import GoogleGlyph from '../components/GoogleGlyph.jsx'
import Icon from '../../components/Icon.jsx'
import SignupCelebration from '../../components/SignupCelebration.jsx'
import { useAuthForm } from '../hooks/useAuthForm.js'
import { validateSignupForm } from '../validation/authValidation.js'
import { sanitizeEmail, sanitizePassword, sanitizeText } from '../utils/sanitize.js'
import { auth, googleProvider } from '../../firebase/firebase.js'
import { createInitialUserDoc } from '../utils/userProfile.js'
import { sendVerificationEmail } from '../../firebase/emailVerificationService.js'
import { getAuthErrorMessage, logAuthErrorForDebug } from '../utils/authErrorMessages.js'
import { completeGoogleRedirect, googleSignInAvailable, routeAfterGoogleSignIn, signInWithGoogle } from '../utils/googleAuth.js'

export default function SignupPage() {
  const navigate = useNavigate()
  const nameRef = useRef(null)
  const [googleLoading, setGoogleLoading] = useState(false)
  const [googleError, setGoogleError] = useState('')

  const { values, fieldError, handleChange, handleBlur, handleSubmit, isValid, isSubmitting, submitError, submitSuccess } =
    useAuthForm({
      initialValues: { fullName: '', email: '', password: '', confirmPassword: '' },
      sanitizers: {
        fullName: sanitizeText,
        email: sanitizeEmail,
        password: sanitizePassword,
        confirmPassword: sanitizePassword
      },
      validate: validateSignupForm
    })

  useEffect(() => {
    nameRef.current?.focus()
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
        logAuthErrorForDebug('SignupPage.completeGoogleRedirect', err)
        setGoogleError(getAuthErrorMessage(err))
      })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const onSubmit = handleSubmit(async ({ fullName, email, password }) => {
    // 1. Create the Firebase Auth account.
    const { user } = await createUserWithEmailAndPassword(auth, email, password)

    if (fullName) {
      await updateProfile(user, { displayName: fullName })
    }

    // 2. Create the Firestore users/{uid} doc with defaults. The Auth account
    //    already exists at this point, so a failure here must NOT strand the
    //    user on this form (retrying would only say "email already in use").
    //    VerifyEmailPage re-runs ensureUserDoc() and recovers it.
    try {
      await createInitialUserDoc(user.uid, user.email)
    } catch (err) {
      logAuthErrorForDebug('SignupPage.createInitialUserDoc', err)
    }

    // 3. Send the verification email (Firebase's built-in verification by
    //    default — see emailVerificationService.js). A send failure is shown
    //    honestly on the next screen, with a resend button.
    let verificationSent = false
    let sendError = ''
    let resendAvailableInSeconds = 0
    try {
      const result = await sendVerificationEmail(user)
      verificationSent = true
      resendAvailableInSeconds = result?.resendAvailableInSeconds || 0
    } catch (err) {
      logAuthErrorForDebug('SignupPage.sendVerificationEmail', err)
      sendError = getAuthErrorMessage(err)
    }

    // 4. Navigate to the verification step.
    navigate('/verify-email', { state: { verificationSent, sendError, resendAvailableInSeconds } })
  })

  /**
   * Google sign-in doubles as sign-up for first-time users and sign-in for
   * returning ones — Firebase treats both identically, so this routes
   * through the same post-auth decision as Login rather than assuming
   * every Google user arriving here is brand new.
   */
  const handleGoogle = async () => {
    if (googleLoading) return
    setGoogleLoading(true)
    setGoogleError('')
    try {
      const { user, redirecting } = await signInWithGoogle(auth, googleProvider)
      if (redirecting) return // page is navigating away to complete sign-in
      await routeAfterGoogleSignIn(user, navigate)
    } catch (err) {
      logAuthErrorForDebug('SignupPage.handleGoogle', err)
      setGoogleError(getAuthErrorMessage(err))
    } finally {
      setGoogleLoading(false)
    }
  }

  return (
    <>
      <SignupCelebration active={submitSuccess} />

      <AuthLayout
        eyebrow="Join your campus"
        title="Create your account"
        subtitle="Verified students only. Takes less than a minute."
        maxWidthClass="max-w-[400px] xl:max-w-[460px]"
        brandHeading={
          <>
            Where your campus
            <br />
            comes together.
          </>
        }
        brandBody="Join verified students already sharing, connecting and building community on campus."
        footer={
          <>
            Already have an account?{' '}
            <Link to="/login" className="font-semibold text-accent hover:text-accent-deep transition-colors duration-200">
              Log in
            </Link>
          </>
        }
      >
        {googleSignInAvailable() && (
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
        )}

        <form onSubmit={onSubmit} noValidate className="space-y-3.5">
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-3.5">
            <Input
              ref={nameRef}
              id="signup-name"
              label="Full name"
              type="text"
              autoComplete="name"
              placeholder="Aarav Sharma"
              value={values.fullName}
              onChange={handleChange('fullName')}
              onBlur={handleBlur('fullName')}
              error={fieldError('fullName')}
              disabled={isSubmitting}
              required
            />

            <Input
              id="signup-email"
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
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-3.5 items-start">
            <div>
              <PasswordInput
                id="signup-password"
                label="Password"
                autoComplete="new-password"
                placeholder="Create a password"
                value={values.password}
                onChange={handleChange('password')}
                onBlur={handleBlur('password')}
                error={fieldError('password')}
                disabled={isSubmitting}
                required
              />
              <PasswordStrengthMeter password={values.password} />
            </div>

            <PasswordInput
              id="signup-confirm-password"
              label="Confirm password"
              autoComplete="new-password"
              placeholder="Re-enter your password"
              value={values.confirmPassword}
              onChange={handleChange('confirmPassword')}
              onBlur={handleBlur('confirmPassword')}
              error={fieldError('confirmPassword')}
              disabled={isSubmitting}
              required
            />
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
              Account created — check your inbox to verify your email.
            </p>
          )}

          <Button type="submit" loading={isSubmitting} disabled={!isValid}>
            {isSubmitting ? 'Creating account…' : 'Create account'}
          </Button>
        </form>
      </AuthLayout>
    </>
  )
}