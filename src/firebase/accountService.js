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
 * Real logout: signs out of Firebase Auth (this alone invalidates the
 * session everywhere ProtectedRoute checks it, since useAuthUser's
 * onSnapshot-backed listener reacts to the auth state change
 * immediately) and clears anything the app cached outside of React
 * state, such as recent searches.
 *
 * Phase 1 addition: on native, best-effort disable this device's push
 * registration BEFORE signOut(auth) — the devices subcollection rule
 * is owner-only (isOwner(uid) needs request.auth.uid to still equal
 * uid at write time), so this has to happen while still authenticated,
 * not after. Never blocks or fails logout itself: any error here is
 * swallowed, exactly like the existing localStorage cleanup above it.
 */
export async function logOut() {
  try {
    window.localStorage.removeItem('campinity:recentSearches')
  } catch {
    // Storage unavailable — not fatal, sign-out still proceeds.
  }
  if (Capacitor.isNativePlatform() && auth.currentUser) {
    try {
      await disableDevice(auth.currentUser.uid, getOrCreateDeviceId())
    } catch {
      // Never block logout on this — the device doc simply stays
      // enabled until the next successful disable/re-register.
    }
  }
  await signOut(auth)
}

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
    window.localStorage.removeItem('campinity:recentSearches')
    window.localStorage.removeItem('campinity:theme')
  } catch {
    // Storage unavailable — not fatal.
  }
  await signOut(auth).catch(() => {})
}
