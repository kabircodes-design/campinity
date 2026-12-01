/**
 * Secure Radar proximity (PREPARED — not deployed).
 *
 * Today the client writes radarLocations/{uid} (exact lat/lng) and reads
 * other people's documents directly to compute distance, which means any
 * signed-in user can read anyone's exact coordinates. This callable moves
 * the whole proximity step to the server:
 *
 *   client --(own position)--> radarNearby --> [{ uid, distanceMeters }]
 *
 * - The caller's position is stored with the Admin SDK; nobody else's
 *   coordinates ever leave the server.
 * - Returned distances are rounded to 50 m steps (never below 50 m) —
 *   enough for "~50m away", too coarse for triangulation.
 * - Impossible jumps are refused: a new position that would need faster
 *   than MAX_SPEED_MPS travel from the last stored one (allowing for GPS
 *   accuracy) is rejected and NOT stored, so a client can't "teleport"
 *   around a target to triangulate them. radarLocations is server-write-
 *   only in firestore.rules, so the stored previous position can't be faked.
 * - Phase 4A (decision D5): Radar is OFF by default. Only users who opted in
 *   (users.radarVisible === true), are campus-verified and not suspended or
 *   restricted take part, and they only see such users of the SAME college.
 *   Anyone else gets nothing back and has their stored location removed;
 *   ineligible callers are refused.
 * - Blocking is enforced in BOTH directions (the client can only see
 *   its own block list; the server can see both).
 * - Stale locations (> 10 min) are ignored.
 *
 * Paired with the firestore.rules change that makes radarLocations
 * owner-read-only. Rollout order is in RADAR_SECURITY_PLAN.md.
 */
const BASE32 = '0123456789bcdefghjkmnpqrstuvwxyz'

const RADIUS_METERS = 300
const STALE_MS = 10 * 60 * 1000
// Precision-6 cells are ~1.2 km x 0.6 km, so the 3x3 neighbourhood fully
// covers the 300 m radius. (The client queries precision-7 cells,
// ~150 m, whose neighbourhood can miss people 150-300 m away.)
const QUERY_PRECISION = 6
const STORE_PRECISION = 9
const PER_CELL_LIMIT = 60
const MAX_RESULTS = 50
// Abuse resistance: one lookup per user every MIN_INTERVAL_MS. Repeated
// calls with shifting fake positions are how proximity services get used
// to triangulate people; the client refreshes far less often than this.
const MIN_INTERVAL_MS = 5000
// Plausible movement between two lookups: up to ~108 km/h, plus a fixed
// 50 m and each fix's reported accuracy (each capped at 100 m) for GPS noise.
const MAX_SPEED_MPS = 30
const JUMP_GRACE_METERS = 50
const ACCURACY_CAP_METERS = 100

function encodeGeohash(lat, lng, precision) {
  const latRange = [-90, 90]
  const lngRange = [-180, 180]
  let hash = ''
  let bit = 0
  let ch = 0
  let evenBit = true
  while (hash.length < precision) {
    const range = evenBit ? lngRange : latRange
    const value = evenBit ? lng : lat
    const mid = (range[0] + range[1]) / 2
    if (value >= mid) {
      ch |= 1 << (4 - bit)
      range[0] = mid
    } else {
      range[1] = mid
    }
    evenBit = !evenBit
    if (bit < 4) {
      bit++
    } else {
      hash += BASE32[ch]
      bit = 0
      ch = 0
    }
  }
  return hash
}

function decodeBounds(geohash) {
  const latRange = [-90, 90]
  const lngRange = [-180, 180]
  let evenBit = true
  for (const c of geohash) {
    const idx = BASE32.indexOf(c)
    for (let i = 4; i >= 0; i--) {
      const range = evenBit ? lngRange : latRange
      const mid = (range[0] + range[1]) / 2
      if ((idx >> i) & 1) range[0] = mid
      else range[1] = mid
      evenBit = !evenBit
    }
  }
  return {
    lat: (latRange[0] + latRange[1]) / 2,
    lng: (lngRange[0] + lngRange[1]) / 2,
    latErr: (latRange[1] - latRange[0]) / 2,
    lngErr: (lngRange[1] - lngRange[0]) / 2
  }
}

