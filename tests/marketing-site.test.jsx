// Public website (src/marketing): the Google Play link guard, the
// "Coming soon" vs store-badge states, and the hero CTA for signed-out vs
// signed-in visitors. Firebase is not touched (AuthContext is mocked).
import { afterEach, describe, expect, test, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

const SRC = vi.hoisted(() => process.env.SRC_DIR)
const authState = vi.hoisted(() => ({ user: null }))
vi.mock(`${SRC}/context/AuthContext.jsx`, () => ({ useAuth: () => ({ user: authState.user, profile: null, loading: false }) }))

afterEach(() => {
  cleanup()
  authState.user = null
  vi.unstubAllEnvs()
  vi.resetModules()
})

async function renderSite() {
  const { default: MarketingSite } = await import(`${SRC}/marketing/MarketingSite.jsx`)
  render(<MemoryRouter><MarketingSite /></MemoryRouter>)
}

describe('safePlayUrl', () => {
  test('accepts only an https Google Play link', async () => {
    const { safePlayUrl } = await import(`${SRC}/marketing/config.js`)
    expect(safePlayUrl('https://play.google.com/store/apps/details?id=com.campinity.app')).toBe('https://play.google.com/store/apps/details?id=com.campinity.app')
    expect(safePlayUrl('  https://play.google.com/store/apps/details?id=x  ')).toBe('https://play.google.com/store/apps/details?id=x')
    for (const bad of ['', undefined, 'http://play.google.com/x', 'https://example.com/campinity.apk', 'https://play.google.com.evil.test/x', 'javascript:alert(1)', 'not a url']) {
      expect(safePlayUrl(bad)).toBe('')
    }
  })
})

describe('Get the app section', () => {
  test('without a Play listing it says "coming soon" and offers the web app — no download link', async () => {
    vi.stubEnv('VITE_PLAY_STORE_URL', '')
    await renderSite()
    expect(screen.getByRole('note', { name: /coming soon to google play/i })).toBeTruthy()
    expect(screen.queryByRole('link', { name: /get campinity on google play/i })).toBeNull()
    const hrefs = screen.getAllByRole('link').map((a) => a.getAttribute('href') || '')
    expect(hrefs.some((h) => /\.apk(\?|$)/i.test(h))).toBe(false)
    expect(hrefs).toContain('/signup')
  })

  test('with a Play listing it links to it in a new tab', async () => {
    vi.stubEnv('VITE_PLAY_STORE_URL', 'https://play.google.com/store/apps/details?id=com.campinity.app')
    await renderSite()
    const badge = screen.getByRole('link', { name: /get campinity on google play/i })
    expect(badge.getAttribute('href')).toBe('https://play.google.com/store/apps/details?id=com.campinity.app')
    expect(badge.getAttribute('target')).toBe('_blank')
    expect(badge.getAttribute('rel')).toContain('noopener')
  })

  test('a non-Play URL is ignored and the page stays in "coming soon"', async () => {
    vi.stubEnv('VITE_PLAY_STORE_URL', 'https://example.com/campinity.apk')
    await renderSite()
    expect(screen.getByRole('note', { name: /coming soon to google play/i })).toBeTruthy()
  })
})

describe('Hero', () => {
  test('shows the tagline and sends signed-out visitors to sign up', async () => {
    await renderSite()
    const h1 = screen.getByRole('heading', { level: 1 })
    expect(h1.textContent).toMatch(/Find Your Campus\.\s*Find Your People\./)
    const explore = screen.getAllByRole('link', { name: /explore campinity/i })
    expect(explore[0].getAttribute('href')).toBe('/signup')
    expect(screen.getAllByRole('link', { name: /get the app/i })[0].getAttribute('href')).toBe('#get-the-app')
  })

  test('signed-in visitors get "Open Campinity" into the app', async () => {
    authState.user = { uid: 'alice' }
    await renderSite()
    const open = screen.getAllByRole('link', { name: /open campinity/i })
    expect(open[0].getAttribute('href')).toBe('/home')
  })
})
