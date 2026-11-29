// Phase 2D — pre-deployment safety fixes (local), client/tooling side:
//  F3  the three missing indexes are in firestore.indexes.json, additively;
//      the preflight fails if any index the code needs is missing;
//  F5  no default Firebase project; every data script needs --project and
//      every write needs --execute + --confirm=<same project>;
//  F8  the evidence panel uses the unified legal-hold control (reason required);
//  F10 the scheduled cleanup is its own approved deploy step; the retention
//      preview is read-only.
// Server side: tests/rules/phase2d.emulator.test.mjs.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import path from 'node:path'

const SRC = vi.hoisted(() => process.env.SRC_DIR)
const m = vi.hoisted(() => ({ calls: [], holds: [], evidence: null }))
vi.mock(`${SRC}/admin/hooks/useAdminSession.jsx`, () => ({ useAdminSession: () => ({ sessionToken: 'tok' }) }))
vi.mock(`${SRC}/admin/services/adminCallable.js`, () => ({
  callAdmin: async (name, data) => {
    m.calls.push([name, data])
    if (name === 'adminListRecordHolds') return { items: m.holds }
    if (name === 'adminGetEvidence') return { evidence: m.evidence }
    return { kind: data.kind, recordId: data.recordId, legalHold: data.hold }
  }
}))

const REPO = path.resolve(SRC, '..')
const preflight = await import(`${REPO}/scripts/release/preflight.mjs`)
const { default: LegalHoldControl } = await import(`${SRC}/admin/components/LegalHoldControl.jsx`)
const { default: AdminLegalHoldsPage } = await import(`${SRC}/admin/pages/AdminLegalHoldsPage.jsx`)
const { default: EvidencePanel } = await import(`${SRC}/admin/components/EvidencePanel.jsx`)
const { ACTION_LABELS } = await import(`${SRC}/admin/utils/auditLogFormat.js`)
const read = (f) => readFileSync(path.join(REPO, f), 'utf8')
const REASON = 'Police request, reference 42'

beforeEach(() => { m.calls = []; m.holds = []; m.evidence = null })
afterEach(cleanup)

describe('F3: indexes the code needs', () => {
  const ix = JSON.parse(read('firestore.indexes.json'))
  test('the three missing entries are present', () => {
    const fieldsOf = (c) => ix.indexes.filter((i) => i.collectionGroup === c).map((i) => i.fields.map((f) => `${f.fieldPath}:${f.order}`).join(','))
    expect(fieldsOf('announcements')).toContain('collegeId:ASCENDING,createdAt:DESCENDING')
    expect(fieldsOf('communities')).toContain('collegeId:ASCENDING,membersCount:DESCENDING')
    const cf = ix.fieldOverrides.find((o) => o.collectionGroup === 'closeFriends' && o.fieldPath === 'uid')
    expect(cf.indexes).toContainEqual({ order: 'ASCENDING', queryScope: 'COLLECTION_GROUP' })
    // The collection-scope defaults stay (an override replaces them otherwise).
    expect(cf.indexes).toContainEqual({ order: 'ASCENDING', queryScope: 'COLLECTION' })
    expect(cf.indexes).toContainEqual({ order: 'DESCENDING', queryScope: 'COLLECTION' })
  })
  test('additive only: every index and override that was there before is still there (Phase 2E adds two more: 62 / 3)', () => {
    expect(ix.indexes).toHaveLength(62)
    expect(ix.fieldOverrides).toHaveLength(3)
    expect(preflight.indexProblems(ix)).toEqual([])
  })
  test('the preflight reports a missing required index', () => {
    const without = { ...ix, indexes: ix.indexes.filter((i) => i.collectionGroup !== 'communities') }
    expect(preflight.indexProblems(without)).toEqual(['index communities(collegeId, membersCount)'])
    const noCg = { ...ix, fieldOverrides: ix.fieldOverrides.filter((o) => o.collectionGroup !== 'closeFriends') }
    expect(preflight.indexProblems(noCg)).toEqual(['collection-group override closeFriends.uid'])
  })
})

