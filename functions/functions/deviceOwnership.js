/**
 * Push-token ownership (Phase 3, account isolation).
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
 * enforces it: whenever an enabled device record carries a token, every
 * OTHER user's enabled record with the same token is disabled
 * (disabledReason 'token-reassigned'). The most recent registration owns the
 * token; if the previous account signs in again it re-registers and takes it
 * back the same way.
 *
 * It runs on every enabled registration (the app re-registers on each start),
 * so duplicates left over from before this was deployed are cleaned up too.
 * Needs the collection-group index on devices.fcmToken (firestore.indexes.json
 * fieldOverrides).
 */
const MAX_PER_RUN = 50

function makeDeviceOwnership({ db, FieldValue, log = () => {} }) {
  async function onDeviceWritten({ after, params }) {
    const token = after && typeof after.fcmToken === 'string' ? after.fcmToken : ''
    if (!after || after.enabled !== true || !token) return { disabled: 0 }
    const owner = params && params.uid
    const snap = await db.collectionGroup('devices').where('fcmToken', '==', token).limit(MAX_PER_RUN).get()
    const others = snap.docs.filter((d) => {
      // users/{uid}/devices/{deviceId}: only real device records of OTHER users.
      const userRef = d.ref.parent.parent
      return userRef && userRef.parent && userRef.parent.id === 'users' && userRef.id !== owner && d.get('enabled') === true
    })
    if (!others.length) return { disabled: 0 }
    const batch = db.batch()
    others.forEach((d) => batch.update(d.ref, {
      enabled: false,
      disabledReason: 'token-reassigned',
      updatedAt: FieldValue.serverTimestamp()
    }))
    await batch.commit()
    log('token reassigned', { to: owner, disabled: others.length })
    return { disabled: others.length }
  }
  return { onDeviceWritten }
}

module.exports = { makeDeviceOwnership }
