// Phase 4A · WS11 App Check, MONITOR-ONLY (decision D8). Nothing may enforce
// App Check by default (existing users and old app versions keep working):
//  - Functions: enforcement only when APP_CHECK_ENFORCE === 'true' (unset in
//    every environment today); every user-facing callable goes through the
//    monitoring wrapper (logs a ~2% sample of calls without a token);
//  - Web client: App Check starts only when a reCAPTCHA Enterprise site key is
//    configured (none is), and never in the Android app (needs the Play
//    Integrity plugin first).
// Enforcement is a separate, owner-approved step (docs/APP_CHECK_ROLLOUT.md).
import { describe, expect, test, vi } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const SRC = vi.hoisted(() => process.env.SRC_DIR)
const native = vi.hoisted(() => ({ value: false }))
vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => native.value } }))
const ROOT = path.resolve(SRC, '..')
const INDEX = fs.readFileSync(path.join(ROOT, 'functions', 'functions', 'index.js'), 'utf8')

describe('Functions: App Check is monitor-only by default', () => {
  test('enforcement requires an explicit APP_CHECK_ENFORCE=true', () => {
    expect(INDEX).toMatch(/const APP_CHECK_ENFORCE = process\.env\.APP_CHECK_ENFORCE === 'true'/)
    expect(INDEX).toMatch(/enforceAppCheck: APP_CHECK_ENFORCE/)
    expect(INDEX).not.toMatch(/enforceAppCheck:\s*true/)
  })
  test('no environment file in the repo turns enforcement on', () => {
    const dir = path.join(ROOT, 'functions', 'functions')
    for (const f of fs.readdirSync(dir).filter((n) => n.startsWith('.env'))) {
      expect(fs.readFileSync(path.join(dir, f), 'utf8')).not.toMatch(/APP_CHECK_ENFORCE\s*=\s*true/)
    }
  })
  test('every user-facing callable uses the monitoring wrapper (onCall), Admin ones the device-bound onAdminCall', () => {
    const direct = [...INDEX.matchAll(/^exports\.(\w+) = baseOnCall\(/gm)].map((m) => m[1])
    expect(direct).toEqual([])
    for (const name of ['createGroupChat', 'addGroupMembers', 'radarNearby', 'getPrivateMediaUrls', 'moderateProfilePhoto', 'deleteMyAccount']) {
      expect(INDEX).toMatch(new RegExp(`^exports\\.${name} = onCall\\(`, 'm'))
    }
  })
})

describe('Web client: App Check only starts when configured', () => {
  test('no site key -> not initialised (nothing to enforce, nothing breaks)', async () => {
    const { setupAppCheck } = await import(`${SRC}/firebase/appCheck.js`)
    await expect(setupAppCheck({})).resolves.toBeNull()
  })
  test('the Android app never starts web App Check (needs the Play Integrity plugin first)', async () => {
    vi.stubEnv('VITE_APPCHECK_RECAPTCHA_SITE_KEY', 'test-key')
    native.value = true
    vi.resetModules()
    const { setupAppCheck } = await import(`${SRC}/firebase/appCheck.js`)
    await expect(setupAppCheck({})).resolves.toBeNull()
    vi.unstubAllEnvs()
    native.value = false
  })
})
