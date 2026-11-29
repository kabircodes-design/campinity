/**
 * Side effects of a block (Phase 2E, F16).
 *
 * When a user blocks someone, the blocked person is removed from the
 * blocker's close-friends list (users/{blocker}/closeFriends/{blocked}).
 *
 * Why on the server: the "who added me" collection-group read rule can't
 * check blocks (a query rule must be provable from the query alone), so
 * without this a blocked user could still discover that the blocker's list
 * names them. The story rules already refuse the stories themselves after a
 * block, in both directions; this closes the membership leak. Works for every
 * client version, including ones that block without touching the list.
 *
 * Only the blocker's OWN list changes. Unblocking does not restore the entry
 * (the owner re-adds a friend deliberately). Idempotent.
 */
function makeBlockEffects({ db }) {
  async function onBlockCreated({ params }) {
    const uid = params && params.uid
    const blockedUid = params && params.blockedUid
    if (!uid || !blockedUid || uid === blockedUid) return { removed: 0 }
    const ref = db.collection('users').doc(uid).collection('closeFriends').doc(blockedUid)
    const removed = await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref)
      if (!snap.exists) return 0
      tx.delete(ref)
      return 1
    })
    return { removed }
  }
  return { onBlockCreated }
}

module.exports = { makeBlockEffects }
