/**
 * Marketplace seller identities.
 *
 *  - Student sellers: sellerProfiles/{uid}, created by a campus-verified
 *    student after accepting the seller terms. Status is server-only.
 *  - Brand sellers: brandApplications/{uid} (private; the applicant can only
 *    keep it as draft / submitted) → reviewed by an Admin → brands/{uid},
 *    created ONLY by the server on approval. Evidence lives in private
 *    Storage (brandEvidence/{uid}/…); the logo is public (brandLogos/{uid}/…).
 *
 * The rules (firestore.rules / storage.rules) enforce all of this; these
 * helpers just send well-formed requests.
 */
import { collection, deleteDoc, doc, getDoc, getDocs, limit, query, serverTimestamp, setDoc, updateDoc, where } from 'firebase/firestore'
import { getDownloadURL, ref, uploadBytes } from 'firebase/storage'
import { db, storage } from './firebase.js'
import { SELLER_TERMS_VERSION } from '../marketplace/policy.js'
import { PHOTO_TYPES } from './marketplaceService.js'

const read = async (path) => {
  try {
    const snap = await getDoc(doc(db, path))
    return snap.exists() ? { id: snap.id, ...snap.data() } : null
  } catch (err) {
    if (err?.code === 'permission-denied') return null
    throw err
  }
}

// ---------------------------------------------------------------- students
export const getSellerProfile = (uid) => (uid ? read(`sellerProfiles/${uid}`) : Promise.resolve(null))

export async function activateStudentSelling(uid, { displayName, bio = '', collegeId = null, collegeName = '' }) {
  await setDoc(doc(db, 'sellerProfiles', uid), {
    uid,
    displayName: String(displayName || '').trim().slice(0, 60),
    bio: String(bio || '').trim().slice(0, 300),
    collegeId: collegeId || null,
    collegeName: String(collegeName || '').slice(0, 120),
    termsVersion: SELLER_TERMS_VERSION,
    termsAcceptedAt: serverTimestamp(),
    status: 'active',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  })
}

export async function updateSellerProfile(uid, { displayName, bio, collegeId, collegeName }) {
  await updateDoc(doc(db, 'sellerProfiles', uid), {
    displayName: String(displayName || '').trim().slice(0, 60),
    bio: String(bio || '').trim().slice(0, 300),
    collegeId: collegeId || null,
    collegeName: String(collegeName || '').slice(0, 120),
    updatedAt: serverTimestamp()
  })
}

// ---------------------------------------------------------------- brand applications
export const getBrandApplication = (uid) => (uid ? read(`brandApplications/${uid}`) : Promise.resolve(null))

export const EVIDENCE_TYPES = [...PHOTO_TYPES, 'application/pdf']

export async function uploadBrandEvidence(uid, file) {
  if (!file || !EVIDENCE_TYPES.includes(String(file.type).toLowerCase())) throw new Error('Use a PDF or a photo (JPG, PNG, WebP, HEIC).')
  if (file.size > 10 * 1024 * 1024) throw new Error('Each document can be up to 10 MB.')
  const safe = String(file.name || 'document').replace(/[^a-zA-Z0-9._-]+/g, '-').slice(-60)
  const path = `brandEvidence/${uid}/${Date.now()}-${safe}`
  await uploadBytes(ref(storage, path), file, { contentType: file.type })
  return path // private: only the applicant (and Admins, server-side) can read it
}

export async function uploadBrandLogo(uid, file) {
  if (!file || !PHOTO_TYPES.includes(String(file.type).toLowerCase())) throw new Error('Use a JPG, PNG or WebP image for the logo.')
  if (file.size > 5 * 1024 * 1024) throw new Error('The logo can be up to 5 MB.')
  const safe = String(file.name || 'logo').replace(/[^a-zA-Z0-9._-]+/g, '-').slice(-60)
  const fileRef = ref(storage, `brandLogos/${uid}/${Date.now()}-${safe}`)
  await uploadBytes(fileRef, file, { contentType: file.type })
  return getDownloadURL(fileRef)
}

const appFields = (form) => ({
  brandName: String(form.brandName || '').trim().slice(0, 60),
  category: form.category,
  description: String(form.description || '').trim().slice(0, 1000),
  contactEmail: String(form.contactEmail || '').trim().slice(0, 120),
  website: String(form.website || '').trim().slice(0, 200),
  location: String(form.location || '').trim().slice(0, 80),
  evidencePaths: (form.evidencePaths || []).slice(0, 5),
  logoUrl: form.logoUrl || ''
})

/** Save as a draft, or submit for review (`submit: true`). */
export async function saveBrandApplication(uid, form, { submit = false, existing = null } = {}) {
  const status = submit ? 'submitted' : 'draft'
  if (!existing) {
    await setDoc(doc(db, 'brandApplications', uid), {
      ownerUid: uid,
      ...appFields(form),
      status,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      ...(submit ? { submittedAt: serverTimestamp() } : {})
    })
    return status
  }
  const resubmitting = submit && existing.status !== 'submitted'
  await updateDoc(doc(db, 'brandApplications', uid), {
    ...appFields(form),
    status,
    updatedAt: serverTimestamp(),
    ...(resubmitting ? { submittedAt: serverTimestamp() } : {})
  })
  return status
}

export async function deleteBrandApplication(uid) {
  await deleteDoc(doc(db, 'brandApplications', uid))
}

// ---------------------------------------------------------------- brands (verified)
export const getBrand = (uid) => (uid ? read(`brands/${uid}`) : Promise.resolve(null))

export async function updateBrand(uid, { description, tagline, logoUrl, website }) {
  await updateDoc(doc(db, 'brands', uid), {
    description: String(description || '').trim().slice(0, 1000),
    tagline: String(tagline || '').trim().slice(0, 80),
    logoUrl: logoUrl || '',
    website: String(website || '').trim().slice(0, 200),
    updatedAt: serverTimestamp()
  })
}

export async function getActiveBrands({ max = 30 } = {}) {
  const snap = await getDocs(query(collection(db, 'brands'), where('status', '==', 'active'), limit(max)))
  return snap.docs.map((d) => ({ id: d.id, ...d.data() })).filter((b) => b.verified === true)
}

/**
 * Who the signed-in user can sell as, from their real records:
 *   { student: profile | null, brand: brand (active) | null, application: app | null }
 */
export async function getMySellerIdentity(uid) {
  if (!uid) return { student: null, brand: null, application: null }
  const [student, brand, application] = await Promise.all([getSellerProfile(uid), getBrand(uid), getBrandApplication(uid)])
  return { student, brand: brand && brand.verified === true ? brand : null, application }
}
