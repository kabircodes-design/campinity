import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useState } from 'react'
import { flushSync } from 'react-dom'
import { Moon, Sun } from 'lucide-react'
import './siteTheme.css'

/**
 * Light/dark theme for the public website only.
 *
 * Deliberately separate from the web app's appearance setting
 * (src/theme/ThemeProvider.jsx: `campinity:appearanceMode` + the `.dark`
 * class). The website uses its own key and the `data-site-theme`
 * attribute on <html>, which only CSS scoped under `.mk` reads.
 *
 * - First visit: follows the system preference (and keeps following it
 *   until the visitor picks a theme).
 * - A manual choice is saved in localStorage and restored next time.
 * - index.html applies the same resolution before first paint, so there
 *   is no flash of the wrong theme.
 */
export const SITE_THEME_KEY = 'campinity:siteTheme'
export const SITE_THEME_COLOR = { dark: '#05070d', light: '#f7f8fb' }

function readStored() {
  try {
    const value = window.localStorage.getItem(SITE_THEME_KEY)
    return value === 'light' || value === 'dark' ? value : null
  } catch {
    return null
  }
}

function systemTheme() {
  return typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

function prefersReducedMotion() {
  return typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

export function resolveSiteTheme() {
  return readStored() || systemTheme()
}

const SiteThemeContext = createContext({ theme: 'dark', setTheme: () => {} })

export function SiteThemeProvider({ children }) {
  const [theme, setThemeState] = useState(resolveSiteTheme)
  const [chosen, setChosen] = useState(() => readStored() !== null)

  // Apply before paint on every change.
  useLayoutEffect(() => {
    document.documentElement.setAttribute('data-site-theme', theme)
    const meta = document.querySelector('meta[name="theme-color"]')
    if (meta) meta.setAttribute('content', SITE_THEME_COLOR[theme])
  }, [theme])

  // Leaving the website (e.g. into the app): give the browser bar back the
  // app's colour from index.html.
  useEffect(() => {
    const meta = document.querySelector('meta[name="theme-color"]')
    const original = meta && meta.getAttribute('data-app-content')
    return () => {
      if (meta && original) meta.setAttribute('content', original)
    }
  }, [])

  // Until the visitor picks a theme, follow the system setting live.
  useEffect(() => {
    if (chosen || !window.matchMedia) return undefined
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const onChange = (event) => setThemeState(event.matches ? 'dark' : 'light')
    media.addEventListener?.('change', onChange)
    return () => media.removeEventListener?.('change', onChange)
  }, [chosen])

  const setTheme = useCallback((next, origin) => {
    if (next !== 'light' && next !== 'dark') return
    try {
      window.localStorage.setItem(SITE_THEME_KEY, next)
    } catch {
      // Storage blocked: the choice still applies for this visit.
    }
    setChosen(true)
    const apply = () => flushSync(() => setThemeState(next))
    const root = document.documentElement

    if (prefersReducedMotion()) {
      apply()
      return
    }

    // A circular reveal from the toggle where View Transitions exist…
    if (typeof document.startViewTransition === 'function') {
      root.classList.add('mk-vt')
      const transition = document.startViewTransition(apply)
      transition.ready
        .then(() => {
          const x = origin?.x ?? window.innerWidth / 2
          const y = origin?.y ?? 0
          const radius = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y))
          root.animate(
            { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
            { duration: 560, easing: 'cubic-bezier(0.2, 0.7, 0.2, 1)', pseudoElement: '::view-transition-new(root)' }
          )
        })
        .catch(() => {})
      transition.finished.finally(() => root.classList.remove('mk-vt'))
      return
    }

    // …otherwise a short colour cross-fade.
    root.classList.add('mk-theming')
    apply()
    window.setTimeout(() => root.classList.remove('mk-theming'), 450)
  }, [])

  const value = useMemo(() => ({ theme, setTheme }), [theme, setTheme])
  return <SiteThemeContext.Provider value={value}>{children}</SiteThemeContext.Provider>
}

export function useSiteTheme() {
  return useContext(SiteThemeContext)
}

/** Compact sun/moon switch for the navigation bar. */
export function ThemeToggle({ className = '' }) {
  const { theme, setTheme } = useSiteTheme()
  const next = theme === 'dark' ? 'light' : 'dark'
  const label = `Switch to ${next} theme`
  const onClick = (event) => {
    const rect = event.currentTarget.getBoundingClientRect()
    setTheme(next, { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 })
  }
  return (
    <button type="button" className={`mk-theme-toggle ${className}`} onClick={onClick} aria-label={label} title={label} data-theme-current={theme}>
      <Sun className="mk-theme-toggle__icon mk-theme-toggle__sun" aria-hidden="true" />
      <Moon className="mk-theme-toggle__icon mk-theme-toggle__moon" aria-hidden="true" />
    </button>
  )
}
