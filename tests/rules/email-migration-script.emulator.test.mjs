// functions/scripts/migrate-public-email.cjs, run as a real child process
// against the Firestore emulator (demo project — never production).
// Proves the dry run writes nothing and never prints an email address, and
// that copy -> remove -> restore behave as documented.
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import path from 'node:path'

const here = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(here, '..', '..')
const require = createRequire(path.join(ROOT, 'functions', 'functions', 'index.js'))
const PORT = Number(process.env.FIRESTORE_EMULATOR_PORT || 8089)
const PROJECT = 'demo-campinity-rules'
process.env.FIRESTORE_EMULATOR_HOST = `127.0.0.1:${PORT}`
const admin = require('firebase-admin')
const app = admin.initializeApp({ projectId: PROJECT }, 'email-migration-test')
const db = app.firestore()

const EMAILS = ['one@campus.test', 'three@campus.test', 'four@campus.test', 'four-other@campus.test']
const script = (...args) => spawnSync(process.execPath, [path.join(ROOT, 'functions', 'scripts', 'migrate-public-email.cjs'), `--project=${PROJECT}`, ...args], {
  encoding: 'utf8', env: { ...process.env, FIRESTORE_EMULATOR_HOST: `127.0.0.1:${PORT}`, GOOGLE_APPLICATION_CREDENTIALS: '' }
})
const pub = async (uid) => (await db.doc(`users/${uid}`).get()).data()?.email
const priv = async (uid) => (await db.doc(`users/${uid}/private/account`).get()).data()?.email
const noEmailsIn = (out) => EMAILS.forEach((e) => expect(out).not.toContain(e))

beforeEach(async () => {
  await fetch(`http://127.0.0.1:${PORT}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' })
  await db.doc('users/u1').set({ displayName: 'One', email: 'one@campus.test' }) // exposed, no private copy
  await db.doc('users/u2').set({ displayName: 'Two' }) // nothing exposed
  await db.doc('users/u3').set({ displayName: 'Three', email: 'three@campus.test' })
  await db.doc('users/u3/private/account').set({ email: 'three@campus.test' }) // already copied
  await db.doc('users/u4').set({ displayName: 'Four', email: 'four@campus.test' })
  await db.doc('users/u4/private/account').set({ email: 'four-other@campus.test' }) // conflict
})
afterAll(async () => { await app.delete() })

describe('migrate-public-email.cjs', () => {
  test('DRY RUN (default): counts exposure, writes nothing, prints no email address', async () => {
    const r = script('--phase=copy')
    expect(r.status).toBe(0)
    expect(r.stdout).toMatch(/DRY RUN phase=copy/)
    expect(r.stdout).toMatch(/copy: 1/)
    expect(r.stdout).toMatch(/skip:no-public-email: 1/)
    expect(r.stdout).toMatch(/skip:already-copied: 1/)
    expect(r.stdout).toMatch(/conflict:private-email-differs: 1/)
    expect(r.stdout).toMatch(/u4 \(private-email-differs\)/) // uid only, for manual review
    expect(r.stdout).toMatch(/Nothing was written/)
    expect(r.stdout).toMatch(/accounts whose email is currently public: 3/)
    expect(r.stdout).toMatch(/credentials=emulator/)
    noEmailsIn(r.stdout + r.stderr)
    expect(await priv('u1')).toBeUndefined()
    expect(await pub('u1')).toBe('one@campus.test')
  })

  test('writing requires --execute AND --confirm=<project>', async () => {
    const r = script('--phase=copy', '--execute')
    expect(r.status).not.toBe(0)
    expect(r.stderr + r.stdout).toMatch(/--confirm=/)
    expect(await priv('u1')).toBeUndefined()
  })

  test('copy -> remove: public emails gone, private copies kept, conflicts untouched', async () => {
    expect(script('--phase=copy', '--execute', `--confirm=${PROJECT}`).status).toBe(0)
    expect(await priv('u1')).toBe('one@campus.test')
    const r = script('--phase=remove', '--execute', `--confirm=${PROJECT}`)
    expect(r.status).toBe(0)
    noEmailsIn(r.stdout + r.stderr)
    expect(await pub('u1')).toBeUndefined()
    expect(await pub('u3')).toBeUndefined()
    expect(await pub('u4')).toBe('four@campus.test') // copy-mismatch: blocked, left for manual review
    expect((await db.doc('users/u1').get()).data().displayName).toBe('One') // nothing else touched
  })

  test('remove is blocked where no private copy exists (nothing can be lost)', async () => {
    const r = script('--phase=remove', '--execute', `--confirm=${PROJECT}`)
    expect(r.stdout).toMatch(/blocked:no-private-copy: 1/)
    expect(await pub('u1')).toBe('one@campus.test')
  })

  test('restore (rollback) puts removed emails back from the private copy', async () => {
    script('--phase=copy', '--execute', `--confirm=${PROJECT}`)
    script('--phase=remove', '--execute', `--confirm=${PROJECT}`)
    expect(script('--phase=restore', '--execute', `--confirm=${PROJECT}`).status).toBe(0)
    expect(await pub('u1')).toBe('one@campus.test')
    expect(await pub('u3')).toBe('three@campus.test')
  })

  test('re-running a phase is a no-op', async () => {
    script('--phase=copy', '--execute', `--confirm=${PROJECT}`)
    const again = script('--phase=copy', '--execute', `--confirm=${PROJECT}`)
    expect(again.stdout).not.toMatch(/^\s+copy: /m)
  })
})
