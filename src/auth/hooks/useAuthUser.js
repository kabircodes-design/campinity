import { useEffect, useState } from 'react'
import { onAuthStateChanged } from 'firebase/auth'
import { doc, onSnapshot } from 'firebase/firestore'
import { auth, db } from '../../firebase/firebase.js'
import { HEARTBEAT_INTERVAL_MS, touchPresence } from '../../firebase/presenceService.js'
import { primeAuthorCache } from '../../hooks/useAuthorEnrichment.js'
import { syncAccountLocalData } from '../utils/accountLocalData.js'

// Safety-net ceiling for profileSettled (see below) — bounds how long a
// genuinely offline cold start with no cached profile data can hold the
// Android startup gate before proceeding anyway. Verified on a real
// device that the real server snapshot normally lands in well under a
// second (~350ms after the phantom cache snapshot), so this never
// engages for a connected user — it only exists so a user with zero
// connectivity on first launch doesn't get stuck forever.
// Raised from 4 s: it now ends in a visible "couldn't load your account"
// screen with retry (not a silent guess from partial cached data), so slow
// mobile networks get more time before seeing it. Recovery is automatic
// when the server snapshot arrives.
const PROFILE_SETTLE_TIMEOUT_MS = 8000
// Listener errors retried (0.5 s, 1 s, 2 s) before the profile is unavailable.
const PROFILE_LISTENER_RETRIES = 3

/**
 * Provides { user, profile, loading, profileSettled, profileUnavailable }
 * for the currently signed-in user.
 *
 * profile is kept live via a Firestore onSnapshot() listener on
 * users/{uid} — NOT a one-time getDoc(). This is deliberate: onboarding
 * is a sequence of Firestore writes (Campus Verification's Skip, then
 * later Create Profile's save) with no Firebase Auth state change
 * between them. A one-time read tied to onAuthStateChanged only ever
 * sees whatever had landed in Firestore at the exact moment a given
 * ProtectedRoute/useAuthUser instance happened to mount — any instance
 * still alive from before a later write has no way to learn about it.
 * onSnapshot removes that dependency entirely: every mounted consumer
 * receives every write to its own profile document in real time,
 * regardless of mount timing, auth events, or how many onboarding steps
 * have run in the same SPA session.
 *
 * profileSettled is additive — loading/user/profile's existing timing
 * and behavior for every current consumer (ProtectedRoute, PublicRoute)
 * are completely unchanged. It exists specifically for the Android
 * startup race: confirmed via real-device logcat (adb, console.log
 * timestamps correlated with network requests for each lazy route
 * chunk) that on a fresh cold start, Firestore's SDK always delivers
 * onSnapshot's FIRST callback from its own local, in-memory cache —
 * which starts genuinely empty on a fresh process (this app has no
 * persistent IndexedDB Firestore cache enabled) — before the real
 * server round-trip lands. That first callback reports snap.exists() as
 * false purely because nothing has been fetched yet, not because the
 * document is actually missing; using it to decide a redirect is wrong.
 * The real, correct data arrives ~300-500ms later in the same callback,
 * marked snap.metadata.fromCache === false. profileSettled only becomes
 * true once a non-cache snapshot has been seen (or there's no signed-in
 * user at all).
 *
 * The cached first snapshot isn't always empty: on the web it is often a
 * PARTIAL document holding only what this device just wrote locally (the
 * presence heartbeat's lastActiveAt merge), with no profileCompleted or
 * verificationStatus — traced 2026-12-01: route decision made 4 ms after
 * that snapshot, the real profile arriving ~330 ms later. So every
 * profile-dependent routing decision (ProtectedRoute, RootRoute) waits for
 * profileSettled. If the server copy can't be confirmed (listener errors
 * after retries, or nothing within PROFILE_SETTLE_TIMEOUT_MS),
 * profileUnavailable is true and the guard shows a retry screen instead of
 * guessing; it clears by itself when a server snapshot arrives.
 */
