#!/usr/bin/env node
/**
 * REVIEW ONLY — DO NOT RUN AGAINST PRODUCTION WITHOUT EXPLICIT APPROVAL.
 *
 * Revokes the permanent Firebase download links of EXISTING private media
 * (chatMedia/ and stories/) by deleting each object's
 * `firebaseStorageDownloadTokens` metadata. After this, those files can only
 * be read through short-lived URLs from getPrivateMediaUrls. New uploads
 * already lose their token automatically (onPrivateMediaFinalized).
 *
 * COMPATIBILITY: old app builds show private media through the stored
 * permanent links; after this runs they can no longer display it. Run only
 * after the new web app is live and Android users have updated.
 *
 *   Dry run (default): counts objects that still carry a token. No writes.
 *   --execute --confirm=<project>: removes the tokens.
 *   --prefix=chatMedia/  limit to one prefix (default: both)
 *   --emulator=127.0.0.1:9199  use the Storage emulator instead
 * Output: counts only — never file names, links or tokens.
 *
 *   node functions/scripts/revoke-media-tokens.cjs --project=campinity-app
 *   node functions/scripts/revoke-media-tokens.cjs --project=campinity-app --execute --confirm=campinity-app
 */
const path = require('node:path')

const PREFIXES = ['chatMedia/', 'stories/']
const { removeDownloadTokens } = require(path.join(__dirname, '..', 'functions', 'privateMediaTokens.js'))

function parseArgs(argv) {
  const args = Object.fromEntries(argv.slice(2).map((a) => { const [k, ...v] = a.replace(/^--/, '').split('='); return [k, v.length ? v.join('=') : true] }))
  return {
    project: typeof args.project === 'string' ? args.project : null,
    bucket: typeof args.bucket === 'string' ? args.bucket : null,
    execute: args.execute === true,
    confirm: typeof args.confirm === 'string' ? args.confirm : null,
    prefix: typeof args.prefix === 'string' ? args.prefix : null,
    emulator: typeof args.emulator === 'string' ? args.emulator : null
  }
}

async function revoke({ bucket, prefixes, execute, pageSize = 500 }) {
  const out = { scanned: 0, withToken: 0, revoked: 0 }
  for (const prefix of prefixes) {
    let query = { prefix, autoPaginate: false, maxResults: pageSize }
    while (query) {
      const [files, next] = await bucket.getFiles(query)
      for (const f of files) {
        out.scanned++
        const custom = (f.metadata && f.metadata.metadata) || {}
        const token = custom.firebaseStorageDownloadTokens
        if (!token || String(token).includes('revoked-')) continue
        out.withToken++
        if (execute) {
          await removeDownloadTokens(f, token)
          out.revoked++
        }
      }
      query = next || null
    }
  }
  return out
}

async function main() {
  const opts = parseArgs(process.argv)
  if (!opts.project) throw new Error('Pass --project=<firebase project id>.')
  if (opts.execute && opts.confirm !== opts.project) throw new Error(`Refusing to write: add --confirm=${opts.project} to confirm the target project.`)
  if (opts.prefix && !PREFIXES.includes(opts.prefix)) throw new Error(`--prefix must be one of ${PREFIXES.join(', ')}`)
  if (opts.emulator) process.env.FIREBASE_STORAGE_EMULATOR_HOST = opts.emulator
  const admin = require(path.join(__dirname, '..', 'functions', 'node_modules', 'firebase-admin'))
  const bucketName = opts.bucket || `${opts.project}.firebasestorage.app`
  admin.initializeApp({ projectId: opts.project, storageBucket: bucketName })
  const bucket = admin.storage().bucket(bucketName)
  console.log(`${opts.execute ? 'EXECUTING' : 'DRY RUN'} project=${opts.project}${opts.emulator ? ' (EMULATOR)' : ''}`)
  const res = await revoke({ bucket, prefixes: opts.prefix ? [opts.prefix] : PREFIXES, execute: opts.execute })
  console.log(`scanned: ${res.scanned}`)
  console.log(`withPermanentLink: ${res.withToken}`)
  console.log(`revoked: ${res.revoked}`)
  if (!opts.execute) console.log('Dry run only. Nothing was written.')
}

if (require.main === module) {
  main().then(() => process.exit(0)).catch((err) => { console.error(err.message || err); process.exit(1) })
}

module.exports = { revoke, PREFIXES }
