#!/usr/bin/env node
/**
 * Campinity release preflight — LOCAL, READ-ONLY checks of this repository.
 * It never contacts Firebase / Google Cloud, never reads production, never
 * prints a secret (it reports only whether things are present or safe).
 *
 *   node scripts/release/preflight.mjs            checks + the generated deploy plan
 *   node scripts/release/preflight.mjs --json     machine-readable
 *
 * Exit code 1 when any check FAILS (warnings don't fail).
 * docs/DEPLOYMENT_RUNBOOK.md explains each step it prepares.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

/**
 * Functions that are deliberately NOT in the main deploy, with the reason.
 * Everything else exported from functions/functions/index.js IS deployed —
 * the list is derived from the code, never hand-maintained (the old
 * RELEASE_CHECKLIST.md list had silently fallen 21 functions behind).
 */
export const EXCLUDED_FUNCTIONS = Object.freeze({
  getTurnCredentials: 'needs Cloudflare TURN secrets that do not exist (separate approval)',
  createEmailVerification: 'dormant custom email verification (the app uses Firebase built-in verification)',
  resendEmailVerification: 'dormant custom email verification',
  verifyEmailVerificationToken: 'dormant custom email verification',
  onPrivateMediaFinalized: 'token stripping ships in its own later step, after the new Android build (runbook step 9)',
  reportClientError: 'crash reporting: deploy only when crash-reporting activation is approved (CRASH_REPORTING_PLAN.md)'
})

/** Function names exported by functions/functions/index.js (source parse, no loading). */
export function exportedFunctions(indexSource) {
  return [...indexSource.matchAll(/^exports\.(\w+)\s*=/gm)].map((m) => m[1])
}

/** The deploy plan derived from the code. */
export function functionsDeployPlan(indexSource, { includeCrashReporting = false } = {}) {
  const all = exportedFunctions(indexSource)
  const excluded = Object.entries(EXCLUDED_FUNCTIONS).filter(([name]) => !(includeCrashReporting && name === 'reportClientError'))
  const excludedNames = new Set(excluded.map(([n]) => n))
  const deploy = all.filter((n) => !excludedNames.has(n)).sort()
  const unknownExclusions = [...excludedNames].filter((n) => !all.includes(n))
  return {
    total: all.length,
    deploy,
    excluded: excluded.filter(([n]) => all.includes(n)).map(([name, reason]) => ({ name, reason })),
    unknownExclusions,
    command: `firebase deploy --project campinity-app --only ${deploy.map((n) => `functions:${n}`).join(',')}`
  }
}

/** Parses KEY=VALUE env text → { KEY: value }, ignoring comments. */
export function parseEnv(text) {
  const out = {}
  for (const line of String(text).split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/)
    if (m) out[m[1]] = m[2].replace(/^['"]|['"]$/g, '')
  }
  return out
}

/** Checks one env file's flags that must never be on in a production build. */
export function envFlagProblems(name, env, { allowCrashReporting = false } = {}) {
  const problems = []
  if (env.VITE_USE_FIREBASE_EMULATORS === 'true' && !/e2e|test|emulator|local/i.test(name)) problems.push(`${name}: VITE_USE_FIREBASE_EMULATORS=true (production builds must never point at emulators)`)
  if (env.VITE_CRASH_REPORTING === 'on' && !allowCrashReporting) problems.push(`${name}: VITE_CRASH_REPORTING=on — crash reporting must stay off until activation is approved`)
  if (env.VITE_ENABLE_ADS_PROTOTYPE === 'true') problems.push(`${name}: VITE_ENABLE_ADS_PROTOTYPE=true (ads prototype must stay off)`)
  return problems
}

/** Is `file` (absolute) inside `root`? */
export function isInside(file, root) {
  const rel = path.relative(path.resolve(root), path.resolve(file))
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))
}

function git(args) {
  try { return execFileSync('git', args, { cwd: REPO, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }) } catch (e) { return e.stdout || '' }
}
const ignored = (p) => { try { execFileSync('git', ['check-ignore', '-q', p], { cwd: REPO, stdio: 'ignore' }); return true } catch { return false } }

