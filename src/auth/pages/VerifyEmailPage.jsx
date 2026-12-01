import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { signOut } from 'firebase/auth'
import { CheckCircle2, Clock3, Inbox, Loader2, MailCheck, RefreshCw, ShieldAlert, TriangleAlert, WifiOff, XCircle } from 'lucide-react'
import AuthLayout from '../components/AuthLayout.jsx'
import Button from '../components/Button.jsx'
import AuthNotice from '../components/AuthNotice.jsx'
import { auth } from '../../firebase/firebase.js'
import { resolvePostAuthRoute } from '../components/ProtectedRoute.jsx'
import { ensureUserDoc } from '../utils/userProfile.js'
import {
  EMAIL_VERIFICATION_PROVIDER,
  RESEND_COOLDOWN_SECONDS,
  applyFirebaseVerificationCode,
  sendVerificationEmail,
  verifyEmailVerificationToken
} from '../../firebase/emailVerificationService.js'
import { getAuthErrorMessage, logAuthErrorForDebug } from '../utils/authErrorMessages.js'

/**
 * /verify-email
 *  (no params)                   inbox screen: pending status, send/resend with cooldown
 *  ?verified=1                   return from Firebase's hosted page ("Continue")
 *  ?mode=verifyEmail&oobCode=…   in-app Firebase action link (if the Console action URL is ever pointed here)
 *  ?token=…                      custom (Resend) link — only when that provider is active
 *
 * Access is granted ONLY by Firebase Auth's own emailVerified flag, re-read
 * with reload(); this page never marks an account verified itself.
 */

const isNetworkError = (err) =>
  err?.code === 'auth/network-request-failed' ||
  (err?.code === 'functions/unavailable' && !err?.details?.reason) ||
  /network|failed to fetch|offline/i.test(err?.message || '') ||
  (typeof navigator !== 'undefined' && navigator.onLine === false)

async function routeAfterVerified(navigate) {
  const user = auth.currentUser
  if (!user) {
    navigate('/login', { replace: true, state: { emailJustVerified: true } })
    return
  }
  // Fresh ID token so anything reading the email_verified claim sees it right away.
  await user.getIdToken(true).catch(() => {})
  // ensureUserDoc reads the server copy. If that fails (e.g. offline), /home's
  // guard waits for the server-confirmed profile and routes from it — never
  // a guess (this used to fall back to the verification step for everyone).
  const result = await ensureUserDoc(user).then(
    (profile) => ({ profile, confirmed: true }),
    () => ({ profile: null, confirmed: false })
  )
  navigate(resolvePostAuthRoute(result), { replace: true })
}

/** Re-reads the signed-in user from Firebase. Returns true only if Firebase says verified. */
async function reloadAndCheck() {
  const u = auth.currentUser
  if (!u) return false
  await u.reload()
  return auth.currentUser?.emailVerified === true
}

// ------------------------------------------------------------ result screens
const RESULT_STATES = {
  verifying: { icon: Loader2, tile: '', spin: true, title: 'Verifying your email…', subtitle: 'This only takes a moment.' },
  success: { icon: CheckCircle2, tile: 'au-icon-tile--success', title: 'Email verified', subtitle: "You're all set. Welcome to Campinity." },
  'verified-signed-out': { icon: CheckCircle2, tile: 'au-icon-tile--success', title: 'Verification complete', subtitle: 'If you confirmed your email on the previous page, log in to start using Campinity.' },
  'not-yet': { icon: Inbox, tile: 'au-icon-tile--warn', title: 'Not verified yet', subtitle: "We couldn't confirm the verification yet. Open the link in the latest email, then try again." },
  expired: { icon: Clock3, tile: 'au-icon-tile--warn', title: 'This link has expired', subtitle: 'Request a fresh verification email — it only takes a second.' },
  superseded: { icon: Inbox, tile: 'au-icon-tile--warn', title: 'A newer email was sent', subtitle: 'This link was replaced by a more recent one. Open the latest verification email in your inbox.' },
  'already-used': { icon: ShieldAlert, tile: 'au-icon-tile--warn', title: 'Link already used', subtitle: 'This link has already been used. If your email is verified, just log in to continue.' },
  invalid: { icon: XCircle, tile: 'au-icon-tile--error', title: "This link isn't valid", subtitle: 'It may be incomplete, already used, or from an older email. Request a new verification email.' },
  legacy: { icon: Inbox, tile: 'au-icon-tile--warn', title: 'This link is from an older email', subtitle: 'Verification emails now come from Firebase. Request a new one and use the link in that email.' },
  offline: { icon: WifiOff, tile: '', title: "You're offline", subtitle: 'Check your internet connection, then try again.' },
  'server-error': { icon: TriangleAlert, tile: 'au-icon-tile--error', title: "We couldn't verify right now", subtitle: 'Something went wrong. Please try again in a moment.' }
}

