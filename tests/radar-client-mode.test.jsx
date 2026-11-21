// The app must use the server-side radarNearby lookup by default: the release
// rules make other people's radarLocations unreadable, and the legacy path
// read everyone's exact coordinates.
import { afterEach, describe, expect, test, vi } from 'vitest'

const SRC = vi.hoisted(() => process.env.SRC_DIR)
vi.mock(`${SRC}/firebase/firebase.js`, () => ({ auth: {}, db: {}, storage: {}, default: {} }))

afterEach(() => { vi.unstubAllEnvs(); vi.resetModules() })

describe('Radar mode', () => {
  test('secure (server-side distances) is the default when the flag is unset', async () => {
    vi.stubEnv('VITE_SECURE_RADAR', '')
    const { SECURE_RADAR } = await import(`${SRC}/radar/radarLocationService.js`)
    expect(SECURE_RADAR).toBe(true)
  })
  test('only an explicit "false" opts back into the legacy direct-read path', async () => {
    vi.stubEnv('VITE_SECURE_RADAR', 'false')
    const { SECURE_RADAR } = await import(`${SRC}/radar/radarLocationService.js`)
    expect(SECURE_RADAR).toBe(false)
  })
})
