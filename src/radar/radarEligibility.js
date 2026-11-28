/**
 * Phase 4A (decision D5): who may take part in Radar — mirrors the server's
 * radarEligible() in functions/functions/radar.js, which is the real
 * enforcement. Campus-verified, not suspended or restricted, with a college.
 * Radar itself is OFF until the user opts in (radarVisible === true).
 */
const BLOCKED = ['suspended', 'restricted']

export function isRadarEligible(profile) {
  return Boolean(profile) &&
    profile.verifiedCampus === true &&
    !BLOCKED.includes(profile.moderationStatus) &&
    typeof profile.collegeId === 'string' && profile.collegeId.length > 0
}

/** True only for an explicit opt-in. Unset (every existing account) = off. */
export function isRadarOptedIn(profile) {
  return profile?.radarVisible === true
}
