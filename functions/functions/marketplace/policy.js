/**
 * Campinity Marketplace policy — the server's source of truth.
 *
 * The web app keeps an identical copy in src/marketplace/policy.js for
 * instant feedback while typing; tests/marketplace-policy.test.jsx fails if
 * the two drift apart. The server copy is what is enforced
 * (onMarketplaceListingWritten removes listings that break it).
 *
 * To change the policy: edit BOTH files (and keep the categories list in
 * firestore.rules — MARKETPLACE_CATEGORIES — in step), run the tests, deploy.
 */

// Extensible: add an entry here (and in the client copy + rules list).
const CATEGORIES = [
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

// Category names used by the first Marketplace version, mapped to the new slugs.
const LEGACY_CATEGORY_MAP = {
  Fashion: 'fashion',
  Food: 'food',
  Electronics: 'electronics',
  Books: 'books',
  Services: 'other',
  'College Essentials': 'hostel',
  Other: 'other'
}

const CONDITIONS = ['new', 'like_new', 'good', 'used']

const LIMITS = {
  titleMin: 3,
  titleMax: 100,
  descriptionMax: 2000,
  priceMax: 1000000, // ₹10,00,000
  quantityMax: 999,
  imagesMax: 6,
  imageMb: 8
}

/**
 * Items that can't be listed. Matched as whole words / phrases on the
 * title + description (lower-cased, punctuation removed). Kept to
 * high-confidence terms so ordinary listings ("bullet journal", "glue gun")
 * are never caught.
 */
const PROHIBITED = [
  { id: 'weapons', label: 'Weapons, ammunition and explosives', terms: ['firearm', 'firearms', 'pistol', 'revolver', 'rifle', 'shotgun', 'ammunition', 'ammo', 'cartridges', 'explosive', 'explosives', 'grenade', 'katta', 'desi katta', 'country made gun'] },
  { id: 'drugs', label: 'Drugs and drug paraphernalia', terms: ['cocaine', 'heroin', 'mdma', 'ecstasy pills', 'lsd', 'ganja', 'charas', 'weed', 'marijuana', 'cannabis', 'hashish', 'meth', 'methamphetamine', 'opium', 'brown sugar drug'] },
  { id: 'medicines', label: 'Prescription medicines', terms: ['prescription medicine', 'prescription drugs', 'codeine', 'tramadol', 'alprazolam', 'xanax', 'diazepam', 'cough syrup codeine'] },
  { id: 'tobacco_alcohol', label: 'Tobacco, vapes and alcohol', terms: ['vape', 'vapes', 'e cigarette', 'e cigarettes', 'cigarette', 'cigarettes', 'tobacco', 'gutka', 'hookah flavour', 'alcohol', 'liquor', 'whisky', 'whiskey', 'vodka', 'beer bottles'] },
  { id: 'counterfeit', label: 'Counterfeit or replica goods', terms: ['replica', 'first copy', '1st copy', 'master copy', 'counterfeit', 'clone watch', 'fake branded'] },
  { id: 'academic_fraud', label: 'Academic fraud and fake documents', terms: ['leaked paper', 'paper leak', 'exam leak', 'question paper leak', 'fake certificate', 'fake degree', 'fake marksheet', 'fake id', 'proxy attendance', 'assignment for money'] },
  { id: 'identity', label: 'Identity documents and accounts', terms: ['aadhaar card for sale', 'aadhar card for sale', 'pan card for sale', 'sell my account', 'netflix account', 'hacked account'] },
  { id: 'adult', label: 'Adult services', terms: ['escort', 'escort service', 'sexual services'] }
]

function normalise(text) {
  return ` ${String(text || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()} `
}

/** Returns the first broken rule ({ id, label, term }) for a listing, or null. */
function checkListing({ name = '', description = '' } = {}) {
  const hay = normalise(`${name} ${description}`)
  for (const rule of PROHIBITED) {
    for (const term of rule.terms) {
      if (hay.includes(normalise(term))) return { id: rule.id, label: rule.label, term }
    }
  }
  return null
}

/**
 * Search tokens for a listing: lower-case word prefixes (2+ chars) of the
 * title and the category slug, de-duplicated and capped. Recomputed by the
 * server on every write, so sellers can't stuff keywords.
 */
function searchTokensFor({ name = '', category = '' } = {}) {
  const words = String(name).toLowerCase().replace(/[^a-z0-9]+/g, ' ').split(' ').filter(Boolean).slice(0, 12)
  const out = new Set()
  for (const w of words) {
    for (let i = 2; i <= Math.min(w.length, 15); i++) out.add(w.slice(0, i))
  }
  if (category) out.add(String(category).toLowerCase())
  return [...out].slice(0, 60)
}

module.exports = { CATEGORIES, LEGACY_CATEGORY_MAP, CONDITIONS, LIMITS, PROHIBITED, checkListing, searchTokensFor, normalise }
