import {
  EmailAuthProvider,
  reauthenticateWithCredential,
  reauthenticateWithPopup,
  signOut,
  updatePassword
} from 'firebase/auth'
import { Capacitor } from '@capacitor/core'
import { auth, googleProvider } from './firebase.js'
import { disableDevice, getOrCreateDeviceId } from './deviceService.js'
import { clearAccountLocalData } from '../auth/utils/accountLocalData.js'
import { clearPrivateMediaCache } from '../media/privateMedia.jsx'
import { hardNavigate } from '../auth/utils/hardNavigate.js'

/**
 * Re-authenticates the current user with their password. Firebase
 * requires a "recent login" before allowing deleteUser() or
 * updatePassword() — this is what makes that requirement work correctly
 * instead of throwing auth/requires-recent-login.
 */
export async function reauthenticate(password) {
  const user = auth.currentUser
  if (!user || !user.email) {
    const err = new Error('Not signed in.')
    err.code = 'not-signed-in'
    throw err
  }

  const credential = EmailAuthProvider.credential(user.email, password)
  await reauthenticateWithCredential(user, credential)
}

/**
 * Real password change. Requires the current password (re-authenticates
 * first, then updates) — never silently succeeds without verifying the
 * user actually knows their current password.
 */
export async function changePassword(currentPassword, newPassword) {
  await reauthenticate(currentPassword)
  await updatePassword(auth.currentUser, newPassword)
}

/**
 * Ends the current account's session on this device WITHOUT navigating —
 * the single place every sign-out goes through (Phase 3, account isolation):
 *
 *  1. Release this device's push registration (native) while still signed in:
 *     the devices subcollection rule is owner-only, so it has to happen before
 *     signOut. Best effort — never blocks signing out. (The server also
 *     re-owns the token when the next account registers it: deviceOwnership.js.)
 *  2. Clear every account-scoped local/session key (drafts, searches, recent
 *     emojis, prompts, flags…) — accountLocalData.js keeps only device-level
 *     preferences.
 *  3. Drop in-memory short-lived media URLs minted for this account.
 *  4. Sign out of Firebase Auth.
 *
 * Callers that stay on the page use this directly (signing in a different
 * account from the login/signup pages); everything else uses logOut().
 */
export async function endSession() {
  const uid = auth.currentUser?.uid || null
  if (uid && Capacitor.isNativePlatform()) {
    try {
      await disableDevice(uid, getOrCreateDeviceId())
    } catch {
      // Never block sign-out on this (offline, record already gone, …).
    }
  }
  clearAccountLocalData()
  try {
    clearPrivateMediaCache()
  } catch {
    // not fatal
  }
  await signOut(auth)
}

/**
 * Full sign-out: endSession(), then a HARD reload to `to` (default /login),
 * so nothing from the previous account — mounted components, listeners,
 * in-flight requests, in-memory caches — survives into the next session.
 * `notice` travels as ?notice=… because a reload drops router state.
 * Used by every sign-out path: Settings, Security, "use a different email",
 * a forced sign-out after an email change, and account deletion.
 */
export async function logOut({ to = '/login', notice = '' } = {}) {
  await endSession()
  hardNavigate(notice ? `${to}${to.includes('?') ? '&' : '?'}notice=${encodeURIComponent(notice)}` : to)
}

export { hardNavigate }

/**
 * True when the account can confirm with a password (email/password
 * sign-in). Google-only accounts confirm with Google instead.
 */
export function accountUsesPassword(user = auth.currentUser) {
  return Boolean(user?.providerData?.some((p) => p.providerId === 'password'))
}

/** Fresh sign-in proof for sensitive actions (password, or Google for Google-only accounts). */
export async function confirmIdentity(password) {
  const user = auth.currentUser
  if (!user) {
    const err = new Error('Not signed in.')
    err.code = 'not-signed-in'
    throw err
  }
  if (accountUsesPassword(user)) await reauthenticate(password)
  else await reauthenticateWithPopup(user, googleProvider)
}

/**
 * Permanently deletes the signed-in account.
 *
 * The work happens on the server (Cloud Function deleteMyAccount, see
 * functions/functions/accountDeletion.js for the full deletion policy). The
 * old client-side cascade could never finish: one of its queries is not
 * allowed by the security rules, and it tried to delete other people's
 * messages. The server run is resumable — if it stops part-way it reports a
 * retryable error and the person, still signed in, can simply try again.
 */
export async function deleteAccount(password) {
  const user = auth.currentUser
  if (!user) {
    const err = new Error('Not signed in.')
    err.code = 'not-signed-in'
    throw err
  }

  // 1. Fresh sign-in proof (the server rejects sign-ins older than 5 minutes).
  await confirmIdentity(password)
  await user.getIdToken(true)

  // 2. Server-side deletion.
  const { getFunctions, httpsCallable } = await import('firebase/functions')
  try {
    await httpsCallable(getFunctions(), 'deleteMyAccount', { timeout: 540000 })({})
  } catch (err) {
    const e = new Error(err?.message || 'Could not delete your account. Please try again.')
    e.code = err?.details?.reason === 'requires-recent-login' ? 'requires-recent-login' : err?.code || 'unknown'
    e.retryable = Boolean(err?.details?.retryable) || e.code === 'functions/aborted'
    throw e
  }

  // 3. The Auth account no longer exists on the server; end the local session.
  try {
    // Account-scoped data, plus the theme choice (deleting the account also
    // resets this device to defaults, as before).
    window.localStorage.removeItem('campinity:theme')
  } catch {
    // Storage unavailable — not fatal.
  }
  // Same cleanup as every other sign-out (device release is a no-op once the
  // server deleted the record). The caller then hard-navigates (hardNavigate).
  await endSession().catch(() => {})
}
