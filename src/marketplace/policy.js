/**
 * Campinity Marketplace policy — client copy, for instant feedback.
 *
 * The SERVER copy (functions/functions/marketplace/policy.js) is the one
 * that's enforced; tests/marketplace-policy.test.jsx fails if these drift.
 * Edit both together (and MARKETPLACE_CATEGORIES in firestore.rules).
 */

export const CATEGORIES = [
  { slug: 'books', label: 'Books & study material' },
  { slug: 'electronics', label: 'Electronics' },
  { slug: 'cycles', label: 'Cycles & accessories' },
  { slug: 'fashion', label: 'Fashion' },
  { slug: 'hostel', label: 'Hostel & room essentials' },
  { slug: 'sports', label: 'Sports & fitness' },
  { slug: 'handmade', label: 'Handmade' },
  { slug: 'art', label: 'Art & creative' },
  { slug: 'food', label: 'Packaged food & snacks' },
  { slug: 'other', label: 'Other' }
]

export const LEGACY_CATEGORY_MAP = {
  Fashion: 'fashion',
  Food: 'food',
  Electronics: 'electronics',
  Books: 'books',
  Services: 'other',
  'College Essentials': 'hostel',
  Other: 'other'
}

export const CONDITIONS = ['new', 'like_new', 'good', 'used']

export const LIMITS = {
  titleMin: 3,
  titleMax: 100,
  descriptionMax: 2000,
  priceMax: 1000000,
  quantityMax: 999,
  imagesMax: 6,
  imageMb: 8
}

export const PROHIBITED = [
  { id: 'weapons', label: 'Weapons, ammunition and explosives', terms: ['firearm', 'firearms', 'pistol', 'revolver', 'rifle', 'shotgun', 'ammunition', 'ammo', 'cartridges', 'explosive', 'explosives', 'grenade', 'katta', 'desi katta', 'country made gun'] },
  { id: 'drugs', label: 'Drugs and drug paraphernalia', terms: ['cocaine', 'heroin', 'mdma', 'ecstasy pills', 'lsd', 'ganja', 'charas', 'weed', 'marijuana', 'cannabis', 'hashish', 'meth', 'methamphetamine', 'opium', 'brown sugar drug'] },
  { id: 'medicines', label: 'Prescription medicines', terms: ['prescription medicine', 'prescription drugs', 'codeine', 'tramadol', 'alprazolam', 'xanax', 'diazepam', 'cough syrup codeine'] },
  { id: 'tobacco_alcohol', label: 'Tobacco, vapes and alcohol', terms: ['vape', 'vapes', 'e cigarette', 'e cigarettes', 'cigarette', 'cigarettes', 'tobacco', 'gutka', 'hookah flavour', 'alcohol', 'liquor', 'whisky', 'whiskey', 'vodka', 'beer bottles'] },
  { id: 'counterfeit', label: 'Counterfeit or replica goods', terms: ['replica', 'first copy', '1st copy', 'master copy', 'counterfeit', 'clone watch', 'fake branded'] },
  { id: 'academic_fraud', label: 'Academic fraud and fake documents', terms: ['leaked paper', 'paper leak', 'exam leak', 'question paper leak', 'fake certificate', 'fake degree', 'fake marksheet', 'fake id', 'proxy attendance', 'assignment for money'] },
  { id: 'identity', label: 'Identity documents and accounts', terms: ['aadhaar card for sale', 'aadhar card for sale', 'pan card for sale', 'sell my account', 'netflix account', 'hacked account'] },
  { id: 'adult', label: 'Adult services', terms: ['escort', 'escort service', 'sexual services'] }
]

export function normalise(text) {
  return ` ${String(text || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()} `
}

export function checkListing({ name = '', description = '' } = {}) {
  const hay = normalise(`${name} ${description}`)
  for (const rule of PROHIBITED) {
    for (const term of rule.terms) {
      if (hay.includes(normalise(term))) return { id: rule.id, label: rule.label, term }
    }
  }
  return null
}

export function searchTokensFor({ name = '', category = '' } = {}) {
  const words = String(name).toLowerCase().replace(/[^a-z0-9]+/g, ' ').split(' ').filter(Boolean).slice(0, 12)
  const out = new Set()
  for (const w of words) {
    for (let i = 2; i <= Math.min(w.length, 15); i++) out.add(w.slice(0, i))
  }
  if (category) out.add(String(category).toLowerCase())
  return [...out].slice(0, 60)
}

// ---- display-only (client) -------------------------------------------------
export const CONDITION_LABELS = { new: 'New', like_new: 'Like new', good: 'Good', used: 'Used' }
export const CATEGORY_LABEL = Object.fromEntries(CATEGORIES.map((c) => [c.slug, c.label]))
export const categoryLabel = (slug) => CATEGORY_LABEL[slug] || CATEGORY_LABEL[LEGACY_CATEGORY_MAP[slug]] || 'Other'

export const SELLER_TERMS_VERSION = 'v1'
export const SELLER_TERMS = [
  'I will only list items I own (or my own small business makes) and describe them honestly.',
  'I won’t list anything from Campinity’s prohibited items list — weapons, drugs, prescription medicines, tobacco/vapes/alcohol, counterfeits, fake documents or academic fraud.',
  'Campinity doesn’t process payments. I’ll agree price, pickup or delivery and payment directly with buyers, and I’m responsible for my sales.',
  'Listings that break these rules can be removed, and my selling access can be suspended.'
]

/** Shown wherever a buyer is about to contact a seller. No buyer-protection claims. */
export const PAYMENT_NOTICE =
  'Campinity helps you find items and talk to sellers — it doesn’t take payments or guarantee sales. Agree the price, meet somewhere safe on campus, check the item before you pay, and never share OTPs or bank PINs.'
