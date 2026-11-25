/**
 * Public website settings (build-time, from Vercel / .env):
 *
 *   VITE_PLAY_STORE_URL  — the official Google Play listing. Leave unset
 *                          until the app is live: the site then shows a
 *                          "Coming soon to Google Play" state and points
 *                          people to the web app instead. Only an
 *                          https://play.google.com/ link is accepted —
 *                          the site never offers an APK download.
 *   VITE_SUPPORT_EMAIL   — public support address (footer, legal pages).
 */
export function safePlayUrl(raw) {
  const value = (raw || '').trim()
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && url.hostname === 'play.google.com' ? url.toString() : ''
  } catch {
    return ''
  }
}

export const PLAY_STORE_URL = safePlayUrl(import.meta.env.VITE_PLAY_STORE_URL)
export const APP_AVAILABLE = Boolean(PLAY_STORE_URL)
export const SUPPORT_EMAIL = (import.meta.env.VITE_SUPPORT_EMAIL || '').trim()

export const SOCIAL_LINKS = [
  { name: 'Instagram', href: 'https://instagram.com/campinity.xyz' },
  { name: 'LinkedIn', href: 'https://linkedin.com/company/campinity' },
  { name: 'X', href: 'https://x.com/campinity' }
]

// Real screens of the app (captured by tests/e2e/marketing-screens.mjs on
// the local test environment, with fictional demo students).
const s = (name) => `/marketing/screens/${name}.webp`
export const SCREENS = {
  home: s('home'),
  homeDark: s('home-dark'),
  chat: s('chat'),
  chatDark: s('chat-dark'),
  story: s('story'),
  radar: s('radar'),
  profile: s('profile'),
  community: s('community'),
  notifications: s('notifications'),
  post: s('post')
}