function ResultScreen({ status, onRetry }) {
  const navigate = useNavigate()
  const [continuing, setContinuing] = useState(false)
  const s = RESULT_STATES[status]
  const Icon = s.icon
  const signedIn = Boolean(auth.currentUser)
  const requestNewLink = () => (signedIn ? navigate('/verify-email', { replace: true }) : navigate('/login', { state: { needsVerification: true } }))
  const goOn = async () => {
    setContinuing(true)
    await routeAfterVerified(navigate)
    setContinuing(false)
  }

  return (
    <AuthLayout eyebrow="Email verification" title={s.title} subtitle={s.subtitle}>
      <div className="flex flex-col items-center text-center" aria-live="polite">
        <div className={`au-icon-tile ${s.tile}`}>
          <Icon className={`w-8 h-8 ${s.spin ? 'animate-spin' : ''}`} strokeWidth={1.6} aria-hidden="true" />
        </div>
        {status !== 'verifying' && (
          <div className="mt-7 w-full space-y-3">
            {status === 'success' && (
              <Button loading={continuing} onClick={goOn}>
                {signedIn ? 'Continue to Campinity' : 'Log in to continue'}
              </Button>
            )}
            {status === 'verified-signed-out' && <Button onClick={() => navigate('/login', { state: { emailJustVerified: true } })}>Log in</Button>}
            {status === 'already-used' && <Button onClick={() => navigate('/login')}>Go to log in</Button>}
            {['expired', 'invalid', 'superseded', 'legacy', 'not-yet'].includes(status) && (
              <>
                <Button onClick={requestNewLink}>{signedIn ? (status === 'not-yet' ? 'Back to verification' : 'Send a new link') : 'Log in to get a new link'}</Button>
                {!signedIn && <p className="text-[12.5px] au-faint">For your security, new links are sent only after you log in.</p>}
              </>
            )}
            {(status === 'offline' || status === 'server-error') && onRetry && (
              <Button icon={<RefreshCw className="w-4 h-4" />} onClick={onRetry}>
                Try again
              </Button>
            )}
          </div>
        )}
      </div>
    </AuthLayout>
  )
}

/** Run an async check that resolves to a status, with retry on offline/server-error. */
function useStatus(run, deps) {
  const [status, setStatus] = useState('verifying')
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let cancelled = false
    setStatus('verifying')
    run()
      .then((s) => !cancelled && setStatus(s))
      .catch((err) => {
        logAuthErrorForDebug('VerifyEmailPage', err)
        if (!cancelled) setStatus(isNetworkError(err) ? 'offline' : 'server-error')
      })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, attempt])
  return [status, () => setAttempt((n) => n + 1)]
}

/** Back from Firebase's hosted verification page (?verified=1). */
function FirebaseReturnView() {
  const [status, retry] = useStatus(async () => {
    if (!auth.currentUser) return 'verified-signed-out'
    return (await reloadAndCheck()) ? 'success' : 'not-yet'
  }, [])
  return <ResultScreen status={status} onRetry={retry} />
}

/** In-app Firebase action link (?mode=verifyEmail&oobCode=…). */
function FirebaseCodeView({ oobCode }) {
  const [status, retry] = useStatus(async () => {
    try {
      await applyFirebaseVerificationCode(oobCode)
    } catch (err) {
      if (err?.code === 'auth/expired-action-code') return 'expired'
      if (err?.code === 'auth/invalid-action-code') {
        // Already applied (double click / scanner)? A verified signed-in user is fine.
        if (auth.currentUser && (await reloadAndCheck().catch(() => false))) return 'success'
        return 'invalid'
      }
      if (err?.code === 'auth/user-disabled' || err?.code === 'auth/user-not-found') return 'invalid'
      throw err
    }
    if (auth.currentUser) await reloadAndCheck().catch(() => {})
    return 'success'
  }, [oobCode])
  return <ResultScreen status={status} onRetry={retry} />
}

