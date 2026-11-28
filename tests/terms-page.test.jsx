// Pre-deployment feature 3 · Terms & Conditions: the page, its single source,
// the generated document, honest placeholders (nothing invented), and links
// wherever users agree to the Terms.
import { afterEach, describe, expect, test } from 'vitest'
import { cleanup, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { readFileSync } from 'node:fs'
import path from 'node:path'

const SRC = process.env.SRC_DIR
const terms = await import(`${SRC}/legal/terms.js`)
const { default: LegalPage } = await import(`${SRC}/pages/LegalPage.jsx`)
const read = (p) => readFileSync(path.join(SRC, p), 'utf8')
const doc = readFileSync(path.join(SRC, '..', 'docs', 'TERMS_AND_CONDITIONS.md'), 'utf8')
const blockers = readFileSync(path.join(SRC, '..', 'docs', 'TERMS_LAUNCH_BLOCKERS.md'), 'utf8')
afterEach(cleanup)

const renderTerms = (url = '/legal/terms') => render(
  <MemoryRouter initialEntries={[url]}>
    <Routes><Route path="/legal/:doc" element={<LegalPage publicView />} /></Routes>
  </MemoryRouter>
)

describe('Terms page', () => {
  test('covers all 19 required sections, with contents links', () => {
    const required = ['Acceptance', 'Eligibility and minimum age', 'registration|account and accurate', 'College verification', 'security', 'content', 'Prohibited behaviour', 'Blocking, reporting and moderation', 'Stories, posts, chats and communities', 'Private communities', 'Marketplace — student sellers and verified brands', 'no payments, escrow or refunds', 'Intellectual property', 'Suspension, termination and appeals', 'availability and disclaimers', 'Limitation of liability', 'Changes to these Terms', 'Governing law and jurisdiction', 'Contact and grievance']
    expect(terms.TERMS_SECTIONS).toHaveLength(19)
    terms.TERMS_SECTIONS.forEach(([, heading], i) => expect(heading).toMatch(new RegExp(required[i], 'i')))
    renderTerms()
    for (const [, heading] of terms.TERMS_SECTIONS) expect(screen.getAllByText(heading).length).toBe(2) // contents link + heading
  })
  test('draft status is stated plainly; version and effective date shown; undecided facts are visible placeholders', () => {
    renderTerms()
    expect(screen.getByText(/Draft — not yet in effect/)).toBeTruthy()
    expect(screen.getByTestId('terms-meta').textContent).toMatch(/Version 0\.1-draft · Effective \[To be confirmed: effective date\]/)
    const chips = screen.getAllByTestId('terms-placeholder').map((c) => c.textContent)
    for (const label of ['legal name of the person or company', 'minimum age', 'governing law', 'courts / jurisdiction', 'grievance officer', 'support / legal contact email', 'registered / postal address', 'appeal']) {
      expect(chips.some((c) => c.includes(label))).toBe(true)
    }
  })
  test('Marketplace terms say there are no payments, escrow, payouts or refunds', () => {
    renderTerms()
    const sec = document.getElementById('terms-payments')
    expect(within(sec).getByText(/does not process payments/).textContent).toMatch(/no in-app payment, escrow, payout, refund/)
  })
  test('/legal/terms#marketplace deep link renders the Marketplace section', () => {
    renderTerms('/legal/terms#marketplace')
    expect(document.getElementById('terms-marketplace')).toBeTruthy()
  })
})

describe('honesty: nothing invented', () => {
  const all = terms.TERMS_SECTIONS.flatMap(([, h, b]) => [h, ...b.flat()]).join('\n')
  test('no email addresses, phone numbers, company suffixes, street addresses or age numbers', () => {
    expect(all).not.toMatch(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[a-z]{2,}/)
    expect(all).not.toMatch(/\+?\d[\d\s-]{8,}\d/)
    expect(all).not.toMatch(/Pvt\.?|Private Limited|LLP|Inc\.|Ltd\b|GmbH/)
    expect(all).not.toMatch(/\b(1[3-8]|21)\s*(years|\+)/)
    expect(all).not.toMatch(/courts? (of|in) [A-Z]/)
    expect(all).not.toMatch(/compliant with|in compliance with|legally reviewed/i)
  })
  test('every placeholder key is documented as a launch blocker', () => {
    for (const key of terms.unresolvedPlaceholders()) expect(blockers).toContain(`\`${key}\``)
  })
  test('the document mirrors the page (same headings, same unresolved items) and says it is a draft', () => {
    for (const [, heading] of terms.TERMS_SECTIONS) expect(doc).toContain(`## ${heading}`)
    expect(doc).toMatch(/Status: DRAFT — not published, not in effect, not legally reviewed/)
    expect((doc.match(/TO BE CONFIRMED/g) || []).length).toBeGreaterThanOrEqual(terms.unresolvedPlaceholders().length)
  })
  test('status is draft until the owner publishes it', () => {
    expect(terms.TERMS_STATUS).toBe('draft')
    expect(terms.TERMS_EFFECTIVE_DATE).toBeNull()
  })
})

describe('links wherever people agree to the Terms', () => {
  test.each([
    ['auth/pages/SignupPage.jsx', /By creating an account you agree[\s\S]{0,200}to="\/legal\/terms"/],
    ['auth/components/AuthLayout.jsx', /By continuing you agree[\s\S]{0,200}to="\/legal\/terms"/],
    ['components/Footer.jsx', /href: '\/legal\/terms'/],
    ['marketing/MarketingSite.jsx', /to: '\/legal\/terms'/],
    ['pages/AboutSettingsPage.jsx', /Terms & Conditions/],
    ['marketplace/SellerOnboardingPage.jsx', /to="\/legal\/terms#marketplace"/],
    ['marketplace/BrandApplyPage.jsx', /By submitting you agree[\s\S]{0,120}\/legal\/terms#marketplace/]
  ])('%s', (file, re) => expect(read(file)).toMatch(re))
})

describe('Privacy Policy matches the product: manual photo review (Phase 4A)', () => {
  test('no automatic/OpenAI photo check is claimed; manual Admin review is described', async () => {
    const { DOCS } = await import(`${SRC}/legal/policies.js`)
    const text = JSON.stringify(DOCS.privacy)
    expect(text).not.toMatch(/openai/i)
    expect(text).not.toMatch(/automatic(ally)? (safety )?check/i)
    expect(text).toMatch(/reviewing every new profile photo and campus avatar, and every new community, club and group picture, by hand/)
    const draft = readFileSync(path.join(SRC, '..', 'docs', 'PRIVACY_POLICY_DRAFT.md'), 'utf8')
    expect(draft).not.toMatch(/\*\*OpenAI\*\*/)
    expect(draft).not.toMatch(/automatic safety check/i)
  })
})