export function useAuthUser() {
  const [user, setUser] = useState(null)
  // The profile is stored WITH the uid it belongs to, so a previous
  // account's document can never be returned for a newly signed-in user.
  const [profileState, setProfileState] = useState({ uid: null, data: null })
  const [loading, setLoading] = useState(true)
  const [profileSettled, setProfileSettled] = useState(false)
  // True when the server copy of the profile could not be confirmed (listener
  // kept failing, or no server snapshot within PROFILE_SETTLE_TIMEOUT_MS).
  // Cleared automatically as soon as a server snapshot arrives.
  const [profileUnavailable, setProfileUnavailable] = useState(false)

  useEffect(() => {
    let unsubscribeProfile = null
    let settleTimeout = null
    let retryTimer = null
    let generation = 0

    const unsubscribeAuth = onAuthStateChanged(auth, (firebaseUser) => {
      // Before anything renders for this user: drop the previous account's
      // local drafts/search history/flags (sign-out or a different account).
      const nextUid = firebaseUser?.uid || null
      syncAccountLocalData(nextUid)
      setUser(firebaseUser)
      setProfileState((prev) => (prev.uid === nextUid ? prev : { uid: nextUid, data: null }))
      setProfileUnavailable(false)

      // Tear down any listener bound to the previous user's document
      // before attaching a new one (or none, on sign-out).
      if (unsubscribeProfile) {
        unsubscribeProfile()
        unsubscribeProfile = null
      }
      if (settleTimeout) {
        window.clearTimeout(settleTimeout)
        settleTimeout = null
      }
      if (retryTimer) {
        window.clearTimeout(retryTimer)
        retryTimer = null
      }
      const current = ++generation

      if (!firebaseUser) {
        setProfileState({ uid: null, data: null })
        setLoading(false)
        setProfileSettled(true)
        return
      }

      // Not settled until the SERVER copy is seen. The first snapshot on a
      // cold start is usually a partial local copy (e.g. only the presence
      // heartbeat's lastActiveAt merge), which must never drive routing.
      setProfileSettled(false)
      settleTimeout = window.setTimeout(() => {
        if (current !== generation) return
        setProfileUnavailable(true)
        setLoading(false)
      }, PROFILE_SETTLE_TIMEOUT_MS)

      const subscribe = (attempt) => {
        unsubscribeProfile = onSnapshot(
          doc(db, 'users', firebaseUser.uid),
          (snap) => {
            if (current !== generation) return
            const data = snap.exists() ? snap.data() : null
            setProfileState({ uid: firebaseUser.uid, data })
            setLoading(false)
            if (!snap.metadata.fromCache) {
              setProfileSettled(true)
              setProfileUnavailable(false)
              if (settleTimeout) {
                window.clearTimeout(settleTimeout)
                settleTimeout = null
              }
            }
          // Keeps useAuthorEnrichment.js's shared post/comment-author
          // cache honest for the CURRENT user specifically — see
          // primeAuthorCache's own comment for why this is the one uid
          // this listener can safely push live, without needing a
          // listener per author. Fixes "I changed my photo and my
          // profile/sidebar updated, but my own posts/comments still
          // show the old one until I hard-refresh."
            primeAuthorCache(firebaseUser.uid, data)
          },
          () => {
            if (current !== generation) return
            // A listener error (network blip, transient backend error) is
            // retried with backoff before the profile is declared
            // unavailable — never silently treated as "no profile".
            if (attempt < PROFILE_LISTENER_RETRIES) {
              retryTimer = window.setTimeout(() => {
                if (current === generation) subscribe(attempt + 1)
              }, 500 * 2 ** attempt)
              return
            }
            if (settleTimeout) {
              window.clearTimeout(settleTimeout)
              settleTimeout = null
            }
            setProfileUnavailable(true)
            setLoading(false)
          }
        )
      }
      subscribe(0)
    })

    return () => {
      generation++
      unsubscribeAuth()
      if (unsubscribeProfile) unsubscribeProfile()
      if (settleTimeout) window.clearTimeout(settleTimeout)
      if (retryTimer) window.clearTimeout(retryTimer)
    }
  }, [])

  const profile = user && profileState.uid === user.uid ? profileState.data : null

  // Presence heartbeat — see presenceService.js for the honest scope of
  // what this can and can't guarantee. Runs once at mount (so "Online"
  // is accurate immediately, not just after the first interval tick)
  // and every HEARTBEAT_INTERVAL_MS while a user is signed in and this
  // hook (i.e. any protected route) is mounted; only while the tab is
  // actually visible, so a backgrounded tab doesn't keep writing.
  //
  // It starts only once the SERVER profile is confirmed (profileSettled).
  // The heartbeat is a merge write to users/{uid}; right after sign-in the
  // SDK can briefly serve this device's own acknowledged write
  // ({ lastActiveAt } alone) as if it were the server document, so a
  // routing read in that window (login, Google sign-in, the guards) saw an
  // "empty" profile — traced 2026-12-01: a pending user sent to
  // /campus-verification instead of /create-profile.
  useEffect(() => {
    if (!user?.uid || !profileSettled) return undefined

    touchPresence(user.uid)
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') touchPresence(user.uid)
    }, HEARTBEAT_INTERVAL_MS)

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') touchPresence(user.uid)
    }
    document.addEventListener('visibilitychange', handleVisibility)

    return () => {
      window.clearInterval(interval)
      document.removeEventListener('visibilitychange', handleVisibility)
    }
  }, [user?.uid, profileSettled])

  return { user, profile, loading, profileSettled, profileUnavailable: Boolean(user) && profileUnavailable && !profileSettled }
}