/** Custom (Resend) token link. */
function CustomTokenView({ token }) {
  const [status, retry] = useStatus(async () => {
    try {
      await verifyEmailVerificationToken(token)
    } catch (err) {
      const reason = err?.details?.reason
      if (reason === 'already-used' && auth.currentUser) return (await reloadAndCheck().catch(() => false)) ? 'success' : 'already-used'
      if (RESULT_STATES[reason]) return reason
      throw err
    }
    try {
      window.history.replaceState(window.history.state, '', '/verify-email')
    } catch {}
    if (auth.currentUser) await reloadAndCheck().catch(() => {})
    return 'success'
  }, [token])
  return <ResultScreen status={status} onRetry={retry} />
}

// ------------------------------------------------------------ inbox screen
const COOLDOWN_KEY = (uid) => `campinity:verifyResendAt:${uid}`
const readCooldownEnd = (uid) => {
  try {
    return Number(sessionStorage.getItem(COOLDOWN_KEY(uid))) || 0
  } catch {
    return 0
  }
}
const writeCooldownEnd = (uid, ms) => {
  try {
    sessionStorage.setItem(COOLDOWN_KEY(uid), String(ms))
  } catch {}
}

function sendErrorMessage(err) {
  if (err?.code === 'auth/too-many-requests') return 'Too many emails requested for this account. Please wait a few minutes before trying again.'
  if (isNetworkError(err)) return 'No connection. Check your internet and try again.'
  return getAuthErrorMessage(err)
}

