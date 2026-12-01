import { PRIVACY_EFFECTIVE_DATE, PRIVACY_STATUS, PRIVACY_VERSION, TERMS_EFFECTIVE_DATE, TERMS_STATUS, TERMS_VERSION } from './legalMeta.js'
import { TERMS_SECTIONS } from './terms.js'
import { PRIVACY_SECTIONS } from './privacy.js'

/** The public legal documents, by URL slug (/legal/:slug). */
export const LEGAL_DOCUMENTS = {
  terms: {
    slug: 'terms',
    title: 'Terms & Conditions',
    shortTitle: 'Terms',
    summary: 'The rules for using Campinity — what we offer today, what you agree to, and what happens when rules are broken.',
    status: TERMS_STATUS,
    version: TERMS_VERSION,
    effectiveDate: TERMS_EFFECTIVE_DATE,
    sections: TERMS_SECTIONS
  },
  privacy: {
    slug: 'privacy',
    title: 'Privacy Policy',
    shortTitle: 'Privacy',
    summary: 'What Campinity collects, who can see it, which services process it, how long it is kept, and how to delete it — as the app works today.',
    status: PRIVACY_STATUS,
    version: PRIVACY_VERSION,
    effectiveDate: PRIVACY_EFFECTIVE_DATE,
    sections: PRIVACY_SECTIONS
  }
}

export const LEGAL_ORDER = ['terms', 'privacy']
