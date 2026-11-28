import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { isDeviceOffline, isNetworkFailure } from '../../net/connectivity.js'
import { applyActionCode, checkActionCode, confirmPasswordReset, verifyPasswordResetCode } from 'firebase/auth'
import { CheckCircle2, Clock3, KeyRound, Loader2, MailCheck, ShieldAlert, TriangleAlert, WifiOff, XCircle } from 'lucide-react'
import AuthLayout from '../components/AuthLayout.jsx'
import Button from '../components/Button.jsx'
import PasswordInput from '../components/PasswordInput.jsx'
import PasswordStrengthMeter from '../components/PasswordStrengthMeter.jsx'
import VerifyEmailPage from './VerifyEmailPage.jsx'
import { auth } from '../../firebase/firebase.js'
import { requestPasswordReset } from '../../firebase/passwordResetService.js'
import { validateConfirmPassword, validateSignupPassword } from '../validation/authValidation.js'
import { getAuthErrorMessage, logAuthErrorForDebug } from '../utils/authErrorMessages.js'

/**
 * /auth/action — Campinity's own page for the links in Firebase's emails
 * (verify email, reset password, recover email, confirm a changed email).
 *
 * INERT until the Firebase Console points at it: Authentication →
 * Templates → (any template) → "Customize action URL" →
 * https://<your app>/auth/action. Until then the emails keep opening
 * Firebase's hosted page, exactly as today. Because that setting applies to
 * EVERY email action, this page handles every mode Firebase sends — never
 * enable the URL with a handler that only knows some of them.
 *
 * Every action is completed by Firebase itself (applyActionCode,
 * confirmPasswordReset); visiting this page never grants anything. Access
 * still depends only on Firebase's emailVerified (see VerifyEmailPage).
 */

const STATES = {
  checking: { icon: Loader2, badge: 'accent', spin: true, title: 'Checking your link…', subtitle: 'This only takes a moment.' },
  expired: { icon: Clock3, badge: 'warn', title: 'This link has expired', subtitle: 'Links in Campinity emails only work for a limited time. Request a new one.' },
  invalid: { icon: XCircle, badge: 'danger', title: "This link isn't valid", subtitle: 'It may be incomplete, already used, or replaced by a newer email.' },
  offline: { icon: WifiOff, badge: 'neutral', title: "You're offline", subtitle: 'Check your internet connection, then try again.' },
  unavailable: { icon: TriangleAlert, badge: 'neutral', title: 'Campinity is temporarily unavailable', subtitle: 'Your connection is fine, but we could not reach Campinity. Please try again.' },
  error: { icon: TriangleAlert, badge: 'danger', title: 'Something went wrong', subtitle: 'Please try again in a moment.' }
}

function classify(err) {
  if (err?.code === 'auth/expired-action-code') return 'expired'
  if (['auth/invalid-action-code', 'auth/user-disabled', 'auth/user-not-found', 'auth/argument-error'].includes(err?.code)) return 'invalid'
  if (isNetworkFailure(err)) return isDeviceOffline() ? 'offline' : 'unavailable' // online but Campinity didn't answer
  return 'error'
}

function StateScreen({ status, children, eyebrow = 'Campinity account' }) {
  const s = STATES[status]
  const Icon = s.icon
  return (
    <AuthLayout themeSource="site" eyebrow={eyebrow} title={s.title} subtitle={s.subtitle} documentTitle={s.title}>
      <div className="flex flex-col items-center text-center" aria-live="polite">
        <span className={`au-badge au-badge--${s.badge}`}>
          <Icon className={`w-7 h-7 ${s.spin ? 'animate-spin motion-reduce:animate-none' : ''}`} strokeWidth={1.7} aria-hidden="true" />
        </span>
        {children && <div className="mt-7 w-full space-y-3">{children}</div>}
      </div>
    </AuthLayout>
  )
}

