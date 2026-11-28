/**
 * Admin content removal with evidence (used by adminModerateContent,
 * adminModerateProduct, adminModerateLostFoundItem).
 *
 * Every removal preserves evidence FIRST (moderationEvidence.js) and only
 * then removes the original; if preserving fails, nothing is removed.
 *   - Post / comment / story ("content_removed"): evidence, then delete the
 *     document; the delete triggers remove the original files.
 *   - Marketplace listing "hide": evidence, then MOVE the listing to the
 *     server-only hiddenProducts/{id} (so no client can read it any more —
 *     the old `hidden: true` flag only hid it in the app) and delete the
 *     original photo. "unhide" restores the listing and its photo.
 *   - Lost & Found "remove": evidence, status 'removed' (firestore.rules hide
 *     it from everyone but its owner, who can't undo it), photo deleted.
 *     "restore" brings the photo back from evidence.
 */

function storagePathOf(value, bucketName) {
  if (typeof value !== 'string' || !value) return null
  if (!/^[a-z][a-z0-9+.-]*:/i.test(value)) return value.includes('..') ? null : value
  const m = value.match(/\/v0\/b\/([^/]+)\/o\/([^?#]+)/)
  if (!m || (bucketName && m[1] !== bucketName)) return null
  try {
    return decodeURIComponent(m[2])
  } catch {
    return null
  }
}

function makeContentModeration({ db, bucket, evidence, now = () => Date.now() }) {
  const pathOf = (v) => storagePathOf(v, bucket.name)

  /**
   * Community / Club images (launch decision: covers are NOT pre-approved;
   * reports + takedown are the safeguard). Removes the cover image — and the
   * profile picture only when asked — after preserving them as evidence.
   * Name, description, members and posts are untouched; the owner can be
   * restricted/suspended through the same report action.
   */
  const COMMUNITY_IMAGE_FIELDS = ['coverImage', 'icon']
  async function removeCommunityImages({ communityId, fields = ['coverImage'], reportId = null, adminUid = null }) {
    const wanted = Array.from(new Set((Array.isArray(fields) ? fields : []).filter((f) => COMMUNITY_IMAGE_FIELDS.includes(f))))
    if (!wanted.length) throw new Error('No community image selected.')
    const ref = db.collection('communities').doc(communityId)
    const snap = await ref.get()
    if (!snap.exists) return { caseId: null, removed: false }
    const c = snap.data()
    const present = wanted.filter((f) => typeof c[f] === 'string' && c[f])
    if (!present.length) return { caseId: null, removed: false, nothingToRemove: true }
    const files = present.map((f) => pathOf(c[f])).filter(Boolean)
    const { caseId } = await evidence.capture({
      targetType: 'community', targetId: communityId, ownerUid: c.ownerId || null, reportId, adminUid,
      textSnapshot: `${c.name || ''}\n${c.description || ''}`,
      snapshot: { type: c.type || null, privacy: c.privacy || null, removedFields: present, ...Object.fromEntries(present.map((f) => [f, c[f]])) },
      files
    })
    const update = Object.fromEntries(present.map((f) => [f, '']))
    update.imagesRemovedAtMs = now()
    update.imagesRemovedCaseId = caseId
    await ref.update(update)
    // Only this community's own image files (never anything else in the bucket).
    const own = (p) => p.startsWith(`communities/${communityId}/`) || p.startsWith(`communityIcons/${communityId}/`)
    await Promise.all(files.filter(own).map((p) => bucket.file(p).delete().catch(() => {})))
    return { caseId, removed: true, fields: present }
  }

  async function removeReportedContent({ targetType, targetId, parentPostId = null, reportId = null, adminUid = null, communityImages = null }) {
    if (targetType === 'community') return removeCommunityImages({ communityId: targetId, fields: communityImages || ['coverImage'], reportId, adminUid })
    if (targetType === 'post') {
      const ref = db.collection('posts').doc(targetId)
      const snap = await ref.get()
      if (!snap.exists) return { caseId: null, removed: false }
      const p = snap.data()
      const files = [pathOf(p.image), p.file && (p.file.storagePath || p.file.path)].filter(Boolean)
      const { caseId } = await evidence.capture({ targetType, targetId, ownerUid: p.userId || null, reportId, adminUid, textSnapshot: p.text || '', snapshot: { communityId: p.communityId || null, visibility: p.visibility || null }, files })
      await db.recursiveDelete(ref)
      return { caseId, removed: true }
    }
    if (targetType === 'comment') {
      if (!parentPostId) return { caseId: null, removed: false }
      const ref = db.collection('posts').doc(parentPostId).collection('comments').doc(targetId)
      const snap = await ref.get()
      if (!snap.exists) return { caseId: null, removed: false }
      const c = snap.data()
      const { caseId } = await evidence.capture({ targetType, targetId, ownerUid: c.userId || null, reportId, adminUid, textSnapshot: c.text || '', snapshot: { parentPostId }, files: [pathOf(c.imageUrl)].filter(Boolean) })
      await db.recursiveDelete(ref)
      return { caseId, removed: true }
    }
    if (targetType === 'story') {
      const ref = db.collection('stories').doc(targetId)
      const snap = await ref.get()
      if (!snap.exists) return { caseId: null, removed: false }
      const s = snap.data()
      const files = [s.storagePath || pathOf(s.mediaUrl)].filter(Boolean)
      const { caseId } = await evidence.capture({ targetType, targetId, ownerUid: s.userId || null, reportId, adminUid, textSnapshot: s.caption || '', snapshot: { visibility: s.visibility || null, mediaType: s.mediaType || null }, files })
      await db.recursiveDelete(ref)
      return { caseId, removed: true }
    }
    return { caseId: null, removed: false }
  }

  async function hideProduct(productId, { adminUid = null, reportId = null } = {}) {
    const ref = db.collection('products').doc(productId)
    const snap = await ref.get()
    if (!snap.exists) {
      const already = await db.collection('hiddenProducts').doc(productId).get()
      if (already.exists) return { caseId: already.data().evidenceCaseId || null, alreadyHidden: true }
      return null
    }
    const p = snap.data()
    const photo = pathOf(p.imageUrl)
    // Every photo of the listing (Marketplace listings can have several).
    const photos = [...new Set([p.imageUrl, ...(Array.isArray(p.images) ? p.images : [])].map(pathOf).filter(Boolean))]
    const { caseId, media } = await evidence.capture({ targetType: 'product', targetId: productId, ownerUid: p.sellerId || null, reportId, adminUid, textSnapshot: [p.name, p.description].filter(Boolean).join('\n'), snapshot: { price: p.price ?? null, category: p.category || null, sellerType: p.sellerType || null }, files: photos })
    const evidenceImagePath = (media.find((m) => m.original === photo) || {}).path || null
    const evidenceImages = photos.map((original) => ({ original, path: (media.find((m) => m.original === original) || {}).path || null }))
    const batch = db.batch()
    batch.set(db.collection('hiddenProducts').doc(productId), { ...p, hidden: true, hiddenAtMs: now(), hiddenByAdminUid: adminUid, evidenceCaseId: caseId, evidenceImagePath, originalImagePath: photo, evidenceImages })
    batch.delete(ref) // the delete trigger removes the original photo
    await batch.commit()
    return { caseId }
  }

  async function unhideProduct(productId, { adminUid = null } = {}) {
    const hiddenRef = db.collection('hiddenProducts').doc(productId)
    const snap = await hiddenRef.get()
    if (!snap.exists) return null
    const { hidden, hiddenAtMs, hiddenByAdminUid, evidenceCaseId, evidenceImagePath, originalImagePath, evidenceImages, ...listing } = snap.data()
    let imageUrl = listing.imageUrl || ''
    const restored = {} // original Storage path -> restored download URL
    if (Array.isArray(evidenceImages) && evidenceImages.length && listing.sellerId) {
      for (const e of evidenceImages) {
        if (!e || !e.path) continue
        const name = String(e.original || 'photo.jpg').split('/').pop()
        restored[e.original] = await evidence.restoreFile(e.path, `products/${listing.sellerId}/${now()}-restored-${name}`)
      }
      if (restored[originalImagePath]) imageUrl = restored[originalImagePath]
    } else if (evidenceImagePath && listing.sellerId) {
      const name = String(originalImagePath || 'photo.jpg').split('/').pop()
      imageUrl = await evidence.restoreFile(evidenceImagePath, `products/${listing.sellerId}/${now()}-restored-${name}`)
    }
    if (Array.isArray(listing.images)) listing.images = listing.images.map((u) => restored[pathOf(u)] || u)
    const batch = db.batch()
    batch.set(db.collection('products').doc(productId), { ...listing, imageUrl, restoredByAdminUid: adminUid })
    batch.delete(hiddenRef)
    await batch.commit()
    return { restored: true }
  }

  async function removeLostFound(itemId, { adminUid = null, reportId = null } = {}) {
    const ref = db.collection('lostFound').doc(itemId)
    const snap = await ref.get()
    if (!snap.exists) return null
    const it = snap.data()
    if (it.status === 'removed') return { caseId: it.removedEvidenceCaseId || null, alreadyRemoved: true }
    const photo = it.imagePath || pathOf(it.imageUrl)
    const { caseId, media } = await evidence.capture({ targetType: 'lostFound', targetId: itemId, ownerUid: it.createdBy || null, reportId, adminUid, textSnapshot: [it.title, it.description].filter(Boolean).join('\n'), snapshot: { type: it.type || null, statusBefore: it.status || null }, files: photo ? [photo] : [] })
    const evidenceImagePath = (media.find((m) => m.original === photo) || {}).path || null
    await ref.update({ status: 'removed', statusBeforeRemoval: it.status || 'active', imageUrl: '', imagePath: '', removedEvidenceCaseId: caseId, evidenceImagePath, originalImagePath: photo || null, updatedAtMs: now() })
    if (photo && photo.startsWith(`lostFound/${it.createdBy}/`)) await bucket.file(photo).delete({ ignoreNotFound: true })
    return { caseId }
  }

  async function restoreLostFound(itemId) {
    const ref = db.collection('lostFound').doc(itemId)
    const snap = await ref.get()
    if (!snap.exists) return null
    const it = snap.data()
    if (it.status !== 'removed') return { restored: false }
    const update = { status: it.statusBeforeRemoval || 'active', evidenceImagePath: null, updatedAtMs: now() }
    if (it.evidenceImagePath && it.createdBy) {
      const name = String(it.originalImagePath || 'photo.jpg').split('/').pop()
      const dest = `lostFound/${it.createdBy}/${now()}-restored-${name}`
      update.imageUrl = await evidence.restoreFile(it.evidenceImagePath, dest)
      update.imagePath = dest
    }
    await ref.update(update)
    return { restored: true }
  }

  return { removeCommunityImages, removeReportedContent, hideProduct, unhideProduct, removeLostFound, restoreLostFound }
}

module.exports = { makeContentModeration, storagePathOf }
