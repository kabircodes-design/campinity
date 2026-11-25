/**
 * Campus Marketplace — server side.
 *
 *  - onListingWritten: every create/edit of products/{id} is screened
 *    against the prohibited-items policy (a violation is removed through
 *    the existing Admin hide path, with evidence, and the seller is told
 *    why), and the server recomputes the fields clients can't be trusted
 *    with: searchTokens (no keyword stuffing) and onSale (Deals).
 *  - recordEnquiry: called from the message trigger for a VERIFIED listing
 *    enquiry (the listing really is the recipient's) — one record per
 *    buyer per listing, and products.enquiryCount.
 *  - onSavedItemWritten: products.saveCount from users' private saves.
 *  - Admin operations for brand applications, brand stores and student
 *    sellers. Callers (index.js) check the Admin session first; every
 *    transition is validated here and audited by the caller.
 *
 * No payments of any kind: listings, enquiries and moderation only.
 */
const { checkListing, searchTokensFor, CATEGORIES } = require('./policy.js')

const BRAND_DECISIONS = ['under_review', 'approve', 'reject']
const REVIEWABLE = ['submitted', 'under_review']
const MAX_EVIDENCE_BYTES = 6 * 1024 * 1024

function httpError(code, message) {
  return Object.assign(new Error(message), { marketplaceCode: code })
}