// ------------------------------------------------------------ reset password
function ResetPasswordAction({ oobCode }) {
  const navigate = useNavigate()
  const [phase, setPhase] = useState('checking') // checking | form | done | expired | invalid | offline | error
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [touched, setTouched] = useState({})
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const passwordRef = useRef(null)

  useEffect(() => {
    let cancelled = false
    setPhase('checking')
    verifyPasswordResetCode(auth, oobCode)
      .then((addr) => {
        if (cancelled) return
        setEmail(addr)
        setPhase('form')
      })
      .catch((err) => {
        logAuthErrorForDebug('AuthActionPage.verifyPasswordResetCode', err)
        if (!cancelled) setPhase(classify(err))
      })
    return () => {
      cancelled = true
    }
  }, [oobCode, attempt])

  useEffect(() => {
    if (phase === 'form') passwordRef.current?.focus()
  }, [phase])

  const passwordError = validateSignupPassword(password)
  const confirmError = validateConfirmPassword(password, confirm)
  const valid = !passwordError && !confirmError

  const submit = async (event) => {
    event.preventDefault()
    setTouched({ password: true, confirm: true })
    if (!valid || saving) return
    setSaving(true)
    setError('')
    try {
      await confirmPasswordReset(auth, oobCode, password)
      setPhase('done')
    } catch (err) {
      logAuthErrorForDebug('AuthActionPage.confirmPasswordReset', err)
      const kind = classify(err)
      if (kind === 'expired' || kind === 'invalid') setPhase(kind)
      else setError(err?.code === 'auth/weak-password' ? 'Please choose a stronger password.' : getAuthErrorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  if (phase === 'done') {
    return (
      <AuthLayout eyebrow="Reset password" title="Password updated" subtitle="Log in with your new password." documentTitle="Password updated">
        <div className="flex flex-col items-center text-center" aria-live="polite">
          <span className="au-badge au-badge--success">
            <CheckCircle2 className="w-7 h-7" strokeWidth={1.7} aria-hidden="true" />
          </span>
          <div className="mt-7 w-full">
            <Button onClick={() => navigate('/login?reset=1', { replace: true })}>Log in</Button>
          </div>
        </div>
      </AuthLayout>
    )
  }

  if (phase !== 'form') {
    return (
      <StateScreen status={phase} eyebrow="Reset password">
        {(phase === 'expired' || phase === 'invalid') && <Button onClick={() => navigate('/forgot-password', { replace: true })}>Send a new reset link</Button>}
        {(phase === 'offline' || phase === 'unavailable' || phase === 'error') && <Button onClick={() => setAttempt((n) => n + 1)}>Try again</Button>}
      </StateScreen>
    )
  }

  return (
    <AuthLayout
      eyebrow="Reset password"
      title="Choose a new password"
      subtitle={<>For <span className="au-strong font-semibold break-all">{email}</span></>}
      documentTitle="Choose a new password"
      footer={<Link to="/login" className="au-link">Back to log in</Link>}
    >
      <form onSubmit={submit} noValidate className="space-y-4">
        {/* Lets password managers save the new password for the right account. */}
        <input type="email" name="email" autoComplete="username" value={email} readOnly hidden />
        <div>
          <PasswordInput
            ref={passwordRef}
            id="reset-password"
            label="New password"
            autoComplete="new-password"
            enterKeyHint="next"
            placeholder="Create a new password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            onBlur={() => setTouched((t) => ({ ...t, password: true }))}
            error={touched.password ? passwordError : ''}
            disabled={saving}
            required
          />
          <PasswordStrengthMeter password={password} />
        </div>
        <PasswordInput
          id="reset-confirm"
          label="Confirm new password"
          autoComplete="new-password"
          enterKeyHint="done"
          placeholder="Re-enter the new password"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          onBlur={() => setTouched((t) => ({ ...t, confirm: true }))}
          error={touched.confirm ? confirmError : ''}
          disabled={saving}
          required
        />
        {error && (
          <p role="alert" className="au-note au-note--error">
            <TriangleAlert className="w-4 h-4" aria-hidden="true" />
            <span>{error}</span>
          </p>
        )}
        <div className="pt-1">
          <Button type="submit" loading={saving} disabled={!valid}>
            {saving ? 'Saving…' : 'Save new password'}
          </Button>
        </div>
      </form>
    </AuthLayout>
  )
}

// ------------------------------------------------------------ email changes
/** recoverEmail: undo a sign-in email change; verifyAndChangeEmail: confirm one. */
function EmailChangeAction({ mode, oobCode }) {
  const navigate = useNavigate()
  const [phase, setPhase] = useState('checking')
  const [restoredEmail, setRestoredEmail] = useState('')
  const [resetSent, setResetSent] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let cancelled = false
    setPhase('checking')
    ;(async () => {
      try {
        const info = await checkActionCode(auth, oobCode)
        await applyActionCode(auth, oobCode)
        if (auth.currentUser) await auth.currentUser.reload().catch(() => {})
        if (!cancelled) {
          setRestoredEmail(info?.data?.email || '')
          setPhase('done')
        }
      } catch (err) {
        logAuthErrorForDebug('AuthActionPage.emailChange', err)
        if (!cancelled) setPhase(classify(err))
      }
    })()
    return () => {
      cancelled = true
    }
  }, [oobCode, attempt])

  if (phase !== 'done') {
    return (
      <StateScreen status={phase}>
        {(phase === 'expired' || phase === 'invalid') && <Button onClick={() => navigate('/login', { replace: true })}>Go to log in</Button>}
        {(phase === 'offline' || phase === 'unavailable' || phase === 'error') && <Button onClick={() => setAttempt((n) => n + 1)}>Try again</Button>}
      </StateScreen>
    )
  }

  if (mode === 'recoverEmail') {
    return (
      <AuthLayout eyebrow="Account security" title="Email restored" subtitle={`Your sign-in email is ${restoredEmail || 'back to what it was'}.`} documentTitle="Email restored">
        <div className="flex flex-col items-center text-center" aria-live="polite">
          <span className="au-badge au-badge--success">
            <ShieldAlert className="w-7 h-7" strokeWidth={1.7} aria-hidden="true" />
          </span>
          <p className="mt-5 text-[14.5px] au-muted">If you didn’t ask for that change, reset your password now to keep your account safe.</p>
          {resetSent && (
            <p role="status" className="au-note au-note--success mt-4 w-full">
              If an account exists for {restoredEmail}, a reset link is on its way.
            </p>
          )}
          <div className="mt-6 w-full space-y-3">
            {restoredEmail && !resetSent && (
              <Button variant="secondary" icon={<KeyRound className="w-4 h-4" aria-hidden="true" />} onClick={() => requestPasswordReset(restoredEmail).then(() => setResetSent(true)).catch(() => setResetSent(true))}>
                Reset my password
              </Button>
            )}
            <Button onClick={() => navigate('/login', { replace: true })}>Log in</Button>
          </div>
        </div>
      </AuthLayout>
    )
  }

  return (
    <AuthLayout eyebrow="Account" title="Email updated" subtitle="Your new email address is confirmed. Use it the next time you log in." documentTitle="Email updated">
      <div className="flex flex-col items-center text-center" aria-live="polite">
        <span className="au-badge au-badge--success">
          <MailCheck className="w-7 h-7" strokeWidth={1.7} aria-hidden="true" />
        </span>
        <div className="mt-7 w-full">
          <Button onClick={() => navigate(auth.currentUser ? '/home' : '/login', { replace: true })}>{auth.currentUser ? 'Continue to Campinity' : 'Log in'}</Button>
        </div>
      </div>
    </AuthLayout>
  )
}

export default function AuthActionPage() {
  const [params] = useSearchParams()
  const mode = params.get('mode')
  const oobCode = params.get('oobCode')

  if (!oobCode) return <StateScreen status="invalid"><Link to="/login" className="au-link">Go to log in</Link></StateScreen>
  // Same handling as /verify-email?mode=verifyEmail&oobCode=… (VerifyEmailPage).
  if (mode === 'verifyEmail') return <VerifyEmailPage />
  if (mode === 'resetPassword') return <ResetPasswordAction oobCode={oobCode} />
  if (mode === 'recoverEmail' || mode === 'verifyAndChangeEmail') return <EmailChangeAction mode={mode} oobCode={oobCode} />
  return <StateScreen status="invalid"><Link to="/login" className="au-link">Go to log in</Link></StateScreen>
}