describe('F5: no accidental production targeting', () => {
  test('.firebaserc has no default project; the aliases stay explicit', () => {
    const rc = JSON.parse(read('.firebaserc'))
    expect(rc.projects.default).toBeUndefined()
    expect(rc.projects).toEqual({ prod: 'campinity-app', e2e: 'demo-campinity-e2e' })
    expect(preflight.firebasercProblems(rc)).toEqual([])
    expect(preflight.firebasercProblems({ projects: { default: 'campinity-app' } })[0]).toMatch(/default project \(campinity-app\)/)
  })
  test('a remembered `firebase use` project for this folder is reported (demo projects are fine)', () => {
    expect(preflight.activeProjectProblem({ activeProjects: { [REPO]: 'campinity-app' } }, REPO)).toMatch(/firebase use --clear/)
    expect(preflight.activeProjectProblem({ activeProjects: { [REPO.toUpperCase()]: 'prod' } }, REPO)).toMatch(/"prod"/)
    expect(preflight.activeProjectProblem({ activeProjects: { [REPO]: 'demo-campinity-e2e' } }, REPO)).toBeNull()
    expect(preflight.activeProjectProblem({ activeProjects: { '/elsewhere': 'campinity-app' } }, REPO)).toBeNull()
    expect(preflight.activeProjectProblem({}, REPO)).toBeNull()
  })
  test('every generated deploy command names the project', () => {
    const plan = preflight.functionsDeployPlan(read('functions/functions/index.js'))
    expect(plan.command).toMatch(/^firebase deploy --project campinity-app --only /)
  })

  // Each script must refuse BEFORE connecting anywhere: no project → refused; a
  // write without --confirm=<same project> → refused. (demo- ids never reach Google.)
  const run = (script, args) => spawnSync(process.execPath, [path.join(REPO, 'functions', 'scripts', script), ...args], { encoding: 'utf8', timeout: 60000 })
  const SCRIPTS = [
    ['backfill-marketplace-listings.cjs', ['--execute'], /Refusing to write/],
    ['backfill-private-community-posts.cjs', ['--execute'], /--execute needs --confirm/],
    ['migrate-public-email.cjs', ['--phase=copy', '--execute'], /Refusing to write/],
    ['revoke-media-tokens.cjs', ['--execute'], /Refusing to write/],
    ['recount-gamification.cjs', ['--execute'], /read-only/],
    ['retention-preview.cjs', ['--execute'], /read-only/]
  ]
  test.each(SCRIPTS)('%s: no --project → refused; write without confirmation → refused', (script, writeArgs, refusal) => {
    const noProject = run(script, writeArgs.filter((a) => a !== '--execute'))
    expect(noProject.status).not.toBe(0)
    expect(noProject.stderr + noProject.stdout).toMatch(/--project|read-only/)
    const unconfirmed = run(script, ['--project=demo-safety-test', ...writeArgs])
    expect(unconfirmed.status).not.toBe(0)
    expect(unconfirmed.stderr + unconfirmed.stdout).toMatch(refusal)
  }, 120000)
  test.each([['revoke-all'], ['rotate-password'], ['create-code', '--email=a@b.c']])('admin-device-owner %s: needs --project, then --confirm', (...cmd) => {
    const a = run('admin-device-owner.cjs', cmd)
    expect(a.status).not.toBe(0)
    expect(a.stderr + a.stdout).toMatch(/Pass --project/)
    const b = run('admin-device-owner.cjs', [...cmd, '--project=demo-safety-test'])
    expect(b.status).not.toBe(0)
    expect(b.stderr + b.stdout).toMatch(/Refusing to write: add --confirm=demo-safety-test/)
  }, 120000)
})