function makeMarketplace({ db, FieldValue, bucket = null, engine = null, hideProduct = null, log = () => {} }) {
  const products = () => db.collection('products')
  const ts = () => FieldValue.serverTimestamp()

  async function notify(args) {
    if (!engine) return
    try {
      await engine.notify(args)
    } catch (err) {
      log('marketplace notify failed', { type: args.type, message: err && err.message })
    }
  }

  // ---------------------------------------------------------------- listings
  async function onListingWritten({ before, after, params }) {
    if (!after) return { skipped: 'deleted' }
    const productId = params.productId
    const textChanged = !before || before.name !== after.name || before.description !== after.description
    if (textChanged) {
      const violation = checkListing(after)
      if (violation && hideProduct) {
        await hideProduct(productId, { adminUid: null })
        await notify({
          recipientUid: after.sellerId,
          type: 'listing_removed',
          data: { productId, productName: String(after.name || '').slice(0, 80), title: violation.label },
          display: { name: 'Campinity Marketplace' },
          idempotencyKey: `listing_removed:${productId}:${violation.id}`
        })
        log('listing removed by policy', { productId, rule: violation.id })
        return { removed: violation.id }
      }
    }
    const tokens = searchTokensFor(after)
    const onSale = Number.isInteger(after.compareAtPrice) && Number.isInteger(after.price) && after.compareAtPrice > after.price
    const patch = {}
    if (JSON.stringify(after.searchTokens || []) !== JSON.stringify(tokens)) patch.searchTokens = tokens
    if (after.onSale !== onSale) patch.onSale = onSale
    // A seller re-activating a listing an Admin had paused (suspension over).
    if (after.status === 'active' && after.pausedByAdmin) patch.pausedByAdmin = FieldValue.delete()
    if (Object.keys(patch).length) {
      // Only if the listing still exists (it may have been deleted meanwhile).
      await products().doc(productId).update(patch).catch((err) => log('listing normalise skipped', { productId, message: err && err.message }))
    }
    return { normalised: Object.keys(patch) }
  }

  async function recordEnquiry({ productId, sellerId, buyerUid, chatId, productName = '' }) {
    if (!productId || !sellerId || !buyerUid || sellerId === buyerUid) return { skipped: true }
    const ref = db.collection('marketplaceEnquiries').doc(`${productId}_${buyerUid}`)
    return db.runTransaction(async (tx) => {
      const snap = await tx.get(ref)
      const product = await tx.get(products().doc(productId))
      if (snap.exists) {
        tx.update(ref, { lastAt: ts(), messageCount: FieldValue.increment(1), chatId })
        return { first: false }
      }
      tx.set(ref, { productId, sellerId, buyerUid, chatId, productName: String(productName).slice(0, 100), firstAt: ts(), lastAt: ts(), messageCount: 1 })
      if (product.exists) tx.update(products().doc(productId), { enquiryCount: FieldValue.increment(1) })
      return { first: true }
    })
  }

  async function onSavedItemWritten({ before, after, params }) {
    const itemId = params.itemId || ''
    if (!itemId.startsWith('product_')) return
    const created = !before && after
    const deleted = before && !after
    if (!created && !deleted) return
    const ref = products().doc(itemId.slice('product_'.length))
    await db.runTransaction(async (tx) => {
      const p = await tx.get(ref)
      if (!p.exists) return
      const next = Math.max(0, (Number(p.data().saveCount) || 0) + (created ? 1 : -1))
      tx.update(ref, { saveCount: next })
    })
  }

  // Pause every active listing of a seller (suspension). Returns the count.
  async function pauseListingsOf(uid, sellerType) {
    let paused = 0
    for (;;) {
      const snap = await products().where('sellerId', '==', uid).where('status', '==', 'active').limit(200).get()
      const mine = snap.docs.filter((d) => (d.data().sellerType || 'student') === sellerType)
      if (!mine.length) break
      const batch = db.batch()
      mine.forEach((d) => batch.update(d.ref, { status: 'paused', pausedByAdmin: true }))
      await batch.commit()
      paused += mine.length
      if (snap.size < 200) break
    }
    return paused
  }

  // ---------------------------------------------------------------- brands (Admin)
  async function listBrandApplications({ status = 'submitted', limit = 50 } = {}) {
    let q = db.collection('brandApplications')
    if (status && status !== 'all') q = q.where('status', '==', status)
    const snap = await q.limit(Math.min(Math.max(Number(limit) || 50, 1), 100)).get()
    return snap.docs
      .map((d) => {
        const a = d.data()
        return { uid: d.id, brandName: a.brandName, category: a.category, location: a.location, status: a.status, contactEmail: a.contactEmail, submittedAtMs: a.submittedAt?.toMillis?.() || null, evidenceCount: (a.evidencePaths || []).length }
      })
      .filter((a) => status === 'all' ? a.status !== 'draft' : true)
      .sort((x, y) => (y.submittedAtMs || 0) - (x.submittedAtMs || 0))
  }

  async function getBrandApplication(uid) {
    const snap = await db.collection('brandApplications').doc(uid).get()
    if (!snap.exists) throw httpError('not-found', 'This application no longer exists.')
    const a = snap.data()
    const user = (await db.collection('users').doc(uid).get()).data() || {}
    const brand = await db.collection('brands').doc(uid).get()
    return {
      uid,
      application: { ...a, submittedAtMs: a.submittedAt?.toMillis?.() || null, createdAt: null, updatedAt: null, submittedAt: null, reviewedAt: null },
      applicant: { displayName: user.displayName || user.fullName || '', username: user.username || '', verifiedCampus: user.verifiedCampus === true, moderationStatus: user.moderationStatus || null, collegeName: user.collegeName || '' },
      brand: brand.exists ? { status: brand.data().status, verified: brand.data().verified === true } : null
    }
  }

  /** One evidence file of an application, as a data URL (never a public link). */
  async function getBrandEvidence(uid, index) {
    const snap = await db.collection('brandApplications').doc(uid).get()
    if (!snap.exists) throw httpError('not-found', 'This application no longer exists.')
    const path = (snap.data().evidencePaths || [])[Number(index)]
    // Only files the applicant actually attached, under their own private folder.
    if (typeof path !== 'string' || !path.startsWith(`brandEvidence/${uid}/`)) throw httpError('not-found', 'This document could not be found.')
    if (!bucket) throw httpError('unavailable', 'Storage is not available.')
    const file = bucket.file(path)
    const [exists] = await file.exists()
    if (!exists) throw httpError('not-found', 'This document could not be found.')
    const [meta] = await file.getMetadata()
    if (Number(meta.size) > MAX_EVIDENCE_BYTES) throw httpError('resource-exhausted', 'This document is too large to preview.')
    const [buffer] = await file.download()
    return { name: path.split('/').pop(), url: `data:${meta.contentType || 'application/octet-stream'};base64,${buffer.toString('base64')}` }
  }

  async function reviewBrandApplication({ uid, decision, reason = '', adminUid = null }) {
    if (!uid || !BRAND_DECISIONS.includes(decision)) throw httpError('invalid-argument', 'Missing application or invalid decision.')
    const why = String(reason || '').trim().slice(0, 500)
    if (decision === 'reject' && why.length < 5) throw httpError('invalid-argument', 'Give the applicant a reason (at least a few words).')
    const appRef = db.collection('brandApplications').doc(uid)
    const brandRef = db.collection('brands').doc(uid)
    const result = await db.runTransaction(async (tx) => {
      const snap = await tx.get(appRef)
      if (!snap.exists) throw httpError('not-found', 'This application no longer exists.')
      const a = snap.data()
      if (!REVIEWABLE.includes(a.status)) throw httpError('failed-precondition', `This application is ${a.status.replace('_', ' ')} and can't be reviewed now.`)
      if (decision === 'under_review') {
        tx.update(appRef, { status: 'under_review', reviewedAt: ts(), reviewedByAdminUid: adminUid })
        return { status: 'under_review', a }
      }
      if (decision === 'reject') {
        tx.update(appRef, { status: 'rejected', rejectionReason: why, reviewedAt: ts(), reviewedByAdminUid: adminUid })
        return { status: 'rejected', a }
      }
      // Approve: the ONLY place a verified brand is created.
      tx.update(appRef, { status: 'approved', rejectionReason: FieldValue.delete(), reviewedAt: ts(), reviewedByAdminUid: adminUid })
      tx.set(brandRef, {
        ownerUid: uid,
        name: a.brandName,
        category: CATEGORIES.some((c) => c.slug === a.category) ? a.category : 'other',
        description: a.description || '',
        tagline: '',
        logoUrl: a.logoUrl || '',
        website: a.website || '',
        location: a.location || '',
        verified: true,
        status: 'active',
        approvedAt: ts(),
        approvedByAdminUid: adminUid,
        updatedAt: ts()
      }, { merge: true })
      return { status: 'approved', a }
    })
    const brandName = String(result.a.brandName || '').slice(0, 60)
    if (result.status === 'approved') {
      await notify({ recipientUid: uid, type: 'brand_application_approved', data: { title: brandName }, display: { name: 'Campinity Marketplace' }, idempotencyKey: `brand_approved:${uid}:${Date.now()}` })
    } else if (result.status === 'rejected') {
      await notify({ recipientUid: uid, type: 'brand_application_rejected', data: { title: brandName, rejectionReason: why }, display: { name: 'Campinity Marketplace' }, idempotencyKey: `brand_rejected:${uid}:${Date.now()}` })
    }
    return { status: result.status }
  }

  async function setBrandStatus({ uid, status, reason = '', adminUid = null }) {
    if (!uid || !['active', 'suspended'].includes(status)) throw httpError('invalid-argument', 'Missing brand or invalid status.')
    const brandRef = db.collection('brands').doc(uid)
    const snap = await brandRef.get()
    if (!snap.exists) throw httpError('not-found', 'This brand does not exist.')
    await brandRef.update({ status, statusReason: String(reason || '').slice(0, 300), statusChangedAt: ts(), statusChangedByAdminUid: adminUid })
    await db.collection('brandApplications').doc(uid).set({ status: status === 'active' ? 'approved' : 'suspended' }, { merge: true })
    const paused = status === 'suspended' ? await pauseListingsOf(uid, 'brand') : 0
    await notify({ recipientUid: uid, type: 'marketplace_seller_status', data: { title: status === 'active' ? 'Your brand store is active again' : 'Your brand store was suspended', message: String(reason || '').slice(0, 200) }, display: { name: 'Campinity Marketplace' }, idempotencyKey: `brand_status:${uid}:${status}:${Date.now()}` })
    return { status, paused }
  }

  async function setSellerStatus({ uid, status, reason = '', adminUid = null }) {
    if (!uid || !['active', 'suspended'].includes(status)) throw httpError('invalid-argument', 'Missing seller or invalid status.')
    const ref = db.collection('sellerProfiles').doc(uid)
    const snap = await ref.get()
    if (!snap.exists) throw httpError('not-found', 'This student has not activated selling.')
    await ref.update({ status, statusReason: String(reason || '').slice(0, 300), statusChangedAt: ts(), statusChangedByAdminUid: adminUid })
    const paused = status === 'suspended' ? await pauseListingsOf(uid, 'student') : 0
    await notify({ recipientUid: uid, type: 'marketplace_seller_status', data: { title: status === 'active' ? 'Your selling access is restored' : 'Your selling access was suspended', message: String(reason || '').slice(0, 200) }, display: { name: 'Campinity Marketplace' }, idempotencyKey: `seller_status:${uid}:${status}:${Date.now()}` })
    return { status, paused }
  }

  async function listSellers({ kind = 'brands', status = 'all', limit = 50 } = {}) {
    const coll = kind === 'students' ? 'sellerProfiles' : 'brands'
    let q = db.collection(coll)
    if (status && status !== 'all') q = q.where('status', '==', status)
    const snap = await q.limit(Math.min(Math.max(Number(limit) || 50, 1), 100)).get()
    return snap.docs.map((d) => {
      const x = d.data()
      return kind === 'students'
        ? { uid: d.id, name: x.displayName, collegeName: x.collegeName || '', status: x.status }
        : { uid: d.id, name: x.name, category: x.category, location: x.location || '', status: x.status, verified: x.verified === true }
    })
  }

  // A brand application moved to "submitted": confirm it to the applicant.
  async function onBrandApplicationWritten({ before, after, params }) {
    if (!after || after.status !== 'submitted' || (before && before.status === 'submitted')) return
    const at = after.submittedAt && after.submittedAt.toMillis ? after.submittedAt.toMillis() : 0
    await notify({ recipientUid: params.uid, type: 'brand_application_submitted', data: { title: String(after.brandName || '').slice(0, 60) }, display: { name: 'Campinity Marketplace' }, idempotencyKey: `brand_submitted:${params.uid}:${at}` })
  }

  return {
    onListingWritten, onBrandApplicationWritten, recordEnquiry, onSavedItemWritten, pauseListingsOf,
    listBrandApplications, getBrandApplication, getBrandEvidence, reviewBrandApplication, setBrandStatus, setSellerStatus, listSellers
  }
}

module.exports = { makeMarketplace }
