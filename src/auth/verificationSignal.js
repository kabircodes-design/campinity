/**
 * "Email verified" hint between tabs of the same browser.
 *
 * When a verification link finishes in one tab, the tab still showing
 * "Verify your email" should continue at once instead of waiting for its
 * next check. This only says "re-check now": it carries no token or
 * secret, and it never grants access by itself — the receiving tab still
 * reloads the user and continues only if Firebase reports
 * emailVerified === true.
 *
 * BroadcastChannel where available; a storage event as the fallback (the
 * value is just a timestamp and is removed immediately).
 */
const CHANNEL = 'campinity-auth'
const STORAGE_KEY = 'campinity:emailVerifiedSignal'

export function announceEmailVerified() {
  try {
    if (typeof BroadcastChannel === 'function') {
      const channel = new BroadcastChannel(CHANNEL)
      channel.postMessage({ type: 'email-verified' })
      channel.close()
    }
  } catch {
    // Not supported: the storage event below still reaches other tabs.
  }
  try {
    window.localStorage.setItem(STORAGE_KEY, String(Date.now()))
    window.localStorage.removeItem(STORAGE_KEY)
  } catch {
    // Storage blocked: other tabs still notice on focus or their next check.
  }
}

/** Calls `onSignal` when another tab reports a finished verification. Returns an unsubscribe function. */
export function onEmailVerifiedElsewhere(onSignal) {
  let channel = null
  try {
    if (typeof BroadcastChannel === 'function') {
      channel = new BroadcastChannel(CHANNEL)
      channel.onmessage = (event) => {
        if (event?.data?.type === 'email-verified') onSignal()
      }
    }
  } catch {
    channel = null
  }
  const onStorage = (event) => {
    if (event.key === STORAGE_KEY && event.newValue) onSignal()
  }
  window.addEventListener('storage', onStorage)
  return () => {
    window.removeEventListener('storage', onStorage)
    try {
      channel?.close()
    } catch {
      // already closed
    }
  }
}
