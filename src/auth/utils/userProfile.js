import { doc, getDoc, getDocFromServer, serverTimestamp, setDoc } from 'firebase/firestore'
import { db } from '../../firebase/firebase'
import { buildSearchIndexFields } from '../../firebase/profileService.js'
import { isPresenceOnlyData } from '../../firebase/presenceService.js'

/** Fetches the Firestore profile doc for a user. Returns null if it doesn't exist yet. */
export async function getUserProfile(uid) {
  const snap = await getDoc(doc(db, 'users', uid))
  return snap.exists() ? snap.data() : null
}

/**
 * Creates the initial users/{uid} doc immediately after signup — before
 * the user has verified their email or completed onboarding. Role is
 * prepared for future admin/moderator tooling per the Firestore structure
 * spec, even though only "student" is assignable from this app today.
 */
export async function createInitialUserDoc(uid, email) {
  await setDoc(
    doc(db, 'users', uid),
    {
    uid,
    email: email || '',
    role: 'student',
    verifiedCampus: false,
    verificationMethod: '',
    verificationStatus: 'not_started',
    profileCompleted: false,
    createdAt: serverTimestamp()
  },
  { merge: true }
  ) 
}

/**
 * Merges new fields into an existing users/{uid} doc without touching
 * the rest. ROOT-CAUSE FIX: this is CreateProfilePage.jsx's actual
 * onboarding write path, and it never computed the lowercase
 * search-mirror fields (displayNameLower/courseLower/yearLower/etc.)
 * that searchStudents() (searchService.js) queries against — a brand
 * new signup was invisible to search-by-course/year/etc. until they
 * separately visited Edit Profile and its own write path
 * (updateUserProfile) lazily produced them. Now uses the exact same
 * shared helper updateUserProfile/createUserProfile already use, so
 * onboarding and editing stay consistent instead of two divergent
 * implementations of the same derived-field logic.
 */
export async function saveUserProfile(uid, data) {
  await setDoc(doc(db, 'users', uid), { ...data, ...buildSearchIndexFields(data) }, { merge: true })
}

/** Records the outcome of the campus verification step (email, ID card, or skip). */
export async function setCampusVerification(uid, { verifiedCampus, verificationMethod, verificationStatus }) {
  if (import.meta.env.DEV) {
    const previous = await getUserProfile(uid).catch(() => null)
    console.debug('[VERIFICATION DEBUG]', {
      operation: 'setCampusVerification',
      uid,
      previousVerifiedCampus: previous?.verifiedCampus ?? null,
      requestedVerifiedCampus: verifiedCampus,
      source: 'auth/utils/userProfile.js:setCampusVerification'
    })
  }
  await saveUserProfile(uid, { verifiedCampus, verificationMethod, verificationStatus })
}

/**
 * The signed-in user's OWN profile, for deciding where to send them right
 * after login, Google sign-in or email verification.
 *
 * Read from the server, never the local cache: right after sign-in the cached
 * users/{uid} can be a partial document holding only this device's own
 * pending write (the presence heartbeat's lastActiveAt), with no
 * profileCompleted or verificationStatus — routing on it sent a user whose
 * ID is pending to /campus-verification instead of /create-profile.
 *
 * Even a server read can briefly return that same heartbeat-only data (the
 * SDK serves this device's acknowledged write as the server copy until the
 * real document catches up), so such a result is re-read a few times. If the
 * server still has nothing more after that, it is what the server holds and
 * is returned as-is (same routing as before for such an account).
 *
 * Returns { profile, confirmed }. confirmed is false only when the server
 * can't be reached; callers must then not route on (or create) the profile —
 * see resolvePostAuthRoute() in ProtectedRoute.jsx. Other errors (e.g.
 * permission-denied) are thrown as before.
 */
const ROUTING_REREAD_DELAYS_MS = [250, 500, 1000]

export async function getOwnProfileForRouting(uid) {
  try {
    let data = null
    for (let attempt = 0; ; attempt++) {
      const snap = await getDocFromServer(doc(db, 'users', uid))
      data = snap.exists() ? snap.data() : null
      if (!isPresenceOnlyData(data) || attempt >= ROUTING_REREAD_DELAYS_MS.length) break
      await new Promise((resolve) => setTimeout(resolve, ROUTING_REREAD_DELAYS_MS[attempt]))
    }
    return { profile: data, confirmed: true }
  } catch (err) {
    if (err?.code !== 'unavailable') throw err
    return { profile: null, confirmed: false }
  }
}

/**
 * Ensures a users/{uid} doc exists for a Google sign-in (which skips the
 * normal email/password signup path where the doc is usually created
 * first). Returns the existing profile, or null for a brand-new doc —
 * resolveOnboardingRoute() in ProtectedRoute.jsx treats null the same as
 * a fresh "not_started" doc, so callers don't need to special-case it.
 *
 * The doc is only created when the SERVER confirms it's missing: creating it
 * merges verificationStatus/profileCompleted defaults, which must never
 * overwrite an existing account. If the server can't be reached it throws
 * (code 'unavailable') instead of guessing.
 */
export async function ensureUserDoc(user) {
  const { profile: existing, confirmed } = await getOwnProfileForRouting(user.uid)
  if (!confirmed) {
    throw Object.assign(new Error('We couldn’t reach Campinity to load your account. Check your connection and try again.'), { code: 'unavailable' })
  }
  if (!existing) {
    await createInitialUserDoc(user.uid, user.email)
    return null
  }
  return existing
}