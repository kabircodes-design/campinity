import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { CheckCircle2, Clock3, Inbox, Loader2, MailCheck, RefreshCw, ShieldAlert, TriangleAlert, WifiOff, XCircle } from 'lucide-react'
import AuthLayout from '../components/AuthLayout.jsx'
import Button from '../components/Button.jsx'
import { auth } from '../../firebase/firebase.js'
import { logOut } from '../../firebase/accountService.js'
import { resolveOnboardingRoute } from '../components/ProtectedRoute.jsx'
import { ensureUserDoc } from '../utils/userProfile.js'
import {
  EMAIL_VERIFICATION_PROVIDER,
  RESEND_COOLDOWN_SECONDS,
  applyFirebaseVerificationCode,
  sendVerificationEmail,
  verifyEmailVerificationToken
} from '../../firebase/emailVerificationService.js'
import { getAuthErrorMessage, logAuthErrorForDebug } from '../utils/authErrorMessages.js'
import { CONNECTIVITY_MESSAGES, isDeviceOffline } from '../../net/connectivity.js'
import { announceEmailVerified, onEmailVerifiedElsewhere } from '../verificationSignal.js'
import CampusBuddy from '../../mascot/CampusBuddy.jsx'

/**
 * /verify-email
 *  (no params)                   inbox screen: pending status, send/resend with cooldown
 *  ?verified=1                   return from Firebase's hosted page ("Continue")
 *  ?mode=verifyEmail&oobCode=…   in-app Firebase action link (if the Console action URL is ever pointed here)
 *  ?token=…                      custom (Resend) link — only when that provider is active
 *
 * Access is granted ONLY by Firebase Auth's own emailVerified flag, re-read
 * with reload(); this page never marks an account verified itself.
 *
 * The tab left on "Verify your email" continues by itself once the link is
 * opened anywhere: it re-checks when it regains focus, straight away when
 * another tab of this browser finishes verifying (verificationSignal.js),
 * and on a bounded schedule for other devices (POLL_SCHEDULE — then stops;
 * "I've verified my email" stays as the manual fallback).
 */

const isNetworkError = (err) =>
  err?.code === 'auth/network-request-failed' ||
  (err?.code === 'functions/unavailable' && !err?.details?.reason) ||
  /network|failed to fetch|offline/i.test(err?.message || '') ||
  isDeviceOffline()

async function routeAfterVerified(navigate) {
  const user = auth.currentUser
  if (!user) {
    navigate('/login', { replace: true, state: { emailJustVerified: true } })
    return
  }
  // Fresh ID token so anything reading the email_verified claim sees it right away.
  await user.getIdToken(true).catch(() => {})
  const profile = await ensureUserDoc(user).catch(() => null)
  navigate(resolveOnboardingRoute(profile), { replace: true })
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
  verifying: { icon: Loader2, badge: 'accent', spin: true, title: 'Verifying your email…', subtitle: 'This only takes a moment.' },
  success: { icon: CheckCircle2, badge: 'success', title: 'Email verified', subtitle: "You're all set. Welcome to Campinity." },
  'verified-signed-out': { icon: CheckCircle2, badge: 'success', title: 'Verification complete', subtitle: 'If you confirmed your email on the previous page, log in to start using Campinity.' },
  'not-yet': { icon: Inbox, badge: 'warn', title: 'Not verified yet', subtitle: "We couldn't confirm the verification yet. Open the link in the latest email, then try again." },
  expired: { icon: Clock3, badge: 'warn', title: 'This link has expired', subtitle: 'Request a fresh verification email — it only takes a second.' },
  superseded: { icon: Inbox, badge: 'warn', title: 'A newer email was sent', subtitle: 'This link was replaced by a more recent one. Open the latest verification email in your inbox.' },
  'already-used': { icon: ShieldAlert, badge: 'warn', title: 'Link already used', subtitle: 'This link has already been used. If your email is verified, just log in to continue.' },
  invalid: { icon: XCircle, badge: 'danger', title: "This link isn't valid", subtitle: 'It may be incomplete, already used, or from an older email. Request a new verification email.' },
  legacy: { icon: Inbox, badge: 'warn', title: 'This link is from an older email', subtitle: 'Verification emails now come from Firebase. Request a new one and use the link in that email.' },
  offline: { icon: WifiOff, badge: 'neutral', title: "You're offline", subtitle: 'Check your internet connection, then try again.' },
  unavailable: { icon: TriangleAlert, badge: 'neutral', title: 'Campinity is temporarily unavailable', subtitle: 'Your connection is fine, but we could not reach Campinity. Please try again.' },
  'server-error': { icon: TriangleAlert, badge: 'danger', title: "We couldn't verify right now", subtitle: 'Something went wrong. Please try again in a moment.' }
}

