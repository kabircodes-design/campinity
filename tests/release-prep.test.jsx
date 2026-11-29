// Phase 2B — release infrastructure preparation, client/local side:
//  - release preflight (scripts/release/preflight.mjs): the Functions deploy
//    plan is derived from the code, env-flag and key-path safety checks;
//  - release signing: keys and their passwords can't enter Git, the shared
//    Gradle script refuses unsafe configurations and never prints secrets;
//  - legal holds: the Admin control + Legal holds page (server side:
//    tests/rules/legal-holds.emulator.test.mjs).
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import path from 'node:path'

const SRC = vi.hoisted(() => process.env.SRC_DIR)
const m = vi.hoisted(() => ({ calls: [], holds: [], fail: null }))
vi.mock(`${SRC}/admin/hooks/useAdminSession.jsx`, () => ({ useAdminSession: () => ({ sessionToken: 'tok' }) }))
vi.mock(`${SRC}/admin/services/adminCallable.js`, () => ({
  callAdmin: async (name, data) => {
    m.calls.push([name, data])
    if (m.fail) throw new Error(m.fail)
    if (name === 'adminListRecordHolds') return { items: m.holds }
    return { kind: data.kind, recordId: data.recordId, legalHold: data.hold }
  }
}))

const REPO = path.resolve(SRC, '..')
const preflight = await import(`${REPO}/scripts/release/preflight.mjs`)
const { default: LegalHoldControl } = await import(`${SRC}/admin/components/LegalHoldControl.jsx`)
const { default: AdminLegalHoldsPage } = await import(`${SRC}/admin/pages/AdminLegalHoldsPage.jsx`)
const read = (f) => readFileSync(path.join(REPO, f), 'utf8')
const REASON = 'Appeal received from the student'

beforeEach(() => { m.calls = []; m.holds = []; m.fail = null })
afterEach(cleanup)

describe('preflight: Functions deploy plan derived from the code', () => {
  const index = read('functions/functions/index.js')
  const plan = preflight.functionsDeployPlan(index)

  test('every export is either deployed or deliberately excluded (no stale exclusions)', () => {
    const all = preflight.exportedFunctions(index)
    expect(plan.total).toBe(all.length)
    expect(plan.deploy.length + plan.excluded.length).toBe(all.length)
    expect(plan.unknownExclusions).toEqual([])
  })
  test('includes the 21 functions the old hand-written list had fallen behind on, plus the legal-hold callables', () => {
    const required = [
      'submitProfilePhoto', 'cancelProfilePhotoSubmission', 'adminListPhotoSubmissions', 'adminGetPhotoSubmissionPreview', 'adminReviewPhotoSubmission',
      'adminPushOnPhotoSubmission', 'adminPushOnReport', 'adminPushOnVerificationRequest', 'adminPushOnCollegeRequest', 'adminPushOnAchievement',
      'adminRegisterPushDevice', 'adminUnregisterPushDevice',
      'gamifyOnPostWritten', 'gamifyOnCommentWritten', 'gamifyOnFollowWritten', 'gamifyOnMemberWritten', 'gamifyOnStoryCreated',
      'gamifyOnSaveCreated', 'gamifyOnMessageCreated', 'gamifyOnLostFoundWritten', 'gamifyOnUserWritten',
      'adminSetRecordHold', 'adminListRecordHolds'
    ]
    expect(required.filter((n) => !plan.deploy.includes(n))).toEqual([])
  })
  test('excludes the 7 that need separate approval (Phase 2D adds the scheduled cleanup); crash reporting only with the explicit flag', () => {
    expect(plan.excluded.map((e) => e.name).sort()).toEqual(['createEmailVerification', 'getTurnCredentials', 'onPrivateMediaFinalized', 'reportClientError', 'resendEmailVerification', 'scheduledRetentionCleanup', 'verifyEmailVerificationToken'])
    expect(plan.command).not.toMatch(/functions:reportClientError\b/)
    expect(plan.command).toMatch(/^firebase deploy --project campinity-app --only functions:/)
    expect(plan.command).not.toMatch(/--only\s*$/)
    const withCrash = preflight.functionsDeployPlan(index, { includeCrashReporting: true })
    expect(withCrash.deploy).toContain('reportClientError')
    expect(withCrash.deploy).not.toContain('getTurnCredentials')
  })
  test('the retention draft is not wired into index.js (cleanup stays disabled)', () => {
    expect(index).not.toMatch(/retentionDraft/)
  })
})

