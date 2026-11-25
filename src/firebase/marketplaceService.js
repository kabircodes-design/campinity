/**
 * Campus Marketplace — listings, discovery, saves and seller tools.
 *
 * One `products` collection for both seller types (student / verified
 * brand). Everything that matters is enforced by firestore.rules and the
 * server (functions/functions/marketplace/): who may list as what, field
 * validation, ownership, server-only counters, policy screening. This file
 * only builds well-formed requests and paginated queries — it never
 * downloads the whole collection.
 *
 * No payments: buyers contact sellers through the existing 1:1 messaging.
 */
import {
  collection,
  deleteDoc,
  doc,
  getCountFromServer,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  startAfter,
  updateDoc,
  where
} from 'firebase/firestore'
import { getDownloadURL, ref, uploadBytes } from 'firebase/storage'
import { db, storage } from './firebase.js'
import { CATEGORIES, LEGACY_CATEGORY_MAP, LIMITS, searchTokensFor } from '../marketplace/policy.js'

const COLLECTION = 'products'
export const PAGE_SIZE = 24
const CATEGORY_SLUGS = new Set(CATEGORIES.map((c) => c.slug))
export const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'image/gif']

const ms = (t) => (t && typeof t.toMillis === 'function' ? t.toMillis() : 0)

/** A listing as the UI uses it — first-version listings get sensible defaults. */
export function mapProduct(snap) {
  const d = snap.data()
  const images = Array.isArray(d.images) && d.images.length ? d.images : d.imageUrl ? [d.imageUrl] : []
  return {
    id: snap.id,
    sellerId: d.sellerId,
    sellerType: d.sellerType === 'brand' ? 'brand' : 'student',
    brandId: d.brandId || null,
    sellerName: d.sellerName || 'Student',
    name: d.name || '',
    description: d.description || '',
    category: CATEGORY_SLUGS.has(d.category) ? d.category : LEGACY_CATEGORY_MAP[d.category] || 'other',
    price: Number(d.price) || 0,
    compareAtPrice: Number.isInteger(d.compareAtPrice) ? d.compareAtPrice : null,
    onSale: Number.isInteger(d.compareAtPrice) && d.compareAtPrice > (Number(d.price) || 0),
    negotiable: d.negotiable === true,
    condition: d.condition || null,
    quantity: Number.isInteger(d.quantity) ? d.quantity : 1,
    images,
    imageUrl: images[0] || '',
    fulfilment: { pickup: d.fulfilment?.pickup !== false, delivery: d.fulfilment?.delivery === true, note: d.fulfilment?.note || '' },
    status: d.status || 'active',
    pausedByAdmin: d.pausedByAdmin === true,
    collegeId: d.collegeId || null,
    collegeName: d.collegeName || null,
    locationLabel: d.locationLabel || '',
    enquiryCount: Number(d.enquiryCount) || 0,
    saveCount: Number(d.saveCount) || 0,
    searchTokens: Array.isArray(d.searchTokens) ? d.searchTokens : [],
    createdAtMs: ms(d.createdAt),
    updatedAtMs: ms(d.updatedAt)
  }
}

