/**
 * Password reset — Firebase Authentication's built-in reset email
 * (`sendPasswordResetEmail`), the same mechanism and default sender
 * (noreply@<project>.firebaseapp.com) as the built-in email verification in
 * emailVerificationService.js. No other provider, domain or template change.
 *
 * The link opens Firebase's hosted page, where the user picks a new
 * password; its "Continue" button returns to /login?reset=1.
 *
 * The result never says whether an account exists for the address (no
 * account enumeration): an unknown address resolves exactly like a known one.
 */
import { sendPasswordResetEmail } from 'firebase/auth'
import { Capacitor } from '@capacitor/core'
import { auth } from './firebase.js'

export const RESET_RESEND_COOLDOWN_SECONDS = 60

// Same public URL the verification flow uses inside the Android app, whose
// WebView origin (https://localhost) can't be opened from a mail app.
const PUBLIC_APP_URL = (import.meta.env.VITE_PUBLIC_APP_URL || 'https://campinity-app.vercel.app').replace(/\/+$/, '')

export function passwordResetContinueUrl() {
  const base = Capacitor.isNativePlatform() || typeof window === 'undefined' ? PUBLIC_APP_URL : window.location.origin
  return `${base}/login?reset=1`
}

const CONTINUE_URL_ERRORS = new Set(['auth/unauthorized-continue-uri', 'auth/invalid-continue-uri', 'auth/missing-continue-uri'])
const NO_ACCOUNT = 'auth/user-not-found'

/**
 * Asks Firebase to email a password-reset link to `email`.
 * Resolves { ok: true } whether or not an account exists. Throws a
 * FirebaseError for real failures (auth/invalid-email,
 * auth/too-many-requests, auth/network-request-failed, …).
 */
export async function requestPasswordReset(email) {
  try {
    await sendPasswordResetEmail(auth, email, { url: passwordResetContinueUrl(), handleCodeInApp: false })
  } catch (err) {
    if (err?.code === NO_ACCOUNT) return { ok: true }
    // A continue URL that isn't an authorized domain must never block the email itself.
    if (!CONTINUE_URL_ERRORS.has(err?.code)) throw err
    try {
      await sendPasswordResetEmail(auth, email)
    } catch (retryErr) {
      if (retryErr?.code === NO_ACCOUNT) return { ok: true }
      throw retryErr
    }
  }
  return { ok: true }
}