describe('preflight: safety helpers', () => {
  test('parseEnv reads KEY=VALUE, strips quotes, ignores comments', () => {
    expect(preflight.parseEnv('# c\nA=1\nB="two"\n  C = \'3\'\nnot a line')).toEqual({ A: '1', B: 'two', C: '3' })
  })
  test('env flags: emulators only in test/local files, crash reporting and ads prototype never on', () => {
    expect(preflight.envFlagProblems('.env', { VITE_USE_FIREBASE_EMULATORS: 'true' })).toHaveLength(1)
    expect(preflight.envFlagProblems('.env.e2e.local', { VITE_USE_FIREBASE_EMULATORS: 'true' })).toEqual([])
    expect(preflight.envFlagProblems('.env.production', { VITE_CRASH_REPORTING: 'on' })[0]).toMatch(/crash reporting/)
    expect(preflight.envFlagProblems('.env.production', { VITE_CRASH_REPORTING: 'on' }, { allowCrashReporting: true })).toEqual([]) // activation mode only
    expect(preflight.envFlagProblems('.env', { VITE_ENABLE_ADS_PROTOTYPE: 'true' })[0]).toMatch(/ads/)
    expect(preflight.envFlagProblems('.env', { VITE_FIREBASE_API_KEY: 'x' })).toEqual([])
  })
  test('isInside detects a keystore inside the repository', () => {
    expect(preflight.isInside(path.join(REPO, 'android', 'upload.jks'), REPO)).toBe(true)
    expect(preflight.isInside(path.join(path.dirname(REPO), 'keys', 'upload.jks'), REPO)).toBe(false)
    expect(preflight.isInside(`${REPO}-other/upload.jks`, REPO)).toBe(false)
  })
  test('the real repository passes every check (warnings allowed); results never contain secret values', () => {
    const { results } = preflight.runChecks()
    expect(results.filter((r) => r.status === 'FAIL')).toEqual([])
    const env = preflight.parseEnv(read('.env'))
    const blob = JSON.stringify(results)
    for (const v of Object.values(env).filter((v) => v.length > 8)) expect(blob).not.toContain(v)
  })
})