export const formatINR = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`
export const percentOff = (p) => (p.compareAtPrice && p.compareAtPrice > p.price ? Math.round(((p.compareAtPrice - p.price) / p.compareAtPrice) * 100) : 0)

function searchWords(q) {
  return String(q || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').split(' ').filter((w) => w.length >= 2).slice(0, 6).map((w) => w.slice(0, 15))
}

/**
 * Discovery / search. Filters: q, category, sellerType ('student'|'brand'),
 * condition, collegeId, onSale, sellerId, status ('active'|'sold'), price
 * range (minPrice/maxPrice). Sort: 'newest' | 'price_asc' | 'price_desc'.
 * Paginated with a Firestore cursor.
 *
 * The first search word is matched by the index (searchTokens array-contains);
 * further words and — when sorting by newest — the price range are applied
 * to the fetched page (fetching up to 3 more pages to fill it).
 */
export async function searchListings({ q = '', category = '', sellerType = '', condition = '', collegeId = '', onSale = false, sellerId = '', status = 'active', minPrice = null, maxPrice = null, sort = 'newest', cursor = null, pageSize = PAGE_SIZE } = {}) {
  const words = searchWords(q)
  const priceSort = sort === 'price_asc' || sort === 'price_desc'
  const constraints = [where('status', '==', status === 'sold' ? 'sold' : 'active')]
  if (category) constraints.push(where('category', '==', category))
  if (sellerType) constraints.push(where('sellerType', '==', sellerType))
  if (condition) constraints.push(where('condition', '==', condition))
  if (collegeId) constraints.push(where('collegeId', '==', collegeId))
  if (onSale) constraints.push(where('onSale', '==', true))
  if (sellerId) constraints.push(where('sellerId', '==', sellerId))
  if (words.length) constraints.push(where('searchTokens', 'array-contains', words[0]))
  if (priceSort && minPrice != null) constraints.push(where('price', '>=', Number(minPrice)))
  if (priceSort && maxPrice != null) constraints.push(where('price', '<=', Number(maxPrice)))
  constraints.push(priceSort ? orderBy('price', sort === 'price_asc' ? 'asc' : 'desc') : orderBy('createdAt', 'desc'))

  const keep = (p) =>
    words.slice(1).every((w) => p.searchTokens.includes(w)) &&
    (priceSort || ((minPrice == null || p.price >= Number(minPrice)) && (maxPrice == null || p.price <= Number(maxPrice))))

  const items = []
  let last = cursor
  let hasMore = true
  for (let round = 0; round < 4 && items.length < pageSize && hasMore; round++) {
    const page = query(collection(db, COLLECTION), ...constraints, ...(last ? [startAfter(last)] : []), limit(pageSize))
    const snap = await getDocs(page)
    snap.docs.forEach((d) => {
      const p = mapProduct(d)
      if (keep(p)) items.push(p)
    })
    hasMore = snap.size === pageSize
    if (snap.docs.length) last = snap.docs[snap.docs.length - 1]
  }
  return { items, cursor: last, hasMore }
}

export async function getProductById(productId) {
  if (!productId) return null
  try {
    const snap = await getDoc(doc(db, COLLECTION, productId))
    return snap.exists() ? mapProduct(snap) : null
  } catch (err) {
    // Archived listings are private to their seller: treat as "not found".
    if (err?.code === 'permission-denied') return null
    throw err
  }
}

export async function getRelatedListings(product, count = 6) {
  if (!product) return []
  const { items } = await searchListings({ category: product.category, pageSize: count + 1 })
  return items.filter((p) => p.id !== product.id).slice(0, count)
}

/** One view record per viewer (the seller's listing analytics). Never blocks the page. */
export function recordProductView(productId, sellerId, viewerUid) {
  if (!productId || !sellerId || !viewerUid || sellerId === viewerUid) return
  setDoc(doc(db, 'productViews', `${productId}_${viewerUid}`), { productId, viewerUid, sellerId, viewedAt: serverTimestamp() }).catch(() => {})
}

// ---------------------------------------------------------------- photos
export function validatePhoto(file) {
  if (!file) return 'Choose a photo.'
  if (!PHOTO_TYPES.includes(String(file.type).toLowerCase())) return 'Use a JPG, PNG, WebP, HEIC or GIF photo.'
  if (file.size > LIMITS.imageMb * 1024 * 1024) return `Each photo can be up to ${LIMITS.imageMb} MB.`
  if (file.size === 0) return 'That file is empty.'
  return ''
}

export async function uploadListingPhoto(uid, file) {
  const problem = validatePhoto(file)
  if (problem) throw new Error(problem)
  const safe = String(file.name || 'photo').replace(/[^a-zA-Z0-9._-]+/g, '-').slice(-60)
  const fileRef = ref(storage, `products/${uid}/${Date.now()}-${safe}`)
  await uploadBytes(fileRef, file, { contentType: file.type })
  return getDownloadURL(fileRef)
}

// ---------------------------------------------------------------- create / edit
/**
 * The listing document exactly as the rules accept it. `seller` is
 * { type: 'student', name, collegeId, collegeName } or
 * { type: 'brand', name, location } — the rules re-check it against the
 * seller's real profile / brand record.
 */
export function listingPayload(form, seller) {
  const price = Math.round(Number(form.price))
  const compare = form.compareAtPrice === '' || form.compareAtPrice == null ? null : Math.round(Number(form.compareAtPrice))
  const images = (form.images || []).slice(0, LIMITS.imagesMax)
  const payload = {
    sellerType: seller.type,
    sellerName: seller.name,
    name: String(form.name || '').trim(),
    description: String(form.description || '').trim(),
    category: form.category,
    price,
    compareAtPrice: compare && compare > price ? compare : null,
    negotiable: form.negotiable === true,
    condition: seller.type === 'brand' ? 'new' : form.condition,
    quantity: Math.max(1, Math.round(Number(form.quantity) || 1)),
    images,
    imageUrl: images[0] || '',
    fulfilment: { pickup: form.pickup !== false, delivery: form.delivery === true, note: String(form.fulfilmentNote || '').trim().slice(0, 200) },
    status: form.status || 'active',
    searchTokens: searchTokensFor({ name: form.name, category: form.category })
  }
  if (seller.type === 'brand') {
    payload.brandId = seller.uid
    payload.locationLabel = String(form.locationLabel ?? seller.location ?? '').trim().slice(0, 80)
  } else {
    payload.collegeId = seller.collegeId || null
    payload.collegeName = seller.collegeName || null
  }
  return payload
}

export async function createListing(uid, form, seller) {
  const id = doc(collection(db, COLLECTION)).id
  await setDoc(doc(db, COLLECTION, id), { sellerId: uid, ...listingPayload(form, { ...seller, uid }), createdAt: serverTimestamp(), updatedAt: serverTimestamp() })
  return id
}

export async function updateListing(productId, uid, form, seller) {
  // brandId never changes; sellerType is sent as-is (unchanged = not a change
  // for the rules), which also fills it in once on a first-version listing.
  const { brandId, ...rest } = listingPayload(form, { ...seller, uid })
  await updateDoc(doc(db, COLLECTION, productId), { ...rest, updatedAt: serverTimestamp() })
}

/** Pause / mark sold / archive / re-activate. Re-activating needs a full, valid listing. */
export async function setListingStatus(productId, status) {
  await updateDoc(doc(db, COLLECTION, productId), { status, updatedAt: serverTimestamp() })
}

export async function deleteListing(productId) {
  await deleteDoc(doc(db, COLLECTION, productId))
}
/** Old name, same behaviour. */
export const deleteProduct = deleteListing

// ---------------------------------------------------------------- seller tools
/** All of a seller's own listings (any status), newest first. */
export async function getMyListings(uid, { max = 200 } = {}) {
  if (!uid) return []
  const snap = await getDocs(query(collection(db, COLLECTION), where('sellerId', '==', uid), orderBy('createdAt', 'desc'), limit(max)))
  return snap.docs.map(mapProduct)
}

/** Views (one per viewer), enquiries (one per buyer) and saves for one listing — the seller's own data only. */
export async function getListingStats(product, uid) {
  if (!product || !uid) return { views: 0, enquiries: 0, saves: 0 }
  const [views, enquiries] = await Promise.all([
    getCountFromServer(query(collection(db, 'productViews'), where('productId', '==', product.id), where('sellerId', '==', uid))).then((s) => s.data().count).catch(() => 0),
    getCountFromServer(query(collection(db, 'marketplaceEnquiries'), where('productId', '==', product.id), where('sellerId', '==', uid))).then((s) => s.data().count).catch(() => 0)
  ])
  return { views, enquiries, saves: product.saveCount }
}

/** Recent enquiries about my listings (who asked, about what, which chat). */
export async function getMyEnquiries(uid, { max = 30 } = {}) {
  if (!uid) return []
  const snap = await getDocs(query(collection(db, 'marketplaceEnquiries'), where('sellerId', '==', uid), orderBy('lastAt', 'desc'), limit(max)))
  return snap.docs.map((d) => ({ id: d.id, ...d.data(), lastAtMs: ms(d.data().lastAt) }))
}

/** Saved listings (savedItems/{uid}/items/product_*), still-readable ones only. */
export async function getSavedListings(uid, { max = 60 } = {}) {
  if (!uid) return []
  const snap = await getDocs(query(collection(db, 'savedItems', uid, 'items'), where('entityType', '==', 'product'), limit(max)))
  const ids = snap.docs.map((d) => d.data().entityId).filter(Boolean)
  const products = await Promise.all(ids.map((id) => getProductById(id).catch(() => null)))
  return products.filter(Boolean)
}

export async function getCategoryCounts() {
  const out = {}
  await Promise.all(
    CATEGORIES.map(async (c) => {
      out[c.slug] = await getCountFromServer(query(collection(db, COLLECTION), where('status', '==', 'active'), where('category', '==', c.slug))).then((s) => s.data().count).catch(() => null)
    })
  )
  return out
}