// Phase 4B: mascot mood per outcome (success celebrates, warnings encourage, failures say oops).
const MOOD_BY_BADGE = { accent: 'thinking', success: 'celebrate', warn: 'encourage', danger: 'oops', neutral: 'sleepy' }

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
  // A finished verification lets a tab still waiting on "Verify your email"
  // (same browser) re-check immediately. It's only a hint to re-check.
  const finished = status === 'success' || status === 'verified-signed-out'
  useEffect(() => {
    if (finished) announceEmailVerified()
  }, [finished])

  return (
    <AuthLayout themeSource="app" eyebrow="Email verification" title={s.title} subtitle={s.subtitle}>
      <div className="flex flex-col items-center text-center" aria-live="polite">
        {/* Phase 4B: the mascot reflects the outcome; the status icon stays as its badge. */}
        <span className="relative inline-block">
          <CampusBuddy mood={MOOD_BY_BADGE[s.badge] || 'curious'} size={88} />
          <span className="absolute -right-3 -bottom-1 origin-bottom-right scale-[0.62]">
            <span className={`au-badge au-badge--${s.badge}`}>
              <Icon className={`w-7 h-7 ${s.spin ? 'animate-spin motion-reduce:animate-none' : ''}`} strokeWidth={1.7} aria-hidden="true" />
            </span>
          </span>
        </span>
        {status !== 'verifying' && (
          <div className="mt-7 w-full space-y-3">
            {status === 'success' && (
              <>
                <Button loading={continuing} onClick={goOn}>
                  {signedIn ? 'Continue to Campinity' : 'Log in to continue'}
                </Button>
                <p className="text-[13px] au-faint">If Campinity is still open in another tab, it continues there automatically — you can close this one.</p>
              </>
            )}
            {status === 'verified-signed-out' && <Button onClick={() => navigate('/login', { state: { emailJustVerified: true } })}>Log in</Button>}
            {status === 'already-used' && <Button onClick={() => navigate('/login')}>Go to log in</Button>}
            {['expired', 'invalid', 'superseded', 'legacy', 'not-yet'].includes(status) && (
              <>
                <Button onClick={requestNewLink}>{signedIn ? (status === 'not-yet' ? 'Back to verification' : 'Send a new link') : 'Log in to get a new link'}</Button>
                {!signedIn && <p className="text-[13px] au-faint">For your security, new links are sent only after you log in.</p>}
              </>
            )}
            {(status === 'offline' || status === 'unavailable' || status === 'server-error') && onRetry && (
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
        if (!cancelled) setStatus(isNetworkError(err) ? (isDeviceOffline() ? 'offline' : 'unavailable') : 'server-error')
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
// Re-check schedule while waiting (only while the tab is visible): every 6 s
// for 2 minutes, then every 20 s up to 10 minutes, then stop. At most ~44
// lightweight reload() calls per visit.
const POLL_SCHEDULE = [
  { untilMs: 2 * 60 * 1000, everyMs: 6000 },
  { untilMs: 10 * 60 * 1000, everyMs: 20000 }
]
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
  if (isNetworkError(err)) return isDeviceOffline() ? CONNECTIVITY_MESSAGES.offline : CONNECTIVITY_MESSAGES.unavailable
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
  const [autoVerified, setAutoVerified] = useState(false)
  const [pollingDone, setPollingDone] = useState(false)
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
          setAutoVerified(true)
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
  // Another tab of this browser just finished verifying: re-check now.
  useEffect(() => onEmailVerifiedElsewhere(() => checkVerified({ silent: true })), [checkVerified])
  // Verified on another device, or the link opened in a tab that can't
  // signal (Firebase's own page): a bounded re-check schedule, only while
  // this tab is visible, then it stops (the manual button stays).
  useEffect(() => {
    if (!uid) return undefined
    const started = Date.now()
    let timer = 0
    let stopped = false
    const next = () => {
      const step = POLL_SCHEDULE.find((s) => Date.now() - started < s.untilMs)
      if (!step) {
        setPollingDone(true)
        return
      }
      timer = window.setTimeout(async () => {
        if (document.visibilityState === 'visible') await checkVerified({ silent: true })
        if (!stopped) next()
      }, step.everyMs)
    }
    next()
    return () => {
      stopped = true
      window.clearTimeout(timer)
    }
  }, [uid, checkVerified])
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
    // Signing up with a different email = a different account: the full
    // sign-out (push release, data cleanup, hard reload) — never an in-app hop.
    await logOut({ to: '/signup' }).catch(() => {})
  }

  const sendLabel = sentThisVisit || arrivedState === false ? 'Resend email' : 'Send verification email'

  return (
    <AuthLayout
      themeSource="app"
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
        <span className="au-badge au-badge--accent">
          <MailCheck className="w-7 h-7" strokeWidth={1.7} aria-hidden="true" />
        </span>

        <div className="au-inset mt-6 w-full">
          <div className="flex items-center justify-between gap-3">
            <span className="text-[12.5px] font-medium au-faint">Verifying</span>
            <span className="au-pill">
              <span className="au-pill__dot" aria-hidden="true" /> Pending
            </span>
          </div>
          <p className="mt-1 text-[15.5px] font-semibold au-strong break-all">{email || 'your email address'}</p>
        </div>

        {autoVerified ? (
          <p role="status" className="au-note au-note--success mt-4 w-full">
            <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
            Email verified — taking you to Campinity…
          </p>
        ) : (
          notice && (
            <p role={notice.tone === 'error' ? 'alert' : 'status'} className={`au-note au-note--${notice.tone} mt-4 w-full`}>
              {notice.text}
            </p>
          )
        )}

        <div className="mt-6 w-full space-y-3">
          <Button onClick={() => checkVerified()} loading={checking || autoVerified} disabled={sending}>
            I've verified my email
          </Button>
          <Button variant="secondary" onClick={handleSend} loading={sending} disabled={checking || secondsLeft > 0}>
            {secondsLeft > 0 ? `${sendLabel} in ${secondsLeft}s` : sendLabel}
          </Button>
        </div>

        <ul className="au-list mt-6 w-full">
          <li>Can't find it? Check your spam, junk or promotions folder.</li>
          {EMAIL_VERIFICATION_PROVIDER === 'firebase' && <li>It comes from noreply@campinity-app.firebaseapp.com.</li>}
          <li>{pollingDone ? 'Verified already? Tap “I’ve verified my email”.' : 'The link works on any device — this page continues by itself once you’ve verified.'}</li>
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