function neighborhood(geohash) {
  const { lat, lng, latErr, lngErr } = decodeBounds(geohash)
  const cells = new Set([geohash])
  for (const dLat of [-1, 0, 1]) {
    for (const dLng of [-1, 0, 1]) {
      if (dLat || dLng) cells.add(encodeGeohash(lat + dLat * latErr * 2, lng + dLng * lngErr * 2, geohash.length))
    }
  }
  return Array.from(cells)
}

function haversineMeters(lat1, lng1, lat2, lng2) {
  const toRad = (d) => (d * Math.PI) / 180
  const dLat = toRad(lat2 - lat1)
  const dLng = toRad(lng2 - lng1)
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2
  return 6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
}

/** Coarse public distance: 50 m steps, never below 50 m. */
function roundDistance(meters) {
  return Math.max(50, Math.round(meters / 50) * 50)
}

/**
 * Pure: is moving from `prev` to `next` in `elapsedMs` physically implausible?
 * prev/next: { lat, lng, accuracy|null }. Returns false when there is no
 * usable previous fix (first lookup, or the previous one is stale).
 */
function isImplausibleMove({ prev, next, elapsedMs }) {
  if (!prev || typeof prev.lat !== 'number' || typeof prev.lng !== 'number') return false
  if (!(elapsedMs >= 0) || elapsedMs > STALE_MS) return false
  const moved = haversineMeters(prev.lat, prev.lng, next.lat, next.lng)
  const noise = JUMP_GRACE_METERS + Math.min(Number(prev.accuracy) || 0, ACCURACY_CAP_METERS) + Math.min(Number(next.accuracy) || 0, ACCURACY_CAP_METERS)
  const seconds = Math.max(1, elapsedMs / 1000)
  return moved - noise > MAX_SPEED_MPS * seconds
}

/** Validates the client-supplied position. Returns a clean object or throws a message. */
function parsePosition(data) {
  const lat = Number(data && data.lat)
  const lng = Number(data && data.lng)
  const accuracy = data && data.accuracy != null ? Number(data.accuracy) : null
  if (!Number.isFinite(lat) || lat < -90 || lat > 90) throw new Error('Invalid latitude.')
  if (!Number.isFinite(lng) || lng < -180 || lng > 180) throw new Error('Invalid longitude.')
  if (accuracy !== null && (!Number.isFinite(accuracy) || accuracy < 0 || accuracy > 100000)) throw new Error('Invalid accuracy.')
  return { lat, lng, accuracy }
}

/**
 * Pure filter, unit-tested without Firestore. `candidates` are location
 * docs ({ uid, lat, lng, updatedAtMs }); `isExcluded(uid)` covers
 * hidden + blocked either way.
 */
function selectNearby({ callerUid, lat, lng, nowMs, candidates, isExcluded }) {
  const seen = new Set()
  const results = []
  for (const c of candidates) {
    if (!c || c.uid === callerUid || seen.has(c.uid)) continue
    seen.add(c.uid)
    if (typeof c.lat !== 'number' || typeof c.lng !== 'number') continue
    if (!c.updatedAtMs || nowMs - c.updatedAtMs > STALE_MS) continue
    const distance = haversineMeters(lat, lng, c.lat, c.lng)
    if (distance > RADIUS_METERS) continue
    if (isExcluded(c.uid)) continue
    results.push({ uid: c.uid, distanceMeters: roundDistance(distance), raw: distance })
  }
  return results
    .sort((a, b) => a.raw - b.raw)
    .slice(0, MAX_RESULTS)
    .map(({ uid, distanceMeters }) => ({ uid, distanceMeters }))
}

/**
 * Callable handler factory — takes the Admin Firestore instance and the
 * FieldValue/HttpsError helpers so it can be exercised in tests.
 */
// Phase 4A (WS5, decision D5): who may take part in Radar at all — campus-
// verified, not suspended or restricted, and with a college to scope results to.
const RADAR_BLOCKED_STATUSES = ['suspended', 'restricted']
function radarEligible(user) {
  return Boolean(user) &&
    user.verifiedCampus === true &&
    !RADAR_BLOCKED_STATUSES.includes(user.moderationStatus) &&
    typeof user.collegeId === 'string' && user.collegeId.length > 0
}

