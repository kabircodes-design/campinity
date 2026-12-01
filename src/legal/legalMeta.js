/**
 * Who operates Campinity, and the status of each legal document — the ONE
 * place these facts live. The Terms (terms.js) and Privacy Policy
 * (privacy.js) read them from here.
 *
 * Owner-confirmed (2026-11-30):
 *  - Operator: Kabir Saiyed, an individual. Campinity is NOT a registered
 *    company (no company name, registration number, GST number or corporate
 *    address exists — never add one).
 *  - India-first student app; no international launch; no active e-commerce
 *    (no checkout, payments, escrow, payouts or order fulfilment).
 *  - Proposed contact email: ofciamkabirsaiyed@gmail.com (as supplied by the
 *    owner; spelling to be re-confirmed by the owner before publication).
 *
 * NOT confirmed (shown as "To be confirmed", never invented):
 *  - The public address. The owner supplied an address, but it may be
 *    residential: it is deliberately NOT stored in this repository and stays
 *    "OWNER CONFIRMATION REQUIRED" until the owner explicitly approves it for
 *    public disclosure.
 *  - Grievance officer, minimum age, governing law, courts, appeals process,
 *    notice period, effective date, privacy-request response times.
 *
 * Both documents are DRAFTS: version 0.1-draft, "Draft — Not Yet Effective",
 * no effective date. Nothing here is legally reviewed; nothing claims
 * compliance with any law.
 */

export const OPERATOR_NAME = 'Kabir Saiyed'
export const OPERATOR_DESCRIPTION = 'an individual'
/** Owner-confirmed role and wording (2026-11-30). Not a company. */
export const OPERATOR_ROLE = 'Founder, Owner and Operator'
export const OWNERSHIP_STATEMENT = 'Campinity is founded, owned and operated by Kabir Saiyed.'
export const CONTACT_EMAIL = 'ofciamkabirsaiyed@gmail.com'

/** 'draft' | 'published'. Only the owner may change these, after legal review. */
export const TERMS_STATUS = 'draft'
export const TERMS_VERSION = '0.1-draft'
/** ISO date (YYYY-MM-DD) once published; null while a draft. Never invent one. */
export const TERMS_EFFECTIVE_DATE = null

export const PRIVACY_STATUS = 'draft'
export const PRIVACY_VERSION = '0.1-draft'
export const PRIVACY_EFFECTIVE_DATE = null

export const DRAFT_LABEL = 'Draft — Not Yet Effective'

/**
 * Consent (owner-approved design): separate controls to ACCEPT the Terms and
 * ACKNOWLEDGE the Privacy Policy, recorded with the version and server time
 * (users/{uid}/legal/acceptance).
 *
 * Inactive while either document is a draft — nobody is asked to accept a
 * document that is not in effect. When both are published:
 *  - sign-up shows the two controls and records the acceptance;
 *  - anyone whose recorded versions are older than the REQUIRED versions
 *    below is asked to accept before continuing (LegalConsentGate).
 * Bump a REQUIRED version only for a MATERIAL change: a typo fix can publish a
 * new document version without asking everyone to accept again.
 */
export const TERMS_REQUIRED_VERSION = TERMS_VERSION
export const PRIVACY_REQUIRED_VERSION = PRIVACY_VERSION

export function isConsentRequired() {
  return !isDraft(TERMS_STATUS) && !isDraft(PRIVACY_STATUS)
}

/**
 * Pending facts. In document text a pending fact is written {{TBC:key}} and
 * is rendered as a visible "To be confirmed: <label>" marker.
 */
export const PENDING = {
  address: 'public postal address — OWNER CONFIRMATION REQUIRED before it is published',
  grievance: 'grievance officer (whether one is designated, name, contact and response time)',
  min_age: 'minimum age to use Campinity, and how accounts below it are handled',
  law: 'governing law',
  courts: 'courts / jurisdiction for disputes',
  appeals: 'formal appeals process for moderation decisions (channel and time limit)',
  notice: 'how far in advance material changes are announced',
  effective_date: 'effective date',
  rights: 'the privacy rights Campinity commits to and the response time for requests',
  retention_other: 'retention periods for notifications, reports, story views, chats, listings and logs of Campinity team actions',
  legal_basis: 'legal basis / consent model under applicable data-protection law (needs legal review)',
  legal_review: 'legal review of this section'
}

/**
 * Facts that could not be verified in production (read-only inventory,
 * 2026-11-30). Written {{UNVERIFIED:key}} and rendered as a visible marker.
 */
export const UNVERIFIED = {
  android: 'whether, and which version of, the Campinity Android app is currently distributed to users',
  openai_location: 'where OpenAI processes and how long it keeps images sent to its moderation service',
  held_photos: 'what happens to profile photos the automatic check holds for review (no review tool or automatic deletion was found in production)',
  radar_nearby: 'whether any app version in use calls the server-side distance service',
  team_access: 'the exact list of tools and data the Campinity team can access'
}

export function isDraft(status) {
  return status !== 'published'
}