export function runChecks({ includeCrashReporting = false } = {}) {
  const results = []
  const add = (area, status, message) => results.push({ area, status, message })

  // ---- Signing hygiene
  const mustIgnore = ['upload.jks', 'android/upload.keystore', 'android/keystore.properties', 'admin-app/android/keystore.properties', 'keystore.properties', 'x.p12', 'x.pepk', 'service-account.json']
  const notIgnored = mustIgnore.filter((p) => !ignored(p))
  add('signing', notIgnored.length ? 'FAIL' : 'PASS', notIgnored.length ? `not gitignored: ${notIgnored.join(', ')}` : 'key files, keystore.properties and service-account JSON are gitignored everywhere')
  const tracked = git(['ls-files']).split(/\r?\n/).filter((f) => /\.(jks|keystore|p12|pfx|pepk|pk8)$/i.test(f) || /(^|\/)keystore\.properties$/.test(f) || /service-?account.*\.json$/i.test(f))
  add('signing', tracked.length ? 'FAIL' : 'PASS', tracked.length ? `key material is TRACKED in git: ${tracked.join(', ')}` : 'no key material tracked in git')
  for (const [app, dir] of [['main', 'android'], ['admin', 'admin-app/android']]) {
    add('signing', existsSync(path.join(REPO, dir, 'keystore.properties.example')) ? 'PASS' : 'WARN', `${app}: keystore.properties.example template ${existsSync(path.join(REPO, dir, 'keystore.properties.example')) ? 'present' : 'missing'}`)
    const props = path.join(REPO, dir, 'keystore.properties')
    if (existsSync(props)) {
      const store = parseEnv(readFileSync(props, 'utf8')).storeFile || ''
      if (!store || !path.isAbsolute(store)) add('signing', 'FAIL', `${app}: keystore.properties storeFile must be an absolute path outside the repository`)
      else if (isInside(store, REPO)) add('signing', 'FAIL', `${app}: the keystore is INSIDE the repository — move it out`)
      else add('signing', 'PASS', `${app}: keystore.properties points outside the repository (passwords not checked or printed)`)
    } else {
      add('signing', 'WARN', `${app}: no local keystore.properties — release builds need CAMPINITY${app === 'admin' ? '_ADMIN' : ''}_UPLOAD_* env vars (expected until the upload key exists)`)
    }
  }

  // ---- Production build flags (values read only for these three flags)
  const envFiles = readdirSync(REPO).filter((f) => /^\.env(\..+)?$/.test(f))
  const envProblems = envFiles.flatMap((f) => envFlagProblems(f, parseEnv(readFileSync(path.join(REPO, f), 'utf8')), { allowCrashReporting: includeCrashReporting }))
  add('build', envProblems.length ? 'FAIL' : 'PASS', envProblems.length ? envProblems.join('; ') : `no production env file enables emulators, crash reporting or the ads prototype (${envFiles.join(', ') || 'no env files'})`)
  const cap = JSON.parse(readFileSync(path.join(REPO, 'capacitor.config.json'), 'utf8'))
  add('build', cap.server && cap.server.url ? 'FAIL' : 'PASS', cap.server && cap.server.url ? 'capacitor.config.json has server.url (live-reload) — remove before release' : 'capacitor.config.json: no server.url override')

  // ---- Crash reporting stays off
  const manifest = readFileSync(path.join(REPO, 'android/app/src/main/AndroidManifest.xml'), 'utf8')
  const gradle = readFileSync(path.join(REPO, 'android/app/build.gradle'), 'utf8')
  const flagOk = /firebase_crashlytics_collection_enabled[\s\S]{0,80}\$\{crashlyticsCollectionEnabled\}/.test(manifest) && /campinityCrashlyticsCollection \? 'true' : 'false'/.test(gradle)
  add('crash-reporting', flagOk ? 'PASS' : 'FAIL', flagOk ? 'Crashlytics collection is gated (manifest placeholder defaults to false)' : 'Crashlytics collection gate not found')
  const main = readFileSync(path.join(REPO, 'src/diagnostics/crashReporting.js'), 'utf8')
  add('crash-reporting', /VITE_CRASH_REPORTING === 'on'/.test(main) ? 'PASS' : 'FAIL', 'client crash reporting only runs with VITE_CRASH_REPORTING=on')

  // ---- Functions deploy plan (derived from code)
  const indexSource = readFileSync(path.join(REPO, 'functions/functions/index.js'), 'utf8')
  const plan = functionsDeployPlan(indexSource, { includeCrashReporting })
  add('functions', plan.unknownExclusions.length ? 'WARN' : 'PASS', `${plan.deploy.length} of ${plan.total} functions in the deploy plan; ${plan.excluded.length} deliberately excluded${plan.unknownExclusions.length ? ` (stale exclusions: ${plan.unknownExclusions.join(', ')})` : ''}`)
  add('functions', /retentionDraft/.test(indexSource) ? 'FAIL' : 'PASS', /retentionDraft/.test(indexSource) ? 'retention draft is wired into index.js — must stay unscheduled until approved' : 'retention sweeps are not wired (stay disabled)')

  // ---- Indexes file sane
  try {
    const ix = JSON.parse(readFileSync(path.join(REPO, 'firestore.indexes.json'), 'utf8'))
    const need = [['profilePhotoSubmissions', ['status', 'createdAt']]]
    const missing = need.filter(([c, f]) => !ix.indexes.some((i) => i.collectionGroup === c && f.every((x, k) => i.fields[k] && i.fields[k].fieldPath === x)))
    add('indexes', missing.length ? 'FAIL' : 'PASS', missing.length ? `missing indexes: ${JSON.stringify(missing)}` : `firestore.indexes.json valid (${ix.indexes.length} composite indexes, ${(ix.fieldOverrides || []).length} overrides)`)
  } catch (e) {
    add('indexes', 'FAIL', `firestore.indexes.json unreadable: ${e.message}`)
  }
  return { results, plan }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  const { results, plan } = runChecks({ includeCrashReporting: process.argv.includes('--include-crash-reporting') })
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify({ results, plan }, null, 2))
  } else {
    for (const r of results) console.log(`${r.status.padEnd(4)} [${r.area}] ${r.message}`)
    console.log('\nExcluded from the main Functions deploy:')
    for (const e of plan.excluded) console.log(`  - ${e.name}: ${e.reason}`)
    console.log(`\nGenerated deploy command (${plan.deploy.length} functions; run ONLY with approval, per docs/DEPLOYMENT_RUNBOOK.md):\n${plan.command}`)
  }
  process.exit(results.some((r) => r.status === 'FAIL') ? 1 : 0)
}