function makeRadarNearbyHandler({ db, FieldValue, HttpsError, now = () => Date.now() }) {
  return async (request) => {
    const callerUid = request.auth && request.auth.uid
    if (!callerUid) throw new HttpsError('unauthenticated', 'Sign in to use Radar.')

    let position
    try {
      position = parsePosition(request.data)
    } catch (err) {
      throw new HttpsError('invalid-argument', err.message)
    }

    const callerSnap = await db.collection('users').doc(callerUid).get()
    const caller = callerSnap.exists ? callerSnap.data() : null
    if (!caller) throw new HttpsError('failed-precondition', 'Profile not found.')

    const locationRef = db.collection('radarLocations').doc(callerUid)
    // Phase 4A (WS5, decision D5): only verified, unrestricted users with a
    // college may use Radar at all. Enforced here, so an old app version can't
    // bypass it. A refused caller's stored position is removed.
    if (!radarEligible(caller)) {
      await locationRef.delete().catch(() => {})
      throw new HttpsError('permission-denied', 'Radar is only available to verified students in good standing.', { reason: 'not-eligible' })
    }
    // Radar is OFF by default: only an explicit opt-in (radarVisible === true)
    // shares a position. Old app versions treat "unset" as visible, so they may
    // call this anyway; they get nothing and nothing is stored.
    if (caller.radarVisible !== true) {
      await locationRef.delete().catch(() => {})
      return { nearby: [], optedIn: false }
    }

    const previous = await locationRef.get()
    const previousMs = previous.exists && previous.data().updatedAt && previous.data().updatedAt.toMillis ? previous.data().updatedAt.toMillis() : 0
    if (previousMs && now() - previousMs < MIN_INTERVAL_MS) {
      throw new HttpsError('resource-exhausted', 'Radar is refreshing too often. Try again in a few seconds.')
    }

    if (previous.exists && previousMs) {
      const p = previous.data()
      if (isImplausibleMove({ prev: { lat: p.lat, lng: p.lng, accuracy: p.accuracy }, next: position, elapsedMs: now() - previousMs })) {
        // Not stored: the last plausible position stays the reference.
        throw new HttpsError('failed-precondition', 'Your location changed too quickly. Radar will refresh in a moment.', { reason: 'implausible-movement' })
      }
    }

    await locationRef.set({
      geohash: encodeGeohash(position.lat, position.lng, STORE_PRECISION),
      lat: position.lat,
      lng: position.lng,
      accuracy: position.accuracy,
      updatedAt: FieldValue.serverTimestamp()
    })

    const cells = neighborhood(encodeGeohash(position.lat, position.lng, QUERY_PRECISION))
    const snaps = await Promise.all(
      cells.map((cell) =>
        db.collection('radarLocations').where('geohash', '>=', cell).where('geohash', '<=', cell + '\uf8ff').limit(PER_CELL_LIMIT).get()
      )
    )
    const candidates = []
    snaps.forEach((snap) =>
      snap.docs.forEach((d) => {
        const data = d.data()
        candidates.push({ uid: d.id, lat: data.lat, lng: data.lng, updatedAtMs: data.updatedAt && data.updatedAt.toMillis ? data.updatedAt.toMillis() : 0 })
      })
    )

    // Exclusions need both directions of blocking plus each candidate's
    // own visibility — read only for candidates that are actually in range.
    const nowMs = now()
    const inRange = selectNearby({ callerUid, ...position, nowMs, candidates, isExcluded: () => false })
    const excluded = new Set()
    await Promise.all(
      inRange.map(async ({ uid }) => {
        const [profile, iBlocked, theyBlocked] = await Promise.all([
          db.collection('users').doc(uid).get(),
          db.collection('users').doc(callerUid).collection('blockedUsers').doc(uid).get(),
          db.collection('users').doc(uid).collection('blockedUsers').doc(callerUid).get()
        ])
        // Phase 4A (D5): only opted-in, eligible users of the caller's own college.
        const p = profile.exists ? profile.data() : null
        if (!p || p.radarVisible !== true || !radarEligible(p) || p.collegeId !== caller.collegeId || iBlocked.exists || theyBlocked.exists) excluded.add(uid)
      })
    )

    const nearby = selectNearby({ callerUid, ...position, nowMs, candidates, isExcluded: (uid) => excluded.has(uid) })
    return { nearby }
  }
}

module.exports = {
  makeRadarNearbyHandler,
  radarEligible,
  selectNearby,
  parsePosition,
  roundDistance,
  isImplausibleMove,
  MAX_SPEED_MPS,
  encodeGeohash,
  neighborhood,
  haversineMeters,
  RADIUS_METERS,
  STALE_MS,
  MIN_INTERVAL_MS
}
