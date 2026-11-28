import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { createUserWithEmailAndPassword, updateProfile } from 'firebase/auth'
import AuthLayout from '../components/AuthLayout.jsx'
import Button from '../components/Button.jsx'
import Input from '../components/Input.jsx'
import PasswordInput from '../components/PasswordInput.jsx'
import PasswordStrengthMeter from '../components/PasswordStrengthMeter.jsx'
import Divider from '../components/Divider.jsx'
import GoogleGlyph from '../components/GoogleGlyph.jsx'
import { CheckCircle2, Info, TriangleAlert } from 'lucide-react'
import SignupCelebration from '../../components/SignupCelebration.jsx'
import { useAuthForm } from '../hooks/useAuthForm.js'
import { validateSignupForm } from '../validation/authValidation.js'
import { sanitizeEmail, sanitizePassword, sanitizeText } from '../utils/sanitize.js'
import { auth, googleProvider } from '../../firebase/firebase.js'
import { endSession } from '../../firebase/accountService.js'
import { hardNavigate } from '../utils/hardNavigate.js'
import { createInitialUserDoc } from '../utils/userProfile.js'
import { sendVerificationEmail } from '../../firebase/emailVerificationService.js'
import { getAuthErrorMessage, logAuthErrorForDebug } from '../utils/authErrorMessages.js'
import { completeGoogleRedirect, googleSignInAvailable, routeAfterGoogleSignIn, signInWithGoogle } from '../utils/googleAuth.js'
import GoogleSwitchConfirm, { GOOGLE_SWITCH_NOTICE, GOOGLE_SWITCH_NOTICE_TEXT, useGoogleAccountSwitch } from '../components/GoogleSwitchConfirm.jsx'

export default function SignupPage() {
  const navigate = useNavigate()
  const location = useLocation()
  const googleSwitchNotice = new URLSearchParams(location.search).get('notice') === GOOGLE_SWITCH_NOTICE ? GOOGLE_SWITCH_NOTICE_TEXT : ''
  const nameRef = useRef(null)
  const [googleLoading, setGoogleLoading] = useState(false)
  const [googleError, setGoogleError] = useState('')
  const googleSwitch = useGoogleAccountSwitch('/signup')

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
    // Account isolation (Phase 3): a new account is always a different account.
    // If someone is still signed in here (unverified or mid-onboarding), end
    // that session properly first, and continue with a full page load.
    const switching = Boolean(auth.currentUser)
    if (switching) await endSession()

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
    if (switching) {
      // A reload drops router state; the verify page offers (re)sending.
      hardNavigate('/verify-email')
      return
    }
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
        mobileVariant="signup"
        eyebrow="Join your campus"
        title="Create your account"
        subtitle="For verified college students. It takes less than a minute."
        documentTitle="Create your account"
        maxWidthClass="max-w-[440px]"
        brandBody="Join verified students already sharing, connecting and building community on campus."
        showLegal={false}
        footer={
          <>
            Already have an account?{' '}
            <Link to="/login" className="au-link">
              Log in
            </Link>
          </>
        }
      >
        {googleSwitchNotice && (
          <p role="status" className="au-note au-note--info mb-5">
            <Info className="w-4 h-4" aria-hidden="true" />
            {googleSwitchNotice}
          </p>
        )}
        {googleSignInAvailable() && (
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
        )}

        <form onSubmit={onSubmit} noValidate className="space-y-4">
          <Input
            ref={nameRef}
            id="signup-name"
            label="Full name"
            type="text"
            autoComplete="name"
            autoCapitalize="words"
            enterKeyHint="next"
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

          <div>
            <PasswordInput
              id="signup-password"
              label="Password"
              autoComplete="new-password"
              enterKeyHint="next"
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
            enterKeyHint="done"
            placeholder="Re-enter your password"
            value={values.confirmPassword}
            onChange={handleChange('confirmPassword')}
            onBlur={handleBlur('confirmPassword')}
            error={fieldError('confirmPassword')}
            disabled={isSubmitting}
            required
          />

          {submitError && (
            <p role="alert" className="au-note au-note--error">
              <TriangleAlert className="w-4 h-4" aria-hidden="true" />
              <span>{submitError}</span>
            </p>
          )}

          {submitSuccess && (
            <p role="status" className="au-note au-note--success">
              <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
              Account created — check your inbox to verify your email.
            </p>
          )}

          <p className="au-legal !mt-5 !text-left">
            By creating an account you agree to Campinity’s{' '}
            <Link to="/legal/terms" className="au-link au-link--quiet">Terms</Link>,{' '}
            <Link to="/legal/privacy" className="au-link au-link--quiet">Privacy Policy</Link> and{' '}
            <Link to="/legal/guidelines" className="au-link au-link--quiet">Community guidelines</Link>.
          </p>

          <Button type="submit" loading={isSubmitting} disabled={!isValid}>
            {isSubmitting ? 'Creating account…' : 'Create account'}
          </Button>
        </form>
      </AuthLayout>
    </>
  )
}