describe('release signing hygiene', () => {
  const ignored = (p) => { try { execFileSync('git', ['check-ignore', '-q', p], { cwd: REPO, stdio: 'ignore' }); return true } catch { return false } }
  test('key files, keystore.properties and service-account JSON are gitignored; the templates are not', () => {
    for (const p of ['upload.jks', 'android/app/release.keystore', 'admin-app/android/keystore.properties', 'android/keystore.properties', 'x.p12', 'x.pepk', 'service-account.json', 'google-play-api.json']) expect(ignored(p), p).toBe(true)
    for (const p of ['android/keystore.properties.example', 'admin-app/android/keystore.properties.example']) expect(ignored(p), p).toBe(false)
  })
  test('templates hold placeholders only (no real passwords or in-repo paths)', () => {
    for (const f of ['android/keystore.properties.example', 'admin-app/android/keystore.properties.example']) {
      const t = read(f)
      expect(t).toMatch(/storePassword=<from your password manager>/)
      expect(t).not.toMatch(/storeFile=.*campinity-ui-restore/)
    }
  })
  test('both apps use the shared signing script; no inline signing config or hard-coded password remains', () => {
    const main = read('android/app/build.gradle')
    const adm = read('admin-app/android/app/build.gradle')
    expect(main).toMatch(/signingEnvPrefix = 'CAMPINITY_UPLOAD'/)
    expect(adm).toMatch(/signingEnvPrefix = 'CAMPINITY_ADMIN_UPLOAD'/)
    for (const g of [main, adm]) {
      expect(g).toMatch(/android-release-signing\.gradle/)
      expect(g).not.toMatch(/storePassword\s+['"]/)
    }
  })
  test('the shared script refuses unsafe setups and never prints passwords', () => {
    const s = read('android-release-signing.gradle')
    expect(s).toMatch(/INSIDE the repository/)
    expect(s).toMatch(/ABSOLUTE/)
    expect(s).toMatch(/allowUnsignedRelease/)
    expect(s).toMatch(/GradleException/)
    // Nothing is printed directly, and no message interpolates a secret or the key path.
    expect(s).not.toMatch(/println|logger\./)
    const messages = s.split(/\r?\n/).filter((l) => /signingProblems <<|GradleException|Release signing check failed/.test(l))
    expect(messages.length).toBeGreaterThanOrEqual(5)
    for (const line of messages) expect(line, line).not.toMatch(/\$\{?\s*release(StorePassword|KeyPassword|StoreFile|KeyAlias)/)
  })
})

describe('achievement certificates are preserved pending legal review (owner decision 2026-11-29)', () => {
  test('no retention module (scheduled or draft) references certificates', () => {
    for (const f of ['functions/functions/retentionCleanup.js', 'functions/functions/retentionDraft.js', 'functions/functions/legalHolds.js']) {
      expect(read(f), f).not.toMatch(/achievement|certificate/i)
    }
  })
  test('only account deletion (user-initiated) touches the certificate files; the review flow never deletes them', () => {
    const fnDir = path.join(REPO, 'functions/functions')
    const users = execFileSync('git', ['grep', '--untracked', '-l', 'achievementCertificates', '--', '*.js'], { cwd: fnDir, encoding: 'utf8' }).split(/\r?\n/).filter(Boolean).sort()
    expect(users).toEqual(['accountDeletion.js', 'index.js'])
    // index.js mentions the path only in the feature's doc comment.
    const index = read('functions/functions/index.js')
    expect(index.split(/\r?\n/).filter((l) => l.includes('achievementCertificates')).every((l) => /^\s*\*/.test(l))).toBe(true)
  })
  test('the decision is recorded as pending legal approval in the retention matrix and the register', () => {
    expect(read('docs/RETENTION_MATRIX.md')).toMatch(/achievement certificates[\s\S]{0,400}kept until legal review approves a retention policy/i)
    expect(read('docs/LEGAL_DECISIONS_REGISTER.md')).toMatch(/Achievement certificates[\s\S]{0,400}PRESERVED until legal review/)
  })
})

describe('legal hold control', () => {
  test('placing needs a reason (10+ chars); it calls adminSetRecordHold and shows the hold', async () => {
    const onChanged = vi.fn()
    render(<LegalHoldControl kind="verification" recordId="v1" onChanged={onChanged} />)
    expect(screen.getByText('No legal hold')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Place legal hold/ }))
    const box = screen.getByLabelText(/Why place a hold/)
    fireEvent.change(box, { target: { value: 'too short' } })
    expect(screen.getByRole('button', { name: 'Place hold' }).disabled).toBe(true)
    fireEvent.change(box, { target: { value: REASON } })
    fireEvent.click(screen.getByRole('button', { name: 'Place hold' }))
    await waitFor(() => expect(screen.getByTestId('legal-hold-on')).toBeTruthy())
    expect(m.calls).toEqual([['adminSetRecordHold', { sessionToken: 'tok', kind: 'verification', recordId: 'v1', hold: true, reason: REASON }]])
    expect(screen.getByText(`Reason: ${REASON}`)).toBeTruthy()
    expect(onChanged).toHaveBeenCalledWith(true)
  })
  test('releasing also needs a reason; a server error is shown and the state is kept', async () => {
    render(<LegalHoldControl kind="photoReview" recordId="p1" initialHold initialReason={REASON} />)
    fireEvent.click(screen.getByRole('button', { name: /Release hold/ }))
    fireEvent.change(screen.getByLabelText(/Why release the hold/), { target: { value: 'Appeal closed, upheld' } })
    m.fail = 'This record is not on legal hold.'
    fireEvent.click(screen.getByRole('button', { name: 'Release hold' }))
    expect((await screen.findByRole('alert')).textContent).toMatch(/not on legal hold/)
    expect(screen.getByTestId('legal-hold-on')).toBeTruthy()
    m.fail = null
    fireEvent.click(screen.getByRole('button', { name: 'Release hold' }))
    await waitFor(() => expect(screen.getByText('No legal hold')).toBeTruthy())
    expect(m.calls.at(-1)[1]).toMatchObject({ kind: 'photoReview', recordId: 'p1', hold: false })
  })
})

describe('Legal holds page', () => {
  test('lists active holds with release, and places a hold by record ID', async () => {
    m.holds = [{ kind: 'verification', id: 'v1', status: 'approved', reason: REASON, setAtMs: Date.now() }]
    render(<AdminLegalHoldsPage />)
    expect((await screen.findAllByTestId('legal-hold-row'))).toHaveLength(1)
    expect(screen.getByText(/Retention periods are drafts pending legal approval/)).toBeTruthy()
    const id = screen.getByLabelText('Record ID')
    fireEvent.change(id, { target: { value: '../bad' } })
    expect(screen.getByRole('button', { name: 'Continue' }).disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('Record type'), { target: { value: 'photoReview' } })
    fireEvent.change(id, { target: { value: 'sub_123' } })
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
    expect(screen.getAllByTestId('legal-hold-control')).toHaveLength(2)
  })
  test('empty state', async () => {
    render(<AdminLegalHoldsPage />)
    expect(await screen.findByTestId('no-legal-holds')).toBeTruthy()
  })
  test('registered in the Admin navigation and both review drawers', () => {
    expect(read('src/admin/components/AdminShell.jsx')).toMatch(/key: 'legal-holds', label: 'Legal holds'/)
    expect(read('src/pages/AdminPage.jsx')).toMatch(/'legal-holds': AdminLegalHoldsPage/)
    expect(read('src/admin/pages/AdminProfilePhotosPage.jsx')).toMatch(/<LegalHoldControl[^>]*kind="photoReview"/)
    expect(read('src/admin/components/VerificationReviewModal.jsx')).toMatch(/<LegalHoldControl[^>]*kind="verification"/)
  })
})