describe('F10: the scheduled cleanup is a deliberate, separate deploy step', () => {
  const index = read('functions/functions/index.js')
  test('excluded from the default plan with its reason; included only with --include-retention-cleanup', () => {
    const plan = preflight.functionsDeployPlan(index)
    expect(plan.deploy).not.toContain('scheduledRetentionCleanup')
    expect(plan.excluded.find((e) => e.name === 'scheduledRetentionCleanup').reason).toMatch(/retention-preview\.cjs/)
    expect(plan.command).not.toMatch(/functions:scheduledRetentionCleanup\b/)
    const withIt = preflight.functionsDeployPlan(index, { includeRetentionCleanup: true })
    expect(withIt.deploy).toContain('scheduledRetentionCleanup')
    expect(withIt.deploy).not.toContain('reportClientError') // flags are independent
    expect(preflight.OPT_IN_FLAGS.scheduledRetentionCleanup.flag).toBe('--include-retention-cleanup')
  })
  test('the job itself is unchanged: the same five parts, none touching legal-hold records except evidence (hold-aware)', () => {
    const job = index.slice(index.indexOf('exports.scheduledRetentionCleanup'), index.indexOf('exports.radarNearby'))
    expect([...job.matchAll(/^\s{6}(\w+): \(\) =>/gm)].map((x) => x[1])).toEqual(['stories', 'radar', 'quarantine', 'evidence', 'staleRings'])
    expect(job).not.toMatch(/retentionDraft|verificationRequests|profilePhotoSubmissions|achievement/)
  })
  test('the retention preview has no write path', () => {
    const src = read('functions/scripts/retention-preview.cjs')
    expect(src).not.toMatch(/\.(delete|set|update|add|commit|recursiveDelete)\(/)
  })
})

describe('legal-hold UI (F6 + F8)', () => {
  test('releasing a hold whose owner deleted their account warns that it completes the deletion', () => {
    render(<LegalHoldControl kind="verification" recordId="v1" initialHold initialReason={REASON} ownerAccountDeleted />)
    expect(screen.getByTestId('legal-hold-owner-deleted').textContent).toMatch(/Releasing this hold completes that deletion/)
  })
  test('the Legal holds page lists evidence holds and can place one by case ID', async () => {
    m.holds = [{ kind: 'evidence', id: 'post_p1_1', status: 'active', reason: REASON, setAtMs: Date.now() }, { kind: 'verification', id: 'v9', status: 'approved', reason: REASON, setAtMs: Date.now() - 1, ownerAccountDeleted: true }]
    render(<AdminLegalHoldsPage />)
    expect(await screen.findAllByTestId('legal-hold-row')).toHaveLength(2)
    expect(screen.getByText(/^Moderation evidence ·/)).toBeTruthy()
    expect(screen.getByText(/owner deleted their account/)).toBeTruthy()
    expect(screen.getByTestId('legal-hold-owner-deleted')).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Record type'), { target: { value: 'evidence' } })
    fireEvent.change(screen.getByLabelText('Record ID'), { target: { value: 'post_p2_1700000000000' } })
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
    expect(screen.getAllByTestId('legal-hold-control')).toHaveLength(3)
  })
  test('the evidence panel places a hold through the unified control, with a required reason', async () => {
    m.evidence = { caseId: 'case-1', legalHold: false, retainUntilMs: Date.now() + 1000, textSnapshot: 'removed text', media: [] }
    render(<EvidencePanel caseId="case-1" />)
    fireEvent.click(screen.getByRole('button', { name: 'View evidence' }))
    fireEvent.click(await screen.findByRole('button', { name: /Place legal hold/ }))
    fireEvent.change(screen.getByLabelText(/Why place a hold/), { target: { value: 'short' } })
    expect(screen.getByRole('button', { name: 'Place hold' }).disabled).toBe(true)
    fireEvent.change(screen.getByLabelText(/Why place a hold/), { target: { value: REASON } })
    fireEvent.click(screen.getByRole('button', { name: 'Place hold' }))
    await waitFor(() => expect(screen.getAllByText(/legal hold/i).length).toBeGreaterThan(0))
    expect(m.calls.find(([n]) => n === 'adminSetRecordHold')).toEqual(['adminSetRecordHold', { sessionToken: 'tok', kind: 'evidence', recordId: 'case-1', hold: true, reason: REASON }])
    expect(m.calls.some(([n]) => n === 'adminSetEvidenceHold')).toBe(false)
    await waitFor(() => expect(screen.getByText('Legal hold')).toBeTruthy()) // the panel badge follows the change
  })
  test('audit-log labels exist for every hold action', () => {
    for (const a of ['legal_hold_placed', 'legal_hold_released', 'evidence_hold_set', 'evidence_hold_released', 'account_deletion_kept_for_legal_hold']) expect(ACTION_LABELS[a], a).toBeTruthy()
  })
})
