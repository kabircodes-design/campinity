import { useEffect, useRef, useState } from 'react'
import { Capacitor } from '@capacitor/core'
import { Camera, CheckCircle2, Clock3, ImagePlus, Info, Loader2, RefreshCw, ShieldCheck, TriangleAlert, X } from 'lucide-react'
import { ACCEPT_ATTRIBUTE, CAMERA_ACCEPT_ATTRIBUTE, validateIdFile } from './idImage.js'
import { confirmPendingSubmission, getMyVerificationState, submitIdVerification } from './idVerificationService.js'
import { clearCapturedIdPhotos } from './captureCleanup.js'

/**
 * The ONE college-ID verification form, used by onboarding (variant "auth",
 * inside AuthLayout's .au styles) and the in-app Verify page (variant "app").
 * Shows the current state first — verified, under review, or the form — so
 * nobody is asked to upload the same ID twice.
 *
 * Props: uid, collegeId, variant, renderActions(state) for page-specific
 * buttons (e.g. onboarding's Continue), onStateChange(state).
 */
const STYLES = {
  auth: {
    text: 'au-muted',
    strong: 'au-strong',
    faint: 'au-faint',
    panel: 'au-subpanel',
    drop: 'border-[color:var(--au-input-line)] bg-[color:var(--au-input-bg)] hover:border-[color:var(--au-focus)]',
    tile: 'au-icon-tile',
    tileOk: 'au-icon-tile au-icon-tile--success',
    tileWait: 'au-icon-tile au-icon-tile--warn',
    primary: 'au-btn au-btn--primary',
    secondary: 'au-btn au-btn--secondary',
    error: 'au-notice au-notice--error',
    info: 'au-notice au-notice--info',
    track: 'bg-[color:var(--au-line-strong)]',
    bar: 'bg-[color:var(--au-focus)]'
  },
  app: {
    text: 'text-gray-500 dark:text-gray-400',
    strong: 'text-gray-900 dark:text-gray-50',
    faint: 'text-gray-400 dark:text-gray-500',
    panel: 'rounded-2xl border border-gray-100 dark:border-white/10',
    drop: 'border-gray-300 dark:border-white/15 bg-gray-50 dark:bg-white/5 hover:border-gray-400',
    tile: 'mx-auto w-12 h-12 rounded-full bg-blue-50 dark:bg-blue-500/15 text-blue-600 flex items-center justify-center',
    tileOk: 'mx-auto w-12 h-12 rounded-full bg-emerald-50 dark:bg-emerald-500/15 text-emerald-600 flex items-center justify-center',
    tileWait: 'mx-auto w-12 h-12 rounded-full bg-amber-50 dark:bg-amber-500/15 text-amber-600 flex items-center justify-center',
    primary: 'w-full inline-flex items-center justify-center gap-2 rounded-full bg-blue-600 text-white text-sm font-semibold py-3 hover:bg-blue-700 disabled:opacity-50 transition-all duration-300',
    secondary: 'w-full inline-flex items-center justify-center gap-2 rounded-full border border-gray-200 dark:border-white/15 text-sm font-semibold py-3 text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-white/5 disabled:opacity-50 transition-all duration-300',
    error: 'flex items-start gap-2 rounded-xl bg-red-50 border border-red-200 text-red-600 dark:bg-red-500/10 dark:border-red-500/30 dark:text-red-400 text-[13px] px-4 py-3',
    info: 'flex items-start gap-2 rounded-xl bg-blue-50 border border-blue-100 text-blue-700 dark:bg-blue-500/10 dark:border-blue-500/20 dark:text-blue-300 text-[13px] px-4 py-3',
    track: 'bg-gray-100 dark:bg-white/10',
    bar: 'bg-blue-600'
  }
}

/**
 * "Take a photo" opens the rear camera directly through a file input with
 * capture="environment": in the Android app, Capacitor's WebView client turns
 * that into the system camera (CAMERA permission + FileProvider are already
 * declared); mobile browsers do the same. It's shown only where that works —
 * the native app, or a touch-first browser — and desktop keeps the one
 * gallery/file option. Camera photos go through the same pick() → validation
 * → compression → upload path as gallery photos.
 */
