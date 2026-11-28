#!/usr/bin/env node
/**
 * Phase 4A — READ-ONLY gamification & counter audit (dry run only).
 *
 * Before server-authoritative gamification, clients could forge XP, levels,
 * streaks, badges and counters. This tool reports — it NEVER writes (there is
 * no --execute mode at all): for each record it compares the stored value with
 * what the real data supports, and flags suspicious values.
 *
 *  - users.followersCount / followingCount  vs  count of follows records
 *  - posts.commentsCount                     vs  count of top-level comments
 *  - comments.replyCount                     vs  count of replies
 *  - communities.membersCount                vs  count of memberships
 *  - posts.shareCount                        vs  count of server share markers
 *  - userProgress.xp                         vs  sum of xpLog entries' xpAwarded
 *  - userProgress.level                      vs  level for the stored XP
 *
 * Any correction (e.g. setting counters to the real counts, or levels to the
 * level of the XP) is a separate, explicitly approved write — not this tool.
 *
 *   node functions/scripts/recount-gamification.cjs --project=campinity-app [--limit=500]
 *   node functions/scripts/recount-gamification.cjs --project=demo-x --emulator=127.0.0.1:8089
 */
const path = require('node:path')
const { levelForXp } = require(path.join(__dirname, '..', 'functions', 'gamification.js'))

function parseArgs(argv) {
  const args = Object.fromEntries(argv.slice(2).map((a) => {
    const [k, ...v] = a.replace(/^--/, '').split('=')
    return [k, v.length ? v.join('=') : true]
  }))
  if (args.execute) throw new Error('This tool is read-only; there is no --execute.')
  return {
    project: typeof args.project === 'string' ? args.project : null,
    emulator: typeof args.emulator === 'string' ? args.emulator : null,
    limit: Math.min(Math.max(Number(args.limit) || 500, 1), 5000)
  }
}

/** Pure, read-only audit. Returns { checked, discrepancies[], suspicious[] }. */
async function audit(db, { limit = 500, AggregateField } = {}) {
  const count = async (q) => (await q.count().get()).data().count
  const discrepancies = []
  const suspicious = []
  const note = (kind, id, field, stored, actual) => {
    if ((stored || 0) === actual) return
    const entry = { kind, id, field, stored: stored ?? null, actual }
    discrepancies.push(entry)
    const s = Number(stored || 0)
    if (s < 0 || (actual === 0 && s > 10) || (actual > 0 && s > actual * 10 && s - actual > 10)) suspicious.push({ ...entry, why: 'far from the real count' })
  }
  const checked = { users: 0, posts: 0, comments: 0, communities: 0, progress: 0 }

  for (const u of (await db.collection('users').limit(limit).get()).docs) {
    checked.users++
    const d = u.data()
    note('user', u.id, 'followersCount', d.followersCount, await count(db.collection('follows').where('followingId', '==', u.id)))
    note('user', u.id, 'followingCount', d.followingCount, await count(db.collection('follows').where('followerId', '==', u.id)))
  }
  for (const p of (await db.collection('posts').limit(limit).get()).docs) {
    checked.posts++
    const d = p.data()
    const comments = p.ref.collection('comments')
    note('post', p.id, 'commentsCount', d.commentsCount, await count(comments.where('parentCommentId', '==', null)))
    if (d.shareCount) note('post', p.id, 'shareCount', d.shareCount, await count(p.ref.collection('shares')))
    for (const c of (await comments.where('replyCount', '>', 0).limit(200).get()).docs) {
      checked.comments++
      note('comment', `${p.id}/${c.id}`, 'replyCount', c.data().replyCount, await count(comments.where('parentCommentId', '==', c.id)))
    }
  }
  for (const c of (await db.collection('communities').limit(limit).get()).docs) {
    checked.communities++
    note('community', c.id, 'membersCount', c.data().membersCount, await count(db.collection('communityMembers').where('communityId', '==', c.id)))
  }
  for (const g of (await db.collection('userProgress').limit(limit).get()).docs) {
    checked.progress++
    const d = g.data()
    const entries = db.collection('xpLog').doc(g.id).collection('entries')
    let logged = 0
    if (AggregateField) logged = (await entries.aggregate({ total: AggregateField.sum('xpAwarded') }).get()).data().total || 0
    else for (const e of (await entries.get()).docs) logged += Number(e.data().xpAwarded) || 0
    if ((d.xp || 0) !== logged) {
      const entry = { kind: 'progress', id: g.id, field: 'xp', stored: d.xp ?? 0, actual: logged }
      discrepancies.push(entry)
      if ((d.xp || 0) > logged + 100) suspicious.push({ ...entry, why: 'more XP than the log supports' })
    }
    const expectLevel = levelForXp(d.xp || 0)
    if ((d.level || 1) > expectLevel) suspicious.push({ kind: 'progress', id: g.id, field: 'level', stored: d.level, actual: expectLevel, why: 'level higher than its XP allows' })
  }
  return { mode: 'READ-ONLY (nothing written)', checked, discrepancies: discrepancies.length, suspicious: suspicious.length, suspiciousSample: suspicious.slice(0, 50), discrepancySample: discrepancies.slice(0, 50), all: { discrepancies, suspicious } }
}

async function main() {
  const opts = parseArgs(process.argv)
  if (!opts.project) throw new Error('--project is required')
  if (opts.emulator) process.env.FIRESTORE_EMULATOR_HOST = opts.emulator
  const fnRequire = require('node:module').createRequire(path.join(__dirname, '..', 'functions', 'index.js'))
  const admin = fnRequire('firebase-admin')
  const { AggregateField } = fnRequire('firebase-admin/firestore')
  admin.initializeApp({ projectId: opts.project })
  const res = await audit(admin.firestore(), { limit: opts.limit, AggregateField })
  const { all, ...summary } = res
  void all
  console.log(JSON.stringify(summary, null, 2))
}

if (require.main === module) main().catch((e) => { console.error(e.message); process.exit(1) })
module.exports = { audit, parseArgs }
