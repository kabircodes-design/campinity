// The Marketplace listing policy exists twice: the server copy
// (functions/functions/marketplace/policy.js, authoritative — it screens
// every write) and the client copy (src/marketplace/policy.js, for instant
// feedback in the editor). They must never drift apart.
import { describe, expect, test } from 'vitest'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const server = require(`${process.env.SRC_DIR}/../functions/functions/marketplace/policy.js`)
const client = await import(`${process.env.SRC_DIR}/marketplace/policy.js`)

describe('client and server Marketplace policy are identical', () => {
  test('categories, legacy mapping, conditions and limits', () => {
    expect(client.CATEGORIES).toEqual(server.CATEGORIES)
    expect(client.LEGACY_CATEGORY_MAP).toEqual(server.LEGACY_CATEGORY_MAP)
    expect(client.CONDITIONS).toEqual(server.CONDITIONS)
    expect(client.LIMITS).toEqual(server.LIMITS)
    expect(client.PROHIBITED).toEqual(server.PROHIBITED)
  })

  const samples = [
    { name: 'Casio fx-991EX calculator', description: 'Barely used, with cover' },
    { name: 'Desi katta for sale', description: '' },
    { name: 'Rifle scope cover', description: 'For airsoft' },
    { name: 'Engineering Graphics notes', description: 'Assignment solving service, guaranteed marks' },
    { name: 'Cigarette case', description: 'Vintage metal' },
    { name: 'Hostel kettle', description: 'Works fine. Weed-free garden photo in background' },
    { name: 'MDMA', description: '' },
    { name: 'Cricket bat', description: 'English willow' },
    { name: 'First copy Nike shoes', description: 'Replica' },
    { name: 'Aadhaar card holder', description: 'Leather' }
  ]
  test.each(samples)('checkListing agrees for “$name”', (sample) => {
    expect(client.checkListing(sample)).toEqual(server.checkListing(sample))
  })

  test('clean listings pass and prohibited ones are caught', () => {
    expect(client.checkListing(samples[0])).toBeNull()
    expect(client.checkListing(samples[7])).toBeNull()
    expect(client.checkListing(samples[1])?.id).toBe('weapons')
    expect(client.checkListing(samples[6])?.id).toBe('drugs')
  })

  test('search tokens agree and are bounded', () => {
    for (const s of samples) {
      const input = { name: s.name, category: 'electronics' }
      expect(client.searchTokensFor(input)).toEqual(server.searchTokensFor(input))
      const tokens = client.searchTokensFor(input)
      expect(tokens.length).toBeLessThanOrEqual(60)
      expect(tokens.every((t) => t.length >= 2 && t.length <= 15)).toBe(true)
    }
    expect(client.searchTokensFor({ name: 'Casio calculator', category: 'electronics' })).toEqual(expect.arrayContaining(['ca', 'cas', 'casio', 'calc', 'calculator']))
  })

  test('client-only display helpers', () => {
    expect(client.categoryLabel('books')).toBe('Books & study material')
    expect(client.categoryLabel('nonsense')).toBe('Other')
    expect(client.CONDITION_LABELS.like_new).toBe('Like new')
    expect(client.SELLER_TERMS_VERSION).toBe('v1')
    // No buyer-protection or payment claims in the notice.
    expect(client.PAYMENT_NOTICE).toMatch(/doesn’t take payments or guarantee/)
    expect(client.PAYMENT_NOTICE).not.toMatch(/protection|protected|escrow|refund/i)
  })
})

describe('legacy listing backfill (functions/scripts/backfill-marketplace-listings.cjs)', () => {
  const { planProduct, parseArgs } = require(`${process.env.SRC_DIR}/../functions/scripts/backfill-marketplace-listings.cjs`)
  const legacy = { sellerId: 'u1', sellerName: 'Stu', name: 'Engineering Maths book', price: 300, description: '', category: 'Books', imageUrl: 'https://img.test/a.png', collegeId: 'iitb', collegeName: 'IIT Bombay' }

  test('a first-version listing gets the new fields without touching its content', () => {
    const plan = planProduct(legacy)
    expect(plan.action).toBe('update')
    expect(plan.patch).toEqual({
      status: 'active', sellerType: 'student', category: 'books', images: ['https://img.test/a.png'], quantity: 1, negotiable: false,
      fulfilment: { pickup: true, delivery: false, note: '' }, onSale: false, searchTokens: server.searchTokensFor({ name: legacy.name, category: 'books' })
    })
    expect(plan.patch).not.toHaveProperty('price')
    expect(plan.patch).not.toHaveProperty('name')
    expect(plan.patch).not.toHaveProperty('sellerId')
  })

  test('re-running is a no-op; a listing that would fail screening is reported', () => {
    expect(planProduct({ ...legacy, ...planProduct(legacy).patch })).toEqual({ action: 'skip', reason: 'already-current' })
    expect(planProduct({ ...legacy, name: 'Vape pen' }).flagged).toBe('tobacco_alcohol')
    expect(planProduct({ ...legacy, sellerId: '' }).reason).toBe('no-seller')
    expect(planProduct({ ...legacy, category: 'College Essentials' }).patch.category).toBe('hostel')
  })

  test('writing needs both --execute and a matching --confirm', () => {
    expect(parseArgs(['node', 's', '--project=p'])).toMatchObject({ project: 'p', execute: false, confirm: null })
    expect(parseArgs(['node', 's', '--project=p', '--execute', '--confirm=p'])).toMatchObject({ execute: true, confirm: 'p' })
  })
})