function WaitingView() {
  const navigate = useNavigate()
  const location = useLocation()
  const user = auth.currentUser
  const uid = user?.uid
  const email = user?.email || ''
  // From SignupPage: true = sent, false = account created but the send failed, undefined = arrived from login / refresh.
  const arrivedState = location.state?.verificationSent
  const expiryNote = (mins) => (mins ? ` It expires in ${mins} minutes.` : '')

  const [notice, setNotice] = useState(() =>
    arrivedState === true
      ? { tone: 'info', text: `We sent a verification link to ${email}.${expiryNote(location.state?.expiresInMinutes)}` }
      : arrivedState === false
        ? { tone: 'error', text: "Your account was created, but we couldn't send the verification email yet. Tap “Resend email” to try again." }
        : null
  )
  const [sentThisVisit, setSentThisVisit] = useState(arrivedState === true)
  const [sending, setSending] = useState(false)
  const [checking, setChecking] = useState(false)
  const [now, setNow] = useState(Date.now())
  const [cooldownEnd, setCooldownEnd] = useState(() => {
    const stored = uid ? readCooldownEnd(uid) : 0
    const fromSignup = arrivedState === true ? Date.now() + (location.state?.resendAvailableInSeconds || RESEND_COOLDOWN_SECONDS) * 1000 : 0
    return Math.max(stored, fromSignup)
  })
  const navigatingRef = useRef(false)

  useEffect(() => {
    if (uid && cooldownEnd) writeCooldownEnd(uid, cooldownEnd)
  }, [uid, cooldownEnd])
  useEffect(() => {
    if (cooldownEnd <= Date.now()) return undefined
    const t = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(t)
  }, [cooldownEnd])
  // Recover a signup whose profile document couldn't be created (partial failure).
  useEffect(() => {
    if (user) ensureUserDoc(user).catch(() => {})
  }, [user])

  const checkVerified = useCallback(
    async ({ silent = false } = {}) => {
      if (!auth.currentUser || navigatingRef.current) return
      if (!silent) setChecking(true)
      try {
        if (await reloadAndCheck()) {
          navigatingRef.current = true
          await routeAfterVerified(navigate)
        } else if (!silent) {
          setNotice({ tone: 'warn', text: 'Not verified yet. Open the link in the email we sent, then come back here.' })
        }
      } catch (err) {
        if (!silent) {
          logAuthErrorForDebug('VerifyEmailPage.checkVerified', err)
          setNotice({ tone: 'error', text: sendErrorMessage(err) })
        }
      } finally {
        if (!silent) setChecking(false)
      }
    },
    [navigate]
  )

  // Already verified (e.g. on another device)? Never leave them on a pending screen.
  useEffect(() => {
    checkVerified({ silent: true })
  }, [checkVerified])
  useEffect(() => {
    const onFocus = () => document.visibilityState === 'visible' && checkVerified({ silent: true })
    window.addEventListener('focus', onFocus)
    document.addEventListener('visibilitychange', onFocus)
    return () => {
      window.removeEventListener('focus', onFocus)
      document.removeEventListener('visibilitychange', onFocus)
    }
  }, [checkVerified])

  const secondsLeft = Math.max(0, Math.ceil((cooldownEnd - now) / 1000))

  const handleSend = async () => {
    if (!auth.currentUser || sending || secondsLeft > 0) return
    setSending(true)
    setNotice(null)
    try {
      const result = await sendVerificationEmail(auth.currentUser)
      if (result?.alreadyVerified) {
        await checkVerified({ silent: true })
        return
      }
      setSentThisVisit(true)
      setNotice({
        tone: 'success',
        text: `Verification email sent to ${email}.${expiryNote(result?.expiresInMinutes)} Only the newest email's link is guaranteed to work.`
      })
      setCooldownEnd(Date.now() + (result?.resendAvailableInSeconds || RESEND_COOLDOWN_SECONDS) * 1000)
      setNow(Date.now())
      if (arrivedState !== undefined) navigate(location.pathname, { replace: true, state: null })
    } catch (err) {
      logAuthErrorForDebug('VerifyEmailPage.send', err)
      const retry = err?.details?.retryAfterSeconds || (err?.code === 'auth/too-many-requests' ? 300 : 0)
      if (retry) {
        setCooldownEnd(Date.now() + retry * 1000)
        setNow(Date.now())
      }
      setNotice({ tone: 'error', text: sendErrorMessage(err) })
    } finally {
      setSending(false)
    }
  }

  const switchEmail = async () => {
    try {
      if (uid) sessionStorage.removeItem(COOLDOWN_KEY(uid))
    } catch {}
    await signOut(auth).catch(() => {})
    navigate('/signup', { replace: true })
  }

  const sendLabel = sentThisVisit || arrivedState === false ? 'Resend email' : 'Send verification email'

  return (
    <AuthLayout
      eyebrow="One last step"
      title="Verify your email"
      subtitle="Open the link we email you to activate your Campinity account."
      footer={
        <>
          Wrong address?{' '}
          <button type="button" onClick={switchEmail} className="au-link">
            Use a different email
          </button>
        </>
      }
    >
      <div className="flex flex-col items-center text-center">
        <div className="au-icon-tile">
          <MailCheck className="w-8 h-8" strokeWidth={1.6} aria-hidden="true" />
        </div>

        <div className="au-subpanel mt-6 w-full px-4 py-3.5 text-left">
          <div className="flex items-center justify-between gap-3">
            <span className="font-mono text-[10.5px] uppercase tracking-[0.14em] au-faint">Verifying</span>
            <span className="au-pill au-pill--pending">
              <span className="w-1.5 h-1.5 rounded-full bg-amber-500" aria-hidden="true" /> Pending
            </span>
          </div>
          <p className="mt-1.5 text-[15px] font-semibold au-strong break-all">{email || 'your email address'}</p>
        </div>

        {notice && (
          <AuthNotice tone={notice.tone} className="mt-4 w-full text-left">
            {notice.text}
          </AuthNotice>
        )}

        <div className="mt-6 w-full space-y-3">
          <Button onClick={() => checkVerified()} loading={checking} disabled={sending}>
            I've verified my email
          </Button>
          <Button variant="secondary" onClick={handleSend} loading={sending} disabled={checking || secondsLeft > 0}>
            {secondsLeft > 0 ? `${sendLabel} in ${secondsLeft}s` : sendLabel}
          </Button>
        </div>

        <ul className="mt-6 w-full space-y-2 text-left text-[12.5px] au-faint">
          <li className="flex gap-2"><span aria-hidden="true">·</span>Can't find it? Check your spam, junk or promotions folder.</li>
          {EMAIL_VERIFICATION_PROVIDER === 'firebase' && <li className="flex gap-2"><span aria-hidden="true">·</span><span className="break-all">It comes from noreply@campinity-app.firebaseapp.com.</span></li>}
          <li className="flex gap-2"><span aria-hidden="true">·</span>The link works on any device — then come back here.</li>
        </ul>
      </div>
    </AuthLayout>
  )
}

export default function VerifyEmailPage() {
  const [searchParams] = useSearchParams()
  const token = searchParams.get('token')
  const oobCode = searchParams.get('oobCode')
  const mode = searchParams.get('mode')

  if (oobCode && (!mode || mode === 'verifyEmail')) return <FirebaseCodeView oobCode={oobCode} />
  if (searchParams.get('verified') === '1') return <FirebaseReturnView />
  if (token) {
    if (EMAIL_VERIFICATION_PROVIDER === 'custom') return <CustomTokenView token={token} />
    return <ResultScreen status="legacy" />
  }
  return <WaitingView />
}
