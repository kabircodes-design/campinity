// Phase 4A · WS5 Radar UI (decision D5): Radar is OFF by default (an unset
// preference is off), turning it on needs an explicit consent step, and
// unverified / suspended / restricted users can't turn it on. The server
// (radarNearby, tests/rules/phase4a-radar.emulator.test.mjs) is the real
// enforcement; this covers what the user sees and writes.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

const SRC = vi.hoisted(() => process.env.SRC_DIR)
const m = vi.hoisted(() => ({ profile: null, writes: [], presenceEnabled: [] }))

vi.mock(`${SRC}/firebase/firebase.js`, () => ({ auth: { currentUser: { uid: 'me' } }, db: {}, storage: {}, default: {} }))
vi.mock(`${SRC}/firebase/profileService.js`, () => ({ updateUserProfile: async (uid, data) => { m.writes.push(data) } }))
vi.mock(`${SRC}/radar/useProfileOnce.js`, () => ({ useProfile: () => ({ profile: m.profile, loading: false }) }))
vi.mock(`${SRC}/radar/useRadarPresence.js`, () => ({
  useRadarPresence: (_uid, _p, enabled) => {
    m.presenceEnabled.push(enabled)
    return { status: 'idle', currentPosition: null, locationError: null, matches: [], loading: false, matchesError: '', retryLocation: () => {}, retryMatches: () => {} }
  }
}))
vi.mock(`${SRC}/radar/RadarScanner.jsx`, () => ({ default: () => null }))
vi.mock(`${SRC}/radar/RadarUserCard.jsx`, () => ({ default: () => null }))
vi.mock(`${SRC}/radar/RadarProfileSheet.jsx`, () => ({ default: () => null }))

const { MemoryRouter } = await import('react-router-dom')
const { default: RadarPage } = await import(`${SRC}/pages/RadarPage.jsx`)

const VERIFIED = { verifiedCampus: true, collegeId: 'c1', displayName: 'Me' }
beforeEach(() => { m.profile = null; m.writes = []; m.presenceEnabled = [] })
afterEach(cleanup)
const renderPage = () => render(<MemoryRouter><RadarPage /></MemoryRouter>)
const toggle = () => screen.getByRole('switch', { name: 'Visible on Radar' })

describe('Radar is off by default', () => {
  test('an existing user who never chose (radarVisible unset) is OFF: no location sharing starts', () => {
    m.profile = { ...VERIFIED }
    renderPage()
    expect(toggle().getAttribute('aria-checked')).toBe('false')
    expect(screen.getAllByText('Radar is off').length).toBeGreaterThan(0)
    expect(m.presenceEnabled.every((e) => e === false)).toBe(true)
  })
  test('an explicit opt-in is ON', () => {
    m.profile = { ...VERIFIED, radarVisible: true }
    renderPage()
    expect(toggle().getAttribute('aria-checked')).toBe('true')
    expect(m.presenceEnabled.at(-1)).toBe(true)
  })
})

describe('turning Radar on requires consent', () => {
  test('the first tap only shows the consent step; nothing is written', () => {
    m.profile = { ...VERIFIED }
    renderPage()
    fireEvent.click(toggle())
    expect(screen.getByRole('alertdialog').textContent).toMatch(/exact location is never shown/i)
    expect(m.writes).toEqual([])
  })
  test('"Not now" keeps it off', () => {
    m.profile = { ...VERIFIED }
    renderPage()
    fireEvent.click(toggle())
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(m.writes).toEqual([])
    expect(toggle().getAttribute('aria-checked')).toBe('false')
  })
  test('"Turn on Radar" saves the explicit opt-in', async () => {
    m.profile = { ...VERIFIED }
    renderPage()
    fireEvent.click(toggle())
    fireEvent.click(screen.getByRole('button', { name: 'Turn on Radar' }))
    await waitFor(() => expect(m.writes).toEqual([{ radarVisible: true }]))
  })
  test('turning it off is immediate (no consent needed)', async () => {
    m.profile = { ...VERIFIED, radarVisible: true }
    renderPage()
    fireEvent.click(toggle())
    await waitFor(() => expect(m.writes).toEqual([{ radarVisible: false }]))
  })
})

describe('only eligible users can turn Radar on', () => {
  test.each([
    ['unverified', { collegeId: 'c1', verifiedCampus: false, radarVisible: true }],
    ['suspended', { ...VERIFIED, radarVisible: true, moderationStatus: 'suspended' }],
    ['restricted', { ...VERIFIED, radarVisible: true, moderationStatus: 'restricted' }]
  ])('%s: switch disabled, shown as off, explained', (_n, profile) => {
    m.profile = profile
    renderPage()
    expect(toggle().disabled).toBe(true)
    expect(toggle().getAttribute('aria-checked')).toBe('false')
    expect(screen.getByText('Verify your campus to use Radar.')).toBeTruthy()
    expect(m.presenceEnabled.every((e) => e === false)).toBe(true)
  })
})
