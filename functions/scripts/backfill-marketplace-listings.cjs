#!/usr/bin/env node
/**
 * REVIEW ONLY — DO NOT RUN WITHOUT EXPLICIT APPROVAL.
 *
 * Brings listings created by the first Marketplace version (products/{id}
 * with only sellerId, sellerName, name, price, description, category,
 * imageUrl, collegeId, collegeName, createdAt) up to the Campus Marketplace
 * schema, so they appear in the new status-filtered, paginated queries:
 *
 *   status        'active'                       (when missing)
 *   sellerType    'student'                      (when missing; v1 only had students)
 *   category      legacy label -> new slug       ('Books' -> 'books', 'College Essentials' -> 'hostel', …)
 *   images        [imageUrl]                     (when missing and a photo exists)
 *   quantity 1, negotiable false, fulfilment { pickup: true, delivery: false, note: '' }
 *   searchTokens  name prefixes + category       (same function the server trigger uses)
 *   onSale        false                          (v1 had no original price)
 *
 * Nothing else is touched: no prices, names, sellers or photos change, and
 * documents already on the new schema are skipped. Re-runnable.
 *
 * NOTE: each write fires onMarketplaceListingWritten (when deployed), which
 * screens the listing against the prohibited-items policy — a legacy
 * listing that breaks it is removed to hiddenProducts and its seller is
 * notified. The dry run reports how many would be flagged.
 *
 * Safety (same as migrate-public-email.cjs):
 *   - Default is a dry run: reads and reports counts, writes nothing.
 *   - Writing needs BOTH --execute and --confirm=<projectId>.
 *   - Pages through products by document id, 300 at a time; batched writes.
 *   - Credentials: --emulator=<host:port>; Application Default Credentials;
 *     or the Firebase CLI login on this machine. Never printed.
 *
 * Usage (from the repo root):
 *   node functions/scripts/backfill-marketplace-listings.cjs --project=campinity-app
 *   node functions/scripts/backfill-marketplace-listings.cjs --project=campinity-app --execute --confirm=campinity-app
 */
const path = require('node:path')
const { CATEGORIES, LEGACY_CATEGORY_MAP, searchTokensFor, checkListing } = require(path.join(__dirname, '..', 'functions', 'marketplace', 'policy.js'))

const PAGE_SIZE = 300
const SLUGS = new Set(CATEGORIES.map((c) => c.slug))

function parseArgs(argv) {
  const args = Object.fromEntries(
    argv.slice(2).map((a) => {
      const [k, ...v] = a.replace(/^--/, '').split('=')
      return [k, v.length ? v.join('=') : true]
    })
  )
  return {
    project: typeof args.project === 'string' ? args.project : null,
    execute: args.execute === true,
    confirm: typeof args.confirm === 'string' ? args.confirm : null,
    emulator: typeof args.emulator === 'string' ? args.emulator : null
  }
}

/**
 * Pure decision for one listing: the fields to add (never overwriting an
 * existing new-schema value), or a skip reason.
 */
function planProduct(d) {
  if (!d || typeof d !== 'object') return { action: 'skip', reason: 'empty' }
  if (!d.sellerId) return { action: 'skip', reason: 'no-seller' }
  if (d.hidden === true) return { action: 'skip', reason: 'hidden-legacy-flag' }
  const patch = {}
  if (!d.status) patch.status = 'active'
  if (!d.sellerType) patch.sellerType = 'student'
  const category = SLUGS.has(d.category) ? d.category : LEGACY_CATEGORY_MAP[d.category] || 'other'
  if (category !== d.category) patch.category = category
  if (!Array.isArray(d.images)) patch.images = typeof d.imageUrl === 'string' && d.imageUrl ? [d.imageUrl] : []
  if (!Number.isInteger(d.quantity)) patch.quantity = 1
  if (typeof d.negotiable !== 'boolean') patch.negotiable = false
  if (!d.fulfilment || typeof d.fulfilment !== 'object') patch.fulfilment = { pickup: true, delivery: false, note: '' }
  if (typeof d.onSale !== 'boolean') patch.onSale = Number.isInteger(d.compareAtPrice) && d.compareAtPrice > (Number(d.price) || 0)
  const tokens = searchTokensFor({ name: d.name || '', category })
  const current = Array.isArray(d.searchTokens) ? d.searchTokens : null
  if (!current || current.length !== tokens.length || current.some((t, i) => t !== tokens[i])) patch.searchTokens = tokens
  if (!Object.keys(patch).length) return { action: 'skip', reason: 'already-current' }
  const violation = checkListing({ name: d.name, description: d.description })
  return { action: 'update', patch, flagged: violation ? violation.id : null }
}

async function main() {
  const opts = parseArgs(process.argv)
  if (!opts.project) throw new Error('Pass --project=<firebase project id>.')
  const writing = opts.execute
  if (writing && opts.confirm !== opts.project) {
    throw new Error(`Refusing to write: add --confirm=${opts.project} to confirm the target project.`)
  }

  const { firestoreForScripts } = require(path.join(__dirname, 'lib', 'firestoreForScripts.cjs'))
  const { db, kind } = firestoreForScripts({ project: opts.project, emulator: opts.emulator })
  const { FieldPath } = require(path.join(__dirname, '..', 'functions', 'node_modules', '@google-cloud', 'firestore'))

  console.log(`${writing ? 'EXECUTING' : 'DRY RUN'} backfill-marketplace-listings project=${opts.project} credentials=${kind}`)
  const totals = {}
  const flagged = []
  let last = null
  for (;;) {
    let q = db.collection('products').orderBy(FieldPath.documentId()).limit(PAGE_SIZE)
    if (last) q = q.startAfter(last)
    const page = await q.get()
    if (page.empty) break
    const batch = db.batch()
    let writes = 0
    for (const snap of page.docs) {
      const plan = planProduct(snap.data())
      const key = plan.reason ? `${plan.action}:${plan.reason}` : plan.action
      totals[key] = (totals[key] || 0) + 1
      if (plan.flagged) flagged.push(`${snap.id} (${plan.flagged})`)
      if (writing && plan.action === 'update') {
        batch.update(snap.ref, plan.patch)
        writes++
      }
    }
    if (writes) await batch.commit()
    last = page.docs[page.docs.length - 1]
    if (page.size < PAGE_SIZE) break
  }

  console.log('Result (counts and listing ids only):')
  Object.entries(totals).forEach(([k, v]) => console.log(`  ${k}: ${v}`))
  if (flagged.length) {
    console.log(`Would be removed by the prohibited-items screen once updated (${flagged.length}):`)
    flagged.forEach((f) => console.log(`  ${f}`))
  }
  if (!writing) console.log('Dry run only. Nothing was written.')
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err.message || err)
    process.exit(1)
  })
}

module.exports = { planProduct, parseArgs }
