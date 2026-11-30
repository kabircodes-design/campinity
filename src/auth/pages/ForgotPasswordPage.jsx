import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { sendPasswordResetEmail } from 'firebase/auth'
import { Capacitor } from '@capacitor/core'
import { KeyRound, MailCheck } from 'lucide-react'
import AuthLayout from '../components/AuthLayout.jsx'
import AuthNotice from '../components/AuthNotice.jsx'
import Button from '../components/Button.jsx'
import Input from '../components/Input.jsx'
import { auth } from '../../firebase/firebase.js'
import { useAuthForm } from '../hooks/useAuthForm.js'
import { validateForgotPasswordForm } from '../validation/authValidation.js'
import { sanitizeEmail } from '../utils/sanitize.js'

const RESEND_COOLDOWN_SECONDS = 30

const CONTINUE_URL_ERRORS = new Set(['auth/unauthorized-continue-uri', 'auth/invalid-continue-uri', 'auth/missing-continue-uri'])

/**
 * Sends a real Firebase password-reset email. The link in that email opens
 * Firebase's own reset page (the project's configured action handler), where
 * the new password is set; the user then signs in here as usual.
 *
 * Whether an account exists is never revealed: "no such user" is treated as
 * sent, so this form can't be used to probe which emails are registered.
 */
export async function requestPasswordReset(email) {
  // After setting the new password, Firebase's page offers "Continue" back to
  // log in here (web only; the Android app's origin can't be opened from mail).
  const settings = Capacitor.isNativePlatform() ? undefined : { url: `${window.location.origin}/login`, handleCodeInApp: false }
  try {
    try {
      await sendPasswordResetEmail(auth, email, settings)
    } catch (err) {
      // A continue URL that isn't an authorized domain must never block the email itself.
      if (!settings || !CONTINUE_URL_ERRORS.has(err?.code)) throw err
      await sendPasswordResetEmail(auth, email)
    }
  } catch (err) {
    if (err?.code === 'auth/user-not-found') return
    throw err
  }
}

export default function ForgotPasswordPage() {
  const emailRef = useRef(null)
  const [editing, setEditing] = useState(false)
  const [cooldown, setCooldown] = useState(0)

  const { values, fieldError, handleChange, handleBlur, handleSubmit, isValid, isSubmitting, submitError, submitSuccess } =
    useAuthForm({
      initialValues: { email: '' },
      sanitizers: { email: sanitizeEmail },
      validate: validateForgotPasswordForm
    })

  useEffect(() => {
    emailRef.current?.focus()
  }, [editing])

  useEffect(() => {
    if (cooldown <= 0) return undefined
    const t = setTimeout(() => setCooldown((s) => s - 1), 1000)
    return () => clearTimeout(t)
  }, [cooldown])

  const onSubmit = handleSubmit(async ({ email }) => {
    await requestPasswordReset(email)
    setEditing(false)
    setCooldown(RESEND_COOLDOWN_SECONDS)
  })

  const showSent = submitSuccess && !editing

  return (
    <AuthLayout
      eyebrow="Reset password"
      title={showSent ? 'Check your inbox' : 'Forgot your password?'}
      subtitle={
        showSent
          ? 'Open the link in the email to choose a new password, then log in.'
          : "Enter the email you signed up with and we'll send you a reset link."
      }
      footer={
        <Link to="/login" className="au-link">
          Back to log in
        </Link>
      }
    >
      {showSent ? (
        <div className="text-center">
          <div className="au-icon-tile au-icon-tile--success mx-auto">
            <MailCheck className="w-7 h-7" strokeWidth={1.8} aria-hidden="true" />
          </div>
          <p className="mt-5 text-[14.5px] au-muted leading-relaxed" role="status">
            If an account exists for <span className="font-semibold au-strong break-all">{values.email}</span>, a reset
            link is on its way. It can take a minute — check spam or promotions too.
          </p>

          {submitError && (
            <AuthNotice tone="error" className="mt-5 text-left">
              {submitError}
            </AuthNotice>
          )}

          <div className="mt-6 space-y-3">
            <Button
              type="button"
              variant="secondary"
              loading={isSubmitting}
              disabled={cooldown > 0}
              onClick={() => onSubmit({ preventDefault() {} })}
            >
              {cooldown > 0 ? `Send again in ${cooldown}s` : 'Send the link again'}
            </Button>
            <button type="button" className="au-text-btn text-[13.5px]" onClick={() => setEditing(true)}>
              Use a different email
            </button>
          </div>
        </div>
      ) : (
        <form onSubmit={onSubmit} noValidate className="space-y-4">
          <div className="flex items-center gap-3 pb-1">
            <div className="au-icon-tile !w-10 !h-10 !rounded-xl flex-shrink-0">
              <KeyRound className="w-[18px] h-[18px]" strokeWidth={1.9} aria-hidden="true" />
            </div>
            <p className="text-[13px] au-muted leading-snug text-left">
              We&apos;ll email a secure link that lets you set a new password.
            </p>
          </div>

          <Input
            ref={emailRef}
            id="forgot-email"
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

          {submitError && <AuthNotice tone="error">{submitError}</AuthNotice>}

          <Button type="submit" loading={isSubmitting} disabled={!isValid}>
            Send reset link
          </Button>
        </form>
      )}
    </AuthLayout>
  )
}
