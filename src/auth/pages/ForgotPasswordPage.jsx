import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft, MailCheck, TriangleAlert } from 'lucide-react'
import AuthLayout from '../components/AuthLayout.jsx'
import Button from '../components/Button.jsx'
import Input from '../components/Input.jsx'
import { useAuthForm } from '../hooks/useAuthForm.js'
import { validateForgotPasswordForm } from '../validation/authValidation.js'
import { sanitizeEmail } from '../utils/sanitize.js'
import { getAuthErrorMessage, logAuthErrorForDebug } from '../utils/authErrorMessages.js'
import { RESET_RESEND_COOLDOWN_SECONDS, requestPasswordReset } from '../../firebase/passwordResetService.js'

/**
 * Password reset with Firebase's built-in reset email
 * (passwordResetService.js). The link opens Firebase's hosted page to choose
 * a new password, then "Continue" returns to /login?reset=1.
 *
 * The confirmation never says whether an account exists for the address.
 */
export default function ForgotPasswordPage() {
  const emailRef = useRef(null)
  const [sentTo, setSentTo] = useState('')
  const [cooldownEnd, setCooldownEnd] = useState(0)
  const [now, setNow] = useState(Date.now())
  const [resending, setResending] = useState(false)
  const [resendNote, setResendNote] = useState(null)

  const { values, fieldError, handleChange, handleBlur, handleSubmit, isValid, isSubmitting, submitError } = useAuthForm({
    initialValues: { email: '' },
    sanitizers: { email: sanitizeEmail },
    validate: validateForgotPasswordForm
  })

  useEffect(() => {
    if (!sentTo) emailRef.current?.focus()
  }, [sentTo])

  useEffect(() => {
    if (cooldownEnd <= Date.now()) return undefined
    const t = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(t)
  }, [cooldownEnd])
  const secondsLeft = Math.max(0, Math.ceil((cooldownEnd - now) / 1000))

  const startCooldown = () => {
    setCooldownEnd(Date.now() + RESET_RESEND_COOLDOWN_SECONDS * 1000)
    setNow(Date.now())
  }

  const onSubmit = handleSubmit(async ({ email }) => {
    await requestPasswordReset(email)
    setSentTo(email)
    setResendNote(null)
    startCooldown()
  })

  const resend = async () => {
    if (resending || secondsLeft > 0) return
    setResending(true)
    setResendNote(null)
    try {
      await requestPasswordReset(sentTo)
      setResendNote({ tone: 'success', text: `We sent another link. Use the newest email — earlier links stop working.` })
      startCooldown()
    } catch (err) {
      logAuthErrorForDebug('ForgotPasswordPage.resend', err)
      if (err?.code === 'auth/too-many-requests') {
        setCooldownEnd(Date.now() + 300 * 1000)
        setNow(Date.now())
      }
      setResendNote({ tone: 'error', text: getAuthErrorMessage(err) })
    } finally {
      setResending(false)
    }
  }

  // Back to the form with the address kept, ready to correct.
  const useDifferentEmail = () => {
    setSentTo('')
    setResendNote(null)
  }

  const backToLogin = (
    <Link to="/login" className="au-link inline-flex items-center gap-1.5">
      <ArrowLeft className="w-4 h-4" aria-hidden="true" />
      Back to log in
    </Link>
  )

  if (sentTo) {
    return (
      <AuthLayout eyebrow="Reset password" title="Check your email" documentTitle="Check your email" footer={backToLogin}>
        <div className="flex flex-col items-center text-center" aria-live="polite">
          <span className="au-badge au-badge--accent">
            <MailCheck className="w-7 h-7" strokeWidth={1.7} aria-hidden="true" />
          </span>
          <p className="mt-5 text-[15px] leading-relaxed au-muted">
            If an account exists for <span className="au-strong font-semibold break-all">{sentTo}</span>, a link to reset your
            password is on its way.
          </p>

          {resendNote && (
            <p role={resendNote.tone === 'error' ? 'alert' : 'status'} className={`au-note au-note--${resendNote.tone} mt-5 w-full`}>
              {resendNote.text}
            </p>
          )}

          <ul className="au-list mt-6 w-full">
            <li>It comes from noreply@campinity-app.firebaseapp.com — check spam or promotions if you don’t see it.</li>
            <li>Open the link, choose a new password, then log in with it.</li>
            <li>Signed up with Google? The same link lets you set a password too.</li>
          </ul>

          <div className="mt-7 w-full space-y-3">
            <Button variant="secondary" onClick={resend} loading={resending} disabled={secondsLeft > 0}>
              {secondsLeft > 0 ? `Resend link in ${secondsLeft}s` : 'Resend link'}
            </Button>
            <button type="button" onClick={useDifferentEmail} className="au-link text-[14px]">
              Use a different email
            </button>
          </div>
        </div>
      </AuthLayout>
    )
  }

  return (
    <AuthLayout
      eyebrow="Reset password"
      title="Forgot your password?"
      subtitle="Enter the email you use for Campinity and we’ll send you a link to choose a new one."
      documentTitle="Reset your password"
      footer={backToLogin}
    >
      <form onSubmit={onSubmit} noValidate className="space-y-4">
        <Input
          ref={emailRef}
          id="forgot-email"
          label="Email"
          type="email"
          inputMode="email"
          autoComplete="email"
          autoCapitalize="none"
          spellCheck={false}
          enterKeyHint="send"
          placeholder="you@campus.edu"
          value={values.email}
          onChange={handleChange('email')}
          onBlur={handleBlur('email')}
          error={fieldError('email')}
          disabled={isSubmitting}
          required
        />

        {submitError && (
          <p role="alert" className="au-note au-note--error">
            <TriangleAlert className="w-4 h-4" aria-hidden="true" />
            <span>{submitError}</span>
          </p>
        )}

        <div className="pt-1">
          <Button type="submit" loading={isSubmitting} disabled={!isValid}>
            {isSubmitting ? 'Sending link…' : 'Send reset link'}
          </Button>
        </div>
      </form>
    </AuthLayout>
  )
}
