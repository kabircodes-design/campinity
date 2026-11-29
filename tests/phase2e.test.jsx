// Phase 2E — complete pre-deployment readiness, client/tooling side:
//  - crash-report scrubbing also removes Firebase uids / Firestore ids and
//    document paths (client AND server re-scrub);
//  - the preflight lists the functions this release removes (from `main`)
//    and requires the two new indexes;
//  - the legacy admin passcode endpoints are gone;
//  - the Admin app's versionCode is a Gradle property (Play uploads).
// Server side: tests/rules/phase2e-*.emulator.test.mjs; Storage listing:
// tests/storage/phase2e-listing.test.mjs.
import { describe, expect, test, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'

const SRC = vi.hoisted(() => process.env.SRC_DIR)
const REPO = path.resolve(SRC, '..')
const read = (f) => readFileSync(path.join(REPO, f), 'utf8')
const scrub = await import(`${SRC}/diagnostics/scrub.js`)
const preflight = await import(`${REPO}/scripts/release/preflight.mjs`)
const nodeRequire = createRequire(path.join(REPO, 'functions', 'functions', 'index.js'))
const serverScrub = nodeRequire(path.join(REPO, 'functions', 'functions', 'clientErrors.js'))

const UID = 'Xk3pQ9vR2mT7wY1aB4cD6eF8gH0j' // 28 chars, like a Firebase uid
const AUTO_ID = '7fG2kL9mN4pQ1rS3tU5v' // 20 chars, like a Firestore auto-id

describe('crash reports never carry user or document ids', () => {
  test.each([
    [`No document to update: projects/campinity-app/databases/(default)/documents/users/${UID}`, /documents\/\[path\]$/],
    [`profile ${UID} failed to load`, /^profile \[id\] failed to load$/],
    [`post ${AUTO_ID} missing`, /^post \[id\] missing$/],
    [`chat ${UID}_${UID.toLowerCase()} closed`, /^chat \[id\] closed$/]
  ])('client: %s', (input, expected) => {
    const out = scrub.scrubText(input)
    expect(out).toMatch(expected)
    expect(out).not.toContain(UID)
    expect(out).not.toContain(AUTO_ID)
  })
  test('ordinary error text is kept as it is', () => {
    for (const t of ['Missing or insufficient permissions.', 'TypeError: Cannot read properties of undefined (reading map)', 'internationalization', 'ResizeObserver loop completed with undelivered notifications']) {
      expect(scrub.scrubText(t)).toBe(t)
    }
  })
  test('the server re-scrub applies the same rules (defence in depth)', () => {
    const r = serverScrub.sanitizeReport({ message: `documents/users/${UID} and uid ${UID} and ${AUTO_ID}`, kind: 'error', route: '/', platform: 'web' })
    expect(r.message).toBe('documents/[path] and uid [id] and [id]')
  })
})

describe('preflight: obsolete functions and required indexes', () => {
  const branch = read('functions/functions/index.js')
  test('functions on main that this release removes are listed with a delete command', () => {
    const main = "exports.a = 1\nexports.sendPushForNotification = 2\nexports.setAdminPasscode = 3\n"
    const r = preflight.obsoleteFunctions(main, 'exports.a = 1\n')
    expect(r.names).toEqual(['sendPushForNotification', 'setAdminPasscode'])
    expect(r.command).toBe('firebase functions:delete sendPushForNotification setAdminPasscode --region us-central1 --project campinity-app')
    expect(preflight.obsoleteFunctions('exports.a = 1\n', 'exports.a = 1\n').command).toBeNull()
  })
  test('the real repository: exactly the 3 replaced push triggers and the 3 legacy passcode endpoints', () => {
    const { results, plan } = preflight.runChecks()
    expect(results.filter((r) => r.status === 'FAIL')).toEqual([])
    expect(plan.obsolete.names).toEqual(['checkAdminPasscodeExists', 'createCallPushNotification', 'createGroupCallPushNotifications', 'sendPushForNotification', 'setAdminPasscode', 'verifyAdminPasscode'])
  })
  test('the legacy passcode endpoints are gone from the code; the live admin password ones stay', () => {
    const names = preflight.exportedFunctions(branch)
    for (const gone of ['setAdminPasscode', 'checkAdminPasscodeExists', 'verifyAdminPasscode']) expect(names).not.toContain(gone)
    for (const kept of ['checkAdminStatus', 'checkAdminPasswordExists', 'setAdminPassword', 'onBlockCreatedCloseFriends']) expect(names).toContain(kept)
    expect(branch).not.toMatch(/adminConfig'|PASSCODE_DOC_PATH|function hashPasscode/)
  })
  test('the close-friends stories and evidence-filter indexes are required and present', () => {
    const req = preflight.REQUIRED_INDEXES.map(([c, f]) => `${c}(${f.join(',')})`)
    expect(req).toEqual(expect.arrayContaining(['stories(userId,visibility,expiresAt)', 'moderationEvidence(targetType,createdAtMs)']))
    expect(preflight.indexProblems(JSON.parse(read('firestore.indexes.json')))).toEqual([])
  })
})

describe('rules: the F16 / S1 / S2 / S3 changes are in place', () => {
  const rules = read('firestore.rules')
  const storage = read('storage.rules')
  test('close-friends: a recursive READ-only match limited to entries naming the caller', () => {
    expect(rules).toMatch(/match \/\{path=\*\*\}\/closeFriends\/\{friendUid\} \{\s*allow read: if isSignedIn\(\) && resource\.data\.uid == request\.auth\.uid;\s*\}/)
  })
  test('xpLog read is owner-only', () => {
    expect(rules).toMatch(/match \/xpLog\/\{uid\}\/entries\/\{entryId\} \{[\s\S]{0,600}?allow read: if isOwner\(uid\);/)
  })
  test('Storage: no folder readable by everyone can be listed by everyone', () => {
    expect(storage).not.toMatch(/allow read: if isSignedIn\(\);/)
    expect((storage.match(/allow get: if isSignedIn\(\);/g) || []).length).toBe(8)
  })
})

describe('Android: Admin versionCode for Play uploads', () => {
  test('both apps take versionCode/versionName from Gradle properties, with the old values as defaults', () => {
    const adm = read('admin-app/android/app/build.gradle')
    expect(adm).toMatch(/findProperty\('campinityAdminVersionCode'\) \?: '1'/)
    expect(adm).toMatch(/versionCode campinityAdminVersionCode/)
    expect(adm).not.toMatch(/versionCode 1\b/)
    expect(read('android/app/build.gradle')).toMatch(/findProperty\('campinityVersionCode'\)/)
  })
})
