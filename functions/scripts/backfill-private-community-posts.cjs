#!/usr/bin/env node
/**
 * Phase 4A (decision D3) — make EXISTING private-community posts members-only.
 *
 * Posts created before D3 in a community that is (now) private were stored
 * with visibility 'public', so they stay readable by every signed-in user and
 * appear in public feeds until this runs. New posts are already members-only.
 *
 * DRY RUN BY DEFAULT: reads only and reports what it WOULD change. Writing
 * needs --execute AND --confirm=<project id> (separate owner approval; it is a
 * production data change). It only ever sets visibility 'public' -> 'members'
 * on posts whose communityId is a private community; nothing is deleted, no
 * other field changes. Images of these older posts remain at their original
 * (public-link) location — listed as a residual in the report.
 *
 *   node functions/scripts/backfill-private-community-posts.cjs --project=campinity-app                  # dry run
 *   node functions/scripts/backfill-private-community-posts.cjs --project=campinity-app --execute --confirm=campinity-app
 *   node functions/scripts/backfill-private-community-posts.cjs --project=demo-x --emulator=127.0.0.1:8089  # local
 */
const path = require('node:path')

function parseArgs(argv) {
  const args = Object.fromEntries(argv.slice(2).map((a) => {
    const [k, ...v] = a.replace(/^--/, '').split('=')
    return [k, v.length ? v.join('=') : true]
  }))
  return {
    project: typeof args.project === 'string' ? args.project : null,
    execute: args.execute === true,
    confirm: typeof args.confirm === 'string' ? args.confirm : null,
    emulator: typeof args.emulator === 'string' ? args.emulator : null
  }
}

/** Pure planning step (unit-testable): which posts would change. */
async function plan(db) {
  const privateCommunities = await db.collection('communities').where('privacy', '==', 'private').get()
  const changes = []
  const withImages = []
  for (const c of privateCommunities.docs) {
    const posts = await db.collection('posts').where('communityId', '==', c.id).where('visibility', '==', 'public').get()
    for (const p of posts.docs) {
      changes.push({ postId: p.id, communityId: c.id })
      const d = p.data()
      if (d.image || d.imageUrl) withImages.push(p.id)
    }
  }
  return { privateCommunities: privateCommunities.size, changes, withImages }
}

async function run(db, { execute }) {
  const result = await plan(db)
  if (execute) {
    for (let i = 0; i < result.changes.length; i += 400) {
      const batch = db.batch()
      result.changes.slice(i, i + 400).forEach(({ postId }) => batch.update(db.collection('posts').doc(postId), { visibility: 'members' }))
      await batch.commit()
    }
  }
  return result
}

async function main() {
  const opts = parseArgs(process.argv)
  if (!opts.project) throw new Error('--project is required')
  if (opts.execute && opts.confirm !== opts.project) throw new Error('--execute needs --confirm=<the same project id>')
  if (opts.emulator) process.env.FIRESTORE_EMULATOR_HOST = opts.emulator
  const admin = require(path.join(__dirname, '..', 'functions', 'node_modules', 'firebase-admin'))
  admin.initializeApp({ projectId: opts.project })
  const res = await run(admin.firestore(), opts)
  console.log(JSON.stringify({ mode: opts.execute ? 'EXECUTED' : 'DRY RUN (nothing written)', privateCommunities: res.privateCommunities, postsToMakeMembersOnly: res.changes.length, ofWhichHaveImages: res.withImages.length, sample: res.changes.slice(0, 20) }, null, 2))
}

if (require.main === module) main().catch((e) => { console.error(e.message); process.exit(1) })
module.exports = { plan, run, parseArgs }