function canCaptureDirectly() {
  try {
    if (Capacitor.isNativePlatform()) return true
    return typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches
  } catch {
    return false
  }
}

const fmtDate = (t) => (t?.toDate ? t.toDate().toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : null)

export default function IdVerificationForm({ uid, collegeId = null, variant = 'app', renderActions, onStateChange }) {
  const s = STYLES[variant] || STYLES.app
  const [phase, setPhase] = useState('loading') // loading | load-error | verified | pending | form | uploading
  const [state, setState] = useState(null)
  const [file, setFile] = useState(null)
  const [preview, setPreview] = useState('')
  const [error, setError] = useState('')
  const [progress, setProgress] = useState(0)
  const [justSubmitted, setJustSubmitted] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const taskRef = useRef(null)
  const mounted = useRef(true)
  const inputRef = useRef(null)
  const cameraRef = useRef(null)
  const [canCapture] = useState(canCaptureDirectly)
  const [cameraNote, setCameraNote] = useState('')
  // The photo is uploaded but the request wasn't confirmed (connection
  // dropped): wait for it instead of offering a second upload.
  const [awaiting, setAwaiting] = useState('')
  const [checking, setChecking] = useState(false)

  const markSubmitted = (requestId, fresh) => {
    setAwaiting('')
    setJustSubmitted(fresh)
    setState((st) => ({ ...(st || {}), pending: { id: requestId, createdAt: null } }))
    setPhase('pending')
    clearCapturedIdPhotos() // the photo is on the server now; remove the phone copy
  }

  const checkAgain = async () => {
    if (checking || !uid) return
    setChecking(true)
    try {
      const r = await confirmPendingSubmission(uid)
      if (!mounted.current) return
      if (r.status === 'confirmed') markSubmitted(r.requestId, true)
      else if (r.status === 'missing') {
        setAwaiting('')
        setError('We couldn’t confirm your submission. Please submit your ID again.')
      }
    } finally {
      if (mounted.current) setChecking(false)
    }
  }

  // Re-check by itself when the connection comes back, and every 15 s.
  useEffect(() => {
    if (!awaiting) return undefined
    const onOnline = () => checkAgain()
    window.addEventListener('online', onOnline)
    const t = window.setInterval(checkAgain, 15000)
    return () => {
      window.removeEventListener('online', onOnline)
      window.clearInterval(t)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [awaiting])

  // The camera closed without a photo: the user backed out, or camera
  // permission was denied (Android reports both the same way). Never an
  // error — the gallery option is right there.
  useEffect(() => {
    const el = cameraRef.current
    if (!el) return undefined
    const onCancel = () =>
      setCameraNote('No photo was taken. If the camera didn’t open, allow camera access for Campinity in your phone’s settings — or choose a photo from your gallery instead.')
    el.addEventListener('cancel', onCancel)
    return () => el.removeEventListener('cancel', onCancel)
  })

  // Set on every mount (React StrictMode mounts, unmounts and mounts again in
  // development — a guard only cleared on unmount would stay false forever).
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  useEffect(() => () => preview && URL.revokeObjectURL(preview), [preview])

  useEffect(() => {
    if (!uid) return
    let cancelled = false
    setPhase('loading')
    getMyVerificationState(uid)
      .then((st) => {
        if (cancelled) return
        setState(st)
        setPhase(st.verified ? 'verified' : st.pending ? 'pending' : 'form')
      })
      .catch(() => !cancelled && setPhase('load-error'))
    return () => {
      cancelled = true
    }
  }, [uid, attempt])

  useEffect(() => {
    onStateChange?.({ phase, ...state, justSubmitted })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, state, justSubmitted])

  const pick = (e) => {
    const f = e.target.files?.[0] || null
    e.target.value = ''
    setError('')
    setCameraNote('')
    if (!f) return
    const problem = validateIdFile(f)
    if (problem) {
      setFile(null)
      setPreview('')
      setError(problem)
      return
    }
    setFile(f)
    try {
      setPreview(URL.createObjectURL(f))
    } catch {
      setPreview('')
    }
  }

  const submit = async (e) => {
    e?.preventDefault?.()
    if (!file || phase === 'uploading') return
    setError('')
    setProgress(0)
    setPhase('uploading')
    try {
      const res = await submitIdVerification({
        uid,
        collegeId,
        file,
        onProgress: (p) => mounted.current && setProgress(p),
        onTask: (t) => (taskRef.current = t)
      })
      if (!mounted.current) return
      markSubmitted(res.requestId, !res.alreadyPending)
    } catch (err) {
      if (!mounted.current) return
      if (err?.code === 'already-verified') {
        setPhase('verified')
        return
      }
      if (err?.code === 'unconfirmed') {
        setAwaiting(err.message)
        setPhase('form')
        return
      }
      setError(err?.message || 'We couldn’t submit your ID. Please try again.')
      setPhase('form')
    } finally {
      taskRef.current = null
    }
  }

  const cancel = () => taskRef.current?.cancel?.()
  const actions = renderActions?.({ phase, ...state, justSubmitted })

  if (phase === 'loading') {
    return (
      <div className="flex justify-center py-10" role="status" aria-label="Loading">
        <Loader2 className={`w-6 h-6 animate-spin motion-reduce:animate-none ${s.faint}`} aria-hidden="true" />
      </div>
    )
  }

  if (phase === 'load-error') {
    return (
      <div className="space-y-4">
        <p role="alert" className={s.error}>
          <TriangleAlert className="w-4 h-4 mt-0.5 flex-shrink-0" aria-hidden="true" />
          <span>We couldn’t check your verification status. Check your connection and try again.</span>
        </p>
        <button type="button" className={s.secondary} onClick={() => setAttempt((n) => n + 1)}>
          <RefreshCw className="w-4 h-4" aria-hidden="true" /> Try again
        </button>
        {actions}
      </div>
    )
  }

  if (phase === 'verified') {
    return (
      <div className="text-center space-y-4" data-verification-state="verified">
        <div className={variant === 'auth' ? `${s.tileOk} mx-auto` : s.tileOk}>
          <ShieldCheck className="w-6 h-6" aria-hidden="true" />
        </div>
        <div>
          <p className={`text-[15px] font-semibold ${s.strong}`}>You’re already verified</p>
          <p className={`mt-1 text-sm ${s.text}`}>Your account has the Campus Verified badge.</p>
        </div>
        {actions}
      </div>
    )
  }

  if (phase === 'pending') {
    const when = fmtDate(state?.pending?.createdAt)
    return (
      <div className="text-center space-y-4" data-verification-state="pending" role="status">
        <div className={variant === 'auth' ? `${justSubmitted ? s.tileOk : s.tileWait} mx-auto` : justSubmitted ? s.tileOk : s.tileWait}>
          {justSubmitted ? <CheckCircle2 className="w-6 h-6" aria-hidden="true" /> : <Clock3 className="w-6 h-6" aria-hidden="true" />}
        </div>
        <div>
          <p className={`text-[15px] font-semibold ${s.strong}`}>{justSubmitted ? 'ID submitted for review' : 'Your ID is under review'}</p>
          <p className={`mt-1 text-sm leading-relaxed ${s.text}`}>
            {when ? `Submitted on ${when}. ` : ''}The Campinity team reviews every ID by hand — it isn’t automatic. You don’t need to upload it again; the
            Campus Verified badge appears on your profile once it’s approved.
          </p>
        </div>
        {actions}
      </div>
    )
  }

  const uploading = phase === 'uploading'
  return (
    <form onSubmit={submit} className="space-y-4" noValidate data-verification-state={uploading ? 'uploading' : 'form'}>
      <p className={`text-sm leading-relaxed ${s.text}`}>
        Upload a clear photo of your college or student ID card. The Campinity team reviews every ID by hand — it isn’t an automatic check. Your
        photo is private: only you and the reviewers can see it.
      </p>

      {state?.lastRejected && !state?.pending && (
        <p className={s.info} role="note">
          <TriangleAlert className="w-4 h-4 mt-0.5 flex-shrink-0" aria-hidden="true" />
          <span>Your previous ID wasn’t approved. Please submit a clear, uncropped photo of your current college ID.</span>
        </p>
      )}

      <div>
        <label htmlFor="id-photo" className={`flex items-center gap-3 rounded-2xl border border-dashed px-4 py-4 cursor-pointer transition-colors duration-200 ${s.drop} ${uploading ? 'pointer-events-none opacity-70' : ''}`}>
          {preview ? (
            <img src={preview} alt="Selected ID photo" className="w-16 h-16 rounded-xl object-cover flex-shrink-0" />
          ) : (
            <span className={`w-16 h-16 rounded-xl flex items-center justify-center flex-shrink-0 ${variant === 'auth' ? 'bg-[color:var(--au-tile-bg)] text-[color:var(--au-tile-fg)]' : 'bg-white dark:bg-white/5 text-gray-400'}`}>
              <ImagePlus className="w-6 h-6" aria-hidden="true" />
            </span>
          )}
          <span className="min-w-0">
            <span className={`block text-sm font-semibold ${s.strong}`}>{file ? 'Change photo' : 'Choose a photo of your ID'}</span>
            <span className={`block text-[12.5px] truncate ${s.faint}`}>{file ? `${file.name} · ${(file.size / (1024 * 1024)).toFixed(1)} MB` : 'JPG, PNG or WebP · from your gallery'}</span>
          </span>
        </label>
        <input ref={inputRef} id="id-photo" type="file" accept={ACCEPT_ATTRIBUTE} onChange={pick} disabled={uploading} className="sr-only" />
      </div>

      {canCapture && (
        <div>
          <label htmlFor="id-camera" className={`${s.secondary} cursor-pointer ${uploading ? 'pointer-events-none opacity-50' : ''}`}>
            <Camera className="w-4 h-4" aria-hidden="true" /> Take a photo
          </label>
          <input ref={cameraRef} id="id-camera" type="file" accept={CAMERA_ACCEPT_ATTRIBUTE} capture="environment" onChange={pick} disabled={uploading} className="sr-only" />
        </div>
      )}

      {cameraNote && !error && (
        <p className={s.info} role="status">
          <Info className="w-4 h-4 mt-0.5 flex-shrink-0" aria-hidden="true" />
          <span>{cameraNote}</span>
        </p>
      )}

      {uploading && (
        <div role="status" aria-live="polite" className="space-y-2">
          <div className={`h-1.5 rounded-full overflow-hidden ${s.track}`}>
            <div className={`h-full rounded-full transition-[width] duration-200 ${s.bar}`} style={{ width: `${Math.round(progress * 100)}%` }} />
          </div>
          <p className={`text-[12.5px] ${s.faint}`}>{progress < 1 ? `Uploading… ${Math.round(progress * 100)}%` : 'Submitting for review…'}</p>
        </div>
      )}

      {error && (
        <p role="alert" className={s.error}>
          <TriangleAlert className="w-4 h-4 mt-0.5 flex-shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </p>
      )}

      {awaiting && (
        <div className="space-y-3" data-verification-awaiting="">
          <p className={s.info} role="status">
            <Clock3 className="w-4 h-4 mt-0.5 flex-shrink-0" aria-hidden="true" />
            <span>{awaiting}</span>
          </p>
          <button type="button" className={s.secondary} onClick={checkAgain} disabled={checking}>
            {checking ? <Loader2 className="w-4 h-4 animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <RefreshCw className="w-4 h-4" aria-hidden="true" />}
            {checking ? 'Checking…' : 'Check again'}
          </button>
        </div>
      )}

      <button type="submit" className={s.primary} disabled={!file || uploading || Boolean(awaiting)} aria-busy={uploading}>
        {uploading ? <Loader2 className="w-4 h-4 animate-spin motion-reduce:animate-none" aria-hidden="true" /> : null}
        {uploading ? 'Submitting…' : 'Submit for review'}
      </button>
      {uploading && progress < 1 && (
        <button type="button" onClick={cancel} className={s.secondary}>
          <X className="w-4 h-4" aria-hidden="true" /> Cancel upload
        </button>
      )}
      {actions}
    </form>
  )
}
