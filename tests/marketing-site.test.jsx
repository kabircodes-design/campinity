// Public website (src/marketing): the Google Play link guard, the
// "Coming soon" vs store-badge states, the hero CTA for signed-out vs
// signed-in visitors, and the website's own light/dark theme. Firebase is
// not touched (AuthContext is mocked).
import { afterEach, describe, expect, test, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

// The first render compiles the whole marketing site (cold), which can
// take longer than Vitest's 5 s default on a busy machine.
vi.setConfig({ testTimeout: 30000 })

const SRC = vi.hoisted(() => process.env.SRC_DIR)
const authState = vi.hoisted(() => ({ user: null }))
vi.mock(`${SRC}/context/AuthContext.jsx`, () => ({ useAuth: () => ({ user: authState.user, profile: null, loading: false }) }))

afterEach(() => {
  cleanup()
  window.localStorage.clear()
  document.documentElement.removeAttribute('data-site-theme')
  document.documentElement.classList.remove('dark')
  window.matchMedia = realMatchMedia
  authState.user = null
  vi.unstubAllEnvs()
  vi.resetModules()
})

const realMatchMedia = window.matchMedia
function systemPrefers(scheme) {
  window.matchMedia = (query) => ({
    matches: query.includes('prefers-color-scheme: dark') ? scheme === 'dark' : false,
    media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}
  })
}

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

describe('Website theme', () => {
  const heroScreen = () => screen.getByRole('img', { name: /home feed: stories from classmates/i }).getAttribute('src')
  const toggle = () => screen.getByRole('button', { name: /switch to (light|dark) theme/i })

  test('first visit follows the system preference (light)', async () => {
    systemPrefers('light')
    await renderSite()
    expect(document.documentElement.getAttribute('data-site-theme')).toBe('light')
    expect(heroScreen()).toBe('/marketing/screens/home.webp')
    expect(toggle().getAttribute('aria-label')).toBe('Switch to dark theme')
    expect(window.localStorage.getItem('campinity:siteTheme')).toBeNull()
  })

  test('first visit follows the system preference (dark)', async () => {
    systemPrefers('dark')
    await renderSite()
    expect(document.documentElement.getAttribute('data-site-theme')).toBe('dark')
    expect(heroScreen()).toBe('/marketing/screens/home-dark.webp')
  })

  test('the toggle switches theme, saves it, and leaves the app theme alone', async () => {
    systemPrefers('light')
    window.localStorage.setItem('campinity:appearanceMode', 'light')
    await renderSite()
    await act(async () => { fireEvent.click(toggle()) })
    expect(document.documentElement.getAttribute('data-site-theme')).toBe('dark')
    expect(window.localStorage.getItem('campinity:siteTheme')).toBe('dark')
    expect(toggle().getAttribute('aria-label')).toBe('Switch to light theme')
    expect(heroScreen()).toBe('/marketing/screens/home-dark.webp')
    // The web app's own appearance setting is untouched.
    expect(window.localStorage.getItem('campinity:appearanceMode')).toBe('light')
    expect(document.documentElement.classList.contains('dark')).toBe(false)
  })

  test('a saved choice wins over the system preference', async () => {
    systemPrefers('dark')
    window.localStorage.setItem('campinity:siteTheme', 'light')
    await renderSite()
    expect(document.documentElement.getAttribute('data-site-theme')).toBe('light')
  })

  test('an invalid saved value falls back to the system preference', async () => {
    systemPrefers('dark')
    window.localStorage.setItem('campinity:siteTheme', 'purple')
    await renderSite()
    expect(document.documentElement.getAttribute('data-site-theme')).toBe('dark')
  })
})
