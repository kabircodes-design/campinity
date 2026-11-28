import { useEffect, useState } from 'react'
import { onAuthStateChanged } from 'firebase/auth'
import { doc, onSnapshot } from 'firebase/firestore'
import { auth, db } from '../../firebase/firebase.js'
import { HEARTBEAT_INTERVAL_MS, touchPresence } from '../../firebase/presenceService.js'
import { primeAuthorCache } from '../../hooks/useAuthorEnrichment.js'
import { syncAccountLocalData } from '../utils/accountLocalData.js'
import { normalizeUserDoc } from '../../identity/identity.js'
import { hardNavigate } from '../utils/hardNavigate.js'

// Safety-net ceiling for profileSettled (see below) — bounds how long a
// genuinely offline cold start with no cached profile data can hold the
// Android startup gate before proceeding anyway. Verified on a real
// device that the real server snapshot normally lands in well under a
// second (~350ms after the phantom cache snapshot), so this never
// engages for a connected user — it only exists so a user with zero
// connectivity on first launch doesn't get stuck forever.
const PROFILE_SETTLE_TIMEOUT_MS = 4000
// Profile-listener retries after an error (400ms, 800ms, 1.6s, 3.2s).
const PROFILE_LISTENER_RETRIES = 4

/**
 * Provides { user, profile, loading, profileSettled } for the currently
 * signed-in user.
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
 * user at all, or the safety-net timeout above elapses).
 */
export function useAuthUser() {
  const [user, setUser] = useState(null)
  // Phase 3 (account isolation): the profile is stored WITH the uid it belongs
  // to and only exposed when that uid is the signed-in user's. A direct A → B
  // switch therefore can never show A's profile while B is signed in — not
  // even while B's listener is retrying after an error.
  const [profileState, setProfileState] = useState({ uid: null, data: null })
  const [loading, setLoading] = useState(true)
  const [profileSettled, setProfileSettled] = useState(false)
  // True when the profile could NOT be reached (no server answer before the
  // safety net, or the listener gave up) — as opposed to the server saying
  // the document doesn't exist (a genuinely new user). Found on a Galaxy
  // A15: with the backend unreachable on a cold start, a fully onboarded
  // student was routed into Campus Verification; routes now show a
  // "can't reach Campinity" state instead and continue on their own.
  const [profileUnavailable, setProfileUnavailable] = useState(false)

  useEffect(() => {
    let unsubscribeProfile = null
    let settleTimeout = null
    let retryTimer = null
    let authGeneration = 0
    let lastUid = null

    const unsubscribeAuth = onAuthStateChanged(auth, (firebaseUser) => {
      const nextUid = firebaseUser?.uid || null
      // A DIRECT switch from one signed-in account to another inside a running
      // page (e.g. another tab signed in as someone else — Firebase shares the
      // session across tabs). Every in-app sign-in/sign-out path signs out first
      // and reloads itself; this catches everything else: reload so nothing of
      // the previous account survives in memory. /home routes any auth state
      // to the right screen (login, verify-email, onboarding, home).
      if (lastUid && nextUid && nextUid !== lastUid) hardNavigate('/home')
      lastUid = nextUid
      // Before anything renders for this user: drop the previous account's
      // local drafts/search history/flags (sign-out or a different account).
      syncAccountLocalData(nextUid)
      setUser(firebaseUser)
      // Never carry a profile across accounts.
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
      authGeneration++

      if (!firebaseUser) {
        setProfileState({ uid: null, data: null })
        setLoading(false)
        setProfileSettled(true)
        return
      }

      setProfileSettled(false)
      settleTimeout = window.setTimeout(() => {
        // No server snapshot yet (cleared on the first one): unreachable, not "missing".
        setProfileUnavailable(true)
        setProfileSettled(true)
      }, PROFILE_SETTLE_TIMEOUT_MS)

      const generation = ++authGeneration
      const subscribeProfile = (attempt) => {
      unsubscribeProfile = onSnapshot(
        doc(db, 'users', firebaseUser.uid),
        (snap) => {
          // A late callback from a listener that belonged to a previous account
          // (or a superseded retry) must never write into this account's state.
          if (generation !== authGeneration) return
          // normalizeUserDoc: onboarding stores the name as `fullName`; every
          // screen reads `displayName` (root cause of the "Student" label).
          const data = snap.exists() ? normalizeUserDoc(snap.data()) : null
          setProfileState({ uid: firebaseUser.uid, data })
          setLoading(false)
          if (!snap.metadata.fromCache) {
            setProfileUnavailable(false)
            setProfileSettled(true)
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
        (err) => {
          // A listener that errors is dead for good. Right after sign-in the
          // first attempt can fail transiently (e.g. Firestore hasn't got the
          // new auth token yet); giving up here left profile = null, which
          // routed fully onboarded accounts into Campus Verification until a
          // reload. Retry a few times with backoff before giving up.
          if (generation !== authGeneration) return
          if (attempt < PROFILE_LISTENER_RETRIES) {
            console.warn('[auth] profile listener failed, retrying', err?.code || err)
            // Don't let the offline safety-net "settle" with a null profile
            // mid-retry; the final failure below settles it instead.
            if (settleTimeout) {
              window.clearTimeout(settleTimeout)
              settleTimeout = null
            }
            retryTimer = window.setTimeout(() => {
              if (generation === authGeneration) subscribeProfile(attempt + 1)
            }, 400 * 2 ** attempt)
            return
          }
          setProfileState({ uid: firebaseUser.uid, data: null })
          setLoading(false)
          setProfileUnavailable(true)
          setProfileSettled(true)
        }
      )
      }
      subscribeProfile(0)
    })

    return () => {
      authGeneration++
      unsubscribeAuth()
      if (unsubscribeProfile) unsubscribeProfile()
      if (settleTimeout) window.clearTimeout(settleTimeout)
      if (retryTimer) window.clearTimeout(retryTimer)
    }
  }, [])

  // Presence heartbeat — see presenceService.js for the honest scope of
  // what this can and can't guarantee. Runs once at mount (so "Online"
  // is accurate immediately, not just after the first interval tick)
  // and every HEARTBEAT_INTERVAL_MS while a user is signed in and this
  // hook (i.e. any protected route) is mounted; only while the tab is
  // actually visible, so a backgrounded tab doesn't keep writing.
  //
  // "Show activity status" (users.activityStatusVisible, absent = on):
  // while it's off, no heartbeat is written at all, so nothing about the
  // user's activity reaches Firestore. Waits for the profile to settle so
  // a user who turned it off never gets one stray write at startup.
  const profile = user && profileState.uid === user.uid ? profileState.data : null
  // Only once the REAL profile is known: while it is unreachable (offline
  // cold start) the preference is unknown, so no heartbeat at all — that
  // write was also the partial users/{uid} doc that re-routed an onboarded
  // student into Campus Verification on a Galaxy A15.
  const showActivity = profileSettled && !profileUnavailable ? profile?.activityStatusVisible !== false : null
  useEffect(() => {
    if (!user?.uid || showActivity !== true) return undefined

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
  }, [user?.uid, showActivity])

  // Unavailable = no server answer yet. A cached/partial doc (e.g. a queued
  // local write) is not a profile; only a cached COMPLETED profile may proceed.
  return { user, profile, loading, profileSettled, profileUnavailable: Boolean(user) && profileUnavailable && !profile?.profileCompleted }
}