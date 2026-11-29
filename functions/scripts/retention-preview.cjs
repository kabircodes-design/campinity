#!/usr/bin/env node
/**
 * Phase 2D (F10): READ-ONLY preview of what `scheduledRetentionCleanup` would
 * do on its FIRST runs after it is deployed. Production has never run these
 * cleanups, so the first runs work through everything accumulated since launch.
 *
 * It never writes or deletes anything; there is no --execute. It only counts,
 * using the same cutoffs as the real jobs:
 *   stories        expiresAt older than 7 days (GRACE_MS)         → deleted, with media, views, likes, reactions, comments
 *                  (stories with a PENDING report are kept; counted separately)
 *   radar          radarLocations.updatedAt older than 1 hour     → deleted
 *   quarantine     files under quarantine/profilePhotos/ > 7 days → deleted
 *   evidence       moderationEvidence.retainUntilMs passed        → deleted unless on legal hold
 *   staleRings     calls still "ringing" after 2 minutes          → marked "missed" (not deleted); calls older
 *                  than 1 hour get NO "Missed call" notification (MISSED_CALL_NOTIFY_MAX_AGE_MS)
 *
 *   node functions/scripts/retention-preview.cjs --project=campinity-app [--bucket=<name>] [--no-storage]
 *   node functions/scripts/retention-preview.cjs --project=demo-x --emulator=127.0.0.1:8089   # local Firestore emulator (storage skipped)
 *
 * Production read: needs the owner's approval like any production read.
 */
const path = require('node:path')

const fnDir = path.join(__dirname, '..', 'functions')
const { GRACE_MS } = require(path.join(fnDir, 'storyCleanup.js'))
const { RADAR_MAX_AGE_MS, QUARANTINE_MAX_AGE_MS, QUARANTINE_PREFIX } = require(path.join(fnDir, 'retentionCleanup.js'))
const { MISSED_CALL_NOTIFY_MAX_AGE_MS } = require(path.join(fnDir, 'notifications', 'triggers.js'))
const STALE_RING_MS = 2 * 60 * 1000
const SAMPLE_LIMIT = 2000

function parseArgs(argv) {
  const args = Object.fromEntries(argv.slice(2).map((a) => {
    const [k, ...v] = a.replace(/^--/, '').split('=')
    return [k, v.length ? v.join('=') : true]
  }))
  if (args.execute || args.confirm) throw new Error('This tool is read-only; there is no --execute.')
  return {
    project: typeof args.project === 'string' ? args.project : null,
    emulator: typeof args.emulator === 'string' ? args.emulator : null,
    bucket: typeof args.bucket === 'string' ? args.bucket : null,
    storage: !args['no-storage']
  }
}

const ms = (t) => (t && typeof t.toMillis === 'function' ? t.toMillis() : t instanceof Date ? t.getTime() : typeof t === 'number' ? t : 0)

/** Pure, read-only. Returns counts per cleanup. */
async function preview({ db, bucket = null, nowMs = Date.now() }) {
  const count = async (q) => (await q.count().get()).data().count
  const out = { mode: 'READ-ONLY preview (nothing written)', at: new Date(nowMs).toISOString() }

  const storyCutoff = new Date(nowMs - GRACE_MS)
  const storiesDue = await count(db.collection('stories').where('expiresAt', '<', storyCutoff))
  const sample = await db.collection('stories').where('expiresAt', '<', storyCutoff).limit(SAMPLE_LIMIT).get()
  let keptForReport = 0
  for (const s of sample.docs) {
    const r = await db.collection('reports').where('targetId', '==', s.id).get()
    if (r.docs.some((x) => x.data().targetType === 'story' && (x.data().status || 'pending') === 'pending')) keptForReport++
  }
  out.stories = { due: storiesDue, keptForPendingReport: keptForReport, sampled: sample.size, perRunLimit: 500, note: 'deleted with their media, views, likes, reactions and comments' }

  out.radar = { due: await count(db.collection('radarLocations').where('updatedAt', '<', new Date(nowMs - RADAR_MAX_AGE_MS))) }

  const ev = await db.collection('moderationEvidence').where('retainUntilMs', '<', nowMs).limit(SAMPLE_LIMIT).get()
  const held = ev.docs.filter((d) => d.data().legalHold === true).length
  out.evidence = { expired: ev.size, onLegalHold: held, wouldDelete: ev.size - held }

  const ringing = await db.collection('calls').where('status', '==', 'ringing').limit(SAMPLE_LIMIT).get()
  const stale = ringing.docs.filter((d) => nowMs - ms(d.data().createdAt) > STALE_RING_MS)
  const silent = stale.filter((d) => ms(d.data().createdAt) && nowMs - ms(d.data().createdAt) > MISSED_CALL_NOTIFY_MAX_AGE_MS)
  out.staleRings = { stillRinging: ringing.size, wouldBeMarkedMissed: stale.length, ofWhichNotifiedAsMissed: stale.length - silent.length, ofWhichClosedSilently: silent.length }

  if (bucket) {
    const cutoff = nowMs - QUARANTINE_MAX_AGE_MS
    let due = 0
    let kept = 0
    let query = { prefix: QUARANTINE_PREFIX, autoPaginate: false, maxResults: 500 }
    while (query) {
      const [files, next] = await bucket.getFiles(query)
      for (const f of files) {
        const created = Date.parse((f.metadata && (f.metadata.timeCreated || f.metadata.updated)) || '')
        if (Number.isFinite(created) && created <= cutoff) due++
        else kept++
      }
      query = next || null
    }
    out.quarantine = { due, kept }
  } else {
    out.quarantine = { skipped: 'storage not read (--no-storage or emulator)' }
  }
  return out
}

async function main() {
  const opts = parseArgs(process.argv)
  if (!opts.project) throw new Error('Pass --project=<firebase project id>.')
  if (opts.emulator) process.env.FIRESTORE_EMULATOR_HOST = opts.emulator
  const fnRequire = require('node:module').createRequire(path.join(fnDir, 'index.js'))
  const admin = fnRequire('firebase-admin')
  const bucketName = opts.bucket || `${opts.project}.firebasestorage.app`
  admin.initializeApp({ projectId: opts.project, storageBucket: bucketName })
  const bucket = opts.storage && !opts.emulator ? admin.storage().bucket(bucketName) : null
  console.log(JSON.stringify(await preview({ db: admin.firestore(), bucket }), null, 2))
}

if (require.main === module) main().catch((e) => { console.error(e.message); process.exit(1) })
module.exports = { preview, parseArgs }
