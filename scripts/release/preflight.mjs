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
import os from 'node:os'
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
  reportClientError: 'crash reporting: deploy only when crash-reporting activation is approved (CRASH_REPORTING_PLAN.md)',
  scheduledRetentionCleanup: 'starts hourly automatic deletions (expired stories, Radar locations, quarantined uploads, 180-day moderation evidence) and the stale-call backstop: deploy in its own step after the owner has reviewed functions/scripts/retention-preview.cjs and confirmed D11 (runbook step 5c; --include-retention-cleanup)'
})

/** Exclusions that a named flag deliberately lifts (each is its own approved step). */
export const OPT_IN_FLAGS = Object.freeze({
  reportClientError: { option: 'includeCrashReporting', flag: '--include-crash-reporting' },
  scheduledRetentionCleanup: { option: 'includeRetentionCleanup', flag: '--include-retention-cleanup' }
})

/** Function names exported by functions/functions/index.js (source parse, no loading). */
export function exportedFunctions(indexSource) {
  return [...indexSource.matchAll(/^exports\.(\w+)\s*=/gm)].map((m) => m[1])
}

/** The deploy plan derived from the code. */
export function functionsDeployPlan(indexSource, opts = {}) {
  const all = exportedFunctions(indexSource)
  const lifted = (name) => Boolean(OPT_IN_FLAGS[name] && opts[OPT_IN_FLAGS[name].option])
  const excluded = Object.entries(EXCLUDED_FUNCTIONS).filter(([name]) => !lifted(name))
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

/**
 * Functions on `main` (the code production runs today — confirm with the
 * read-only `firebase functions:list`) that this release no longer exports.
 * They stay deployed until deleted: a deploy with `--only functions:<names>`
 * never removes anything. Derived from the code, never hand-maintained.
 */
export function obsoleteFunctions(mainIndexSource, branchIndexSource) {
  const now = new Set(exportedFunctions(branchIndexSource))
  const gone = exportedFunctions(mainIndexSource).filter((n) => !now.has(n)).sort()
  return {
    names: gone,
    command: gone.length ? `firebase functions:delete ${gone.join(' ')} --region us-central1 --project campinity-app` : null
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

/**
 * Indexes the code needs: [collectionGroup, field paths in order, scope].
 * The Firestore emulator never enforces indexes, so tests can't catch a missing one; this does.
 */
export const REQUIRED_INDEXES = Object.freeze([
  ['profilePhotoSubmissions', ['status', 'createdAt'], 'COLLECTION'], // Admin photo-review queue
  ['announcements', ['collegeId', 'createdAt'], 'COLLECTION'], // announcementService.getActiveAnnouncements (F3)
  ['communities', ['collegeId', 'membersCount'], 'COLLECTION'], // communityService.getCollegeCommunities (F3)
  ['stories', ['userId', 'visibility', 'expiresAt'], 'COLLECTION'], // storyService close-friends stories (F16)
  ['moderationEvidence', ['targetType', 'createdAtMs'], 'COLLECTION'] // adminListEvidence with a type filter (F4)
])
/** Collection-group single-field indexes the code needs: [collectionGroup, fieldPath]. */
export const REQUIRED_FIELD_OVERRIDES = Object.freeze([
  ['devices', 'fcmToken'], // deviceOwnership.js
  ['comments', 'userId'], // accountDeletion.js
  ['closeFriends', 'uid'] // profileService.getCloseFriendsOfMe (F3; rules: F16, Phase 2E)
])

export function indexProblems(ix) {
  const indexes = (ix && ix.indexes) || []
  const overrides = (ix && ix.fieldOverrides) || []
  const missing = REQUIRED_INDEXES
    .filter(([c, fields, scope]) => !indexes.some((i) => i.collectionGroup === c && (i.queryScope || 'COLLECTION') === scope && fields.every((x, k) => i.fields[k] && i.fields[k].fieldPath === x)))
    .map(([c, fields]) => 'index ' + c + '(' + fields.join(', ') + ')')
  const missingOv = REQUIRED_FIELD_OVERRIDES
    .filter(([c, fp]) => !overrides.some((o) => o.collectionGroup === c && o.fieldPath === fp && (o.indexes || []).some((x) => x.queryScope === 'COLLECTION_GROUP')))
    .map(([c, fp]) => 'collection-group override ' + c + '.' + fp)
  return [...missing, ...missingOv]
}

/** .firebaserc must not make any project the default (F5): a command without --project would target it. */
export function firebasercProblems(rc) {
  const projects = (rc && rc.projects) || {}
  if (projects.default) return ['.firebaserc sets a default project (' + projects.default + '): a firebase command without --project would target it. Remove "default" and name the project on every command']
  return []
}

/** The Firebase CLI remembers `firebase use` per folder; a remembered real project is a hidden default. */
export function activeProjectProblem(configstore, repoPath) {
  const active = (configstore && configstore.activeProjects) || {}
  const norm = (p) => path.resolve(p).toLowerCase()
  const hit = Object.entries(active).find(([dir]) => norm(dir) === norm(repoPath))
  if (hit && !/^demo-/.test(String(hit[1]))) return '`firebase use` made "' + hit[1] + '" the active project for this folder: run `firebase use --clear` here and name the project on every command'
  return null
}

function git(args) {
  try { return execFileSync('git', args, { cwd: REPO, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }) } catch (e) { return e.stdout || '' }
}
const ignored = (p) => { try { execFileSync('git', ['check-ignore', '-q', p], { cwd: REPO, stdio: 'ignore' }); return true } catch { return false } }

export function runChecks({ includeCrashReporting = false, includeRetentionCleanup = false, home = os.homedir() } = {}) {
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
  const plan = functionsDeployPlan(indexSource, { includeCrashReporting, includeRetentionCleanup })
  // What production (main) has that this release removes → delete after the deploy (runbook step 5).
  const mainIndex = git(['show', 'main:functions/functions/index.js'])
  plan.obsolete = mainIndex ? obsoleteFunctions(mainIndex, indexSource) : { names: [], command: null, unavailable: true }
  add('functions', mainIndex ? 'PASS' : 'WARN', mainIndex
    ? `${plan.obsolete.names.length} functions on main are gone from this release (delete after the deploy): ${plan.obsolete.names.join(', ') || 'none'}`
    : 'could not read main:functions/functions/index.js to list obsolete functions')
  add('functions', plan.unknownExclusions.length ? 'WARN' : 'PASS', `${plan.deploy.length} of ${plan.total} functions in the deploy plan; ${plan.excluded.length} deliberately excluded${plan.unknownExclusions.length ? ` (stale exclusions: ${plan.unknownExclusions.join(', ')})` : ''}`)
  add('functions', /retentionDraft/.test(indexSource) ? 'FAIL' : 'PASS', /retentionDraft/.test(indexSource) ? 'retention draft is wired into index.js — must stay unscheduled until approved' : 'retention sweeps are not wired (stay disabled)')

  // ---- Indexes file sane, and contains every index the code needs
  try {
    const ix = JSON.parse(readFileSync(path.join(REPO, 'firestore.indexes.json'), 'utf8'))
    const missing = indexProblems(ix)
    const required = REQUIRED_INDEXES.length + REQUIRED_FIELD_OVERRIDES.length
    add('indexes', missing.length ? 'FAIL' : 'PASS', missing.length ? `missing: ${missing.join('; ')}` : `firestore.indexes.json valid (${ix.indexes.length} composite indexes, ${(ix.fieldOverrides || []).length} overrides; all ${required} required entries present)`)
  } catch (e) {
    add('indexes', 'FAIL', `firestore.indexes.json unreadable: ${e.message}`)
  }

  // ---- Project targeting safety (F5): no hidden default project
  try {
    const rcProblems = firebasercProblems(JSON.parse(readFileSync(path.join(REPO, '.firebaserc'), 'utf8')))
    add('project', rcProblems.length ? 'FAIL' : 'PASS', rcProblems.length ? rcProblems.join('; ') : '.firebaserc has no default project: every firebase command must name its project')
  } catch (e) {
    add('project', 'FAIL', `.firebaserc unreadable: ${e.message}`)
  }
  // Reads ONLY the activeProjects key of the CLI's settings file (it also holds login tokens; nothing else is used or printed).
  const storePath = path.join(home, '.config', 'configstore', 'firebase-tools.json')
  if (existsSync(storePath)) {
    let problem = null
    try { problem = activeProjectProblem({ activeProjects: JSON.parse(readFileSync(storePath, 'utf8')).activeProjects }, REPO) } catch { problem = null }
    add('project', problem ? 'FAIL' : 'PASS', problem || 'no remembered `firebase use` project for this folder')
  }
  return { results, plan }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  const { results, plan } = runChecks({
    includeCrashReporting: process.argv.includes('--include-crash-reporting'),
    includeRetentionCleanup: process.argv.includes('--include-retention-cleanup')
  })
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify({ results, plan }, null, 2))
  } else {
    for (const r of results) console.log(`${r.status.padEnd(4)} [${r.area}] ${r.message}`)
    console.log('\nExcluded from the main Functions deploy:')
    for (const e of plan.excluded) console.log(`  - ${e.name}: ${e.reason}`)
    console.log(`\nGenerated deploy command (${plan.deploy.length} functions; run ONLY with approval, per docs/DEPLOYMENT_RUNBOOK.md):\n${plan.command}`)
    if (plan.obsolete && plan.obsolete.command) console.log(`\nAfter that deploy, delete the functions this release removed (run ONLY with approval):\n${plan.obsolete.command}`)
  }
  process.exit(results.some((r) => r.status === 'FAIL') ? 1 : 0)
}
