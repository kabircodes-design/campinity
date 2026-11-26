/**
 * Push-token ownership (Phase 3, account isolation; hardened in Phase 3.5).
 *
 * An FCM token identifies ONE app installation (one phone). Each signed-in
 * account registers it under users/{uid}/devices/{deviceId}. When a different
 * account signs in on the same phone, it registers the same token under its
 * own uid. If the previous account's record were still enabled, the
 * notification engine (notifications/engine.js deviceTokens) would keep
 * sending the previous account's notifications — message previews included —
 * to the phone the new account is now using.
 *
 * The client tries to disable its record on sign-out (accountService.
 * endSession), but that can't be relied on: a sign-out can happen offline,
 * the app can be killed, an old app build may not do it, or the record may
 * belong to an account the phone was signed out of long ago. So the SERVER
 * enforces it.
 *
 * Rule: the MOST RECENT enabled registration of a token owns it. Only the
 * owner's trigger disables the other accounts' enabled records with the same
 * token (disabledReason 'token-reassigned'). If the previous account signs in
 * again, its new registration is the most recent and takes the token back.
 *
 * Phase 3.5 — event delivery is at-least-once and unordered (late events,
 * retries, two accounts' events processed at the same time). The event payload
 * is only a snapshot from when it fired, so it is never trusted for the
 * decision. Instead, inside ONE transaction:
 *  1. re-read the triggering record: if it was released, deleted or now has a
 *     different token, the event is stale -> do nothing;
 *  2. re-read every enabled record with that token: if another account's
 *     registration is NEWER, this record no longer owns the token -> do
 *     nothing (that newer registration's own event disables this one);
 *  3. otherwise disable the other accounts' records — each one read in this
 *     same transaction, so it is still enabled, still has this token and is
 *     still older when it is disabled.
 * "Newer" uses Firestore's server-assigned updateTime (clients can't forge
 * it), with the document path as a deterministic tie-break. Every app start
 * re-registers (a write with fresh server timestamps), so for an enabled
 * record updateTime is the time of its latest registration. Repeated or
 * concurrent runs converge on the same single owner, so the trigger is
 * idempotent.
 *
 * It runs on every enabled registration (the app re-registers on each start),
 * so duplicates left over from before this was deployed are cleaned up too.
 * Needs the collection-group index on devices.fcmToken (firestore.indexes.json
 * fieldOverrides).
 */
const MAX_PER_RUN = 50

// Orders two snapshots of enabled registrations: by updateTime, then path.
function compareRegistrations(a, b) {
  const ta = a.updateTime
  const tb = b.updateTime
  if (ta && tb) {
    if (ta.seconds !== tb.seconds) return ta.seconds - tb.seconds
    if (ta.nanoseconds !== tb.nanoseconds) return ta.nanoseconds - tb.nanoseconds
  }
  return a.ref.path < b.ref.path ? -1 : a.ref.path > b.ref.path ? 1 : 0
}

// users/{uid}/devices/{deviceId} -> uid (null for anything else named "devices").
function ownerUid(snap) {
  const userRef = snap.ref.parent.parent
  return userRef && userRef.parent && userRef.parent.id === 'users' ? userRef.id : null
}

function makeDeviceOwnership({ db, FieldValue, log = () => {} }) {
  async function onDeviceWritten({ after, params }) {
    const eventToken = after && typeof after.fcmToken === 'string' ? after.fcmToken : ''
    // Cheap pre-filter on the event: only enabled registrations with a token can claim it.
    if (!after || after.enabled !== true || !eventToken) return { disabled: 0 }
    const uid = params && params.uid
    const deviceId = params && params.deviceId
    if (!uid || !deviceId) return { disabled: 0 }
    const selfRef = db.collection('users').doc(uid).collection('devices').doc(deviceId)

    let result
    try {
      result = await db.runTransaction(async (t) => {
        // 1. Current state of the triggering record (not the event snapshot).
        const self = await t.get(selfRef)
        const current = self.exists ? self.data() : null
        const token = current && typeof current.fcmToken === 'string' ? current.fcmToken : ''
        if (!current || current.enabled !== true || !token || token !== eventToken) {
          return { disabled: 0, stale: true }
        }

        // 2. Every current registration of this token.
        const snap = await t.get(db.collectionGroup('devices').where('fcmToken', '==', token).limit(MAX_PER_RUN))
        const rivals = snap.docs.filter((d) => {
          const owner = ownerUid(d)
          return owner && owner !== uid && d.get('enabled') === true && d.get('fcmToken') === token
        })
        if (rivals.some((d) => compareRegistrations(d, self) > 0)) {
          return { disabled: 0, superseded: true }
        }
        if (!rivals.length) return { disabled: 0 }

        // 3. This record owns the token: disable the older ones.
        rivals.forEach((d) => t.update(d.ref, {
          enabled: false,
          disabledReason: 'token-reassigned',
          updatedAt: FieldValue.serverTimestamp()
        }))
        return { disabled: rivals.length }
      })
    } catch (err) {
      // Re-thrown so the platform retries (the trigger is deployed with retry: true);
      // a retry re-reads everything, so it is safe.
      log('token ownership check failed', { uid, code: err && err.code, message: err && err.message })
      throw err
    }
    if (result.disabled) log('token reassigned', { to: uid, disabled: result.disabled })
    return result
  }
  return { onDeviceWritten }
}

module.exports = { makeDeviceOwnership }
