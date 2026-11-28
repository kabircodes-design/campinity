import { lazy, Suspense, useEffect, useLayoutEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { motion } from 'framer-motion'
import { Capacitor } from '@capacitor/core'
import { BadgeCheck, MessagesSquare, Users, WifiOff } from 'lucide-react'
import Logo from '../../components/Logo.jsx'
import { useTheme } from '../../theme/useTheme.js'
import { SiteThemeProvider, ThemeToggle, useSiteTheme } from '../../marketing/siteTheme.jsx'
import CampusBuddy from '../../mascot/CampusBuddy.jsx'
import { useDeviceOnline } from '../../net/connectivity.js'
import '../auth.css'
import '../auth-mobile.css'

// The website's 3D campus constellation, drawn only on wide screens where
// the brand panel is visible (its own small chunk).
const CampusConstellation = lazy(() => import('../../marketing/CampusConstellation.jsx'))

const ease = [0.16, 1, 0.3, 1]
const stagger = { hidden: {}, show: { transition: { staggerChildren: 0.08, delayChildren: 0.04 } } }
const item = { hidden: { opacity: 0, y: 12 }, show: { opacity: 1, y: 0, transition: { duration: 0.5, ease } } }

const POINTS = [
  { icon: BadgeCheck, text: 'Verified students from your campus' },
  { icon: MessagesSquare, text: 'Chats, calls, stories and posts' },
  { icon: Users, text: 'Communities, Marketplace and Lost & Found' }
]

function isNativeApp() {
  try {
    return Capacitor.isNativePlatform()
  } catch {
    return false
  }
}

function useMediaQuery(query) {
  const get = () => typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia(query).matches
  const [matches, setMatches] = useState(get)
  useEffect(() => {
    if (!window.matchMedia) return undefined
    const media = window.matchMedia(query)
    const onChange = () => setMatches(media.matches)
    media.addEventListener?.('change', onChange)
    return () => media.removeEventListener?.('change', onChange)
  }, [query])
  return matches
}

function BrandPanel({ theme, lead }) {
  const wide = useMediaQuery('(min-width: 1024px)')
  return (
    <aside className="au-panel" aria-label="About Campinity">
      <div className="au-panel__grid" aria-hidden="true" />
      {wide && (
        <Suspense fallback={null}>
          <CampusConstellation className="au-panel__canvas" theme={theme} />
        </Suspense>
      )}
      <p className="au-panel__title">
        <span className="block au-sheen">Find Your Campus.</span>
        <span className="block au-accent-text">Find Your People.</span>
      </p>
      <p className="au-panel__lead">{lead}</p>
      <ul className="au-points">
        {POINTS.map(({ icon: Icon, text }) => (
          <li key={text} className="au-point">
            <span className="au-point__icon" aria-hidden="true"><Icon className="w-4 h-4" /></span>
            {text}
          </li>
        ))}
      </ul>
    </aside>
  )
}

/** Phones only (Login / Sign up): its own layout; the desktop Shell is untouched. */
export const AUTH_MOBILE_QUERY = '(max-width: 767px)'
const MASCOT_MOOD = { login: 'welcome', signup: 'happy' }

// Theme for the frame, the website background while a 'site' page is on
// screen (see the <style> in index.html), and the document title.
function useThemeAndTitle(source, title, documentTitle) {
  const site = useSiteTheme()
  const { resolvedIsDark } = useTheme()
  const theme = source === 'site' ? site.theme : resolvedIsDark ? 'dark' : 'light'
  useLayoutEffect(() => {
    if (source !== 'site') return undefined
    const root = document.documentElement
    root.setAttribute('data-site-page', '')
    return () => root.removeAttribute('data-site-page')
  }, [source])
  const pageTitle = documentTitle || (typeof title === 'string' ? title : '')
  useEffect(() => {
    if (!pageTitle) return undefined
    const previous = document.title
    document.title = `${pageTitle} — Campinity`
    return () => {
      document.title = previous
    }
  }, [pageTitle])
  return theme
}

function MobileShell({ variant, source, eyebrow, title, subtitle, children, footer, showLegal, documentTitle }) {
  const theme = useThemeAndTitle(source, title, documentTitle)
  const online = useDeviceOnline()
  return (
    <div className="au au-m" data-au-theme={theme} data-au-layout="mobile" data-au-variant={variant}>
      <header className="au-m-hero">
        <div className="au-m-hero__grid" aria-hidden="true" />
        <div className="au-m-bar">
          <Link to="/" className="au-brand" aria-label="Campinity home">
            <Logo className="w-7 h-7" withWordmark forceDark={theme === 'dark'} forceLight={theme === 'light'} />
          </Link>
          {source === 'site' && <ThemeToggle />}
        </div>
        <div className="au-m-hero__body">
          <CampusBuddy mood={MASCOT_MOOD[variant] || 'welcome'} size={84} className="au-m-buddy" />
          <p className="au-m-tagline">
            <span className="au-sheen">Find Your Campus.</span>{' '}
            <span className="au-accent-text">Find Your People.</span>
          </p>
        </div>
        {!online && (
          <p role="status" className="au-m-offline" data-testid="auth-offline-pill">
            <WifiOff className="w-3.5 h-3.5" aria-hidden="true" />
            You're offline — check your connection
          </p>
        )}
      </header>

      <main className="au-m-sheet">
        <motion.div variants={stagger} initial="hidden" animate="show" className="au-m-column">
          {(eyebrow || title) && (
            <motion.div variants={item}>
              {eyebrow && <p className="au-eyebrow">{eyebrow}</p>}
              <h1 className="au-title">{title}</h1>
              {subtitle && <p className="au-subtitle">{subtitle}</p>}
            </motion.div>
          )}
          <motion.div variants={item} className="au-m-form">
            {children}
          </motion.div>
          {footer && (
            <motion.div variants={item} className="au-footer">
              {footer}
            </motion.div>
          )}
          {showLegal && (
            <motion.p variants={item} className="au-legal">
              By continuing you agree to Campinity’s{' '}
              <Link to="/legal/terms" className="au-link au-link--quiet">Terms</Link> and{' '}
              <Link to="/legal/privacy" className="au-link au-link--quiet">Privacy Policy</Link>.
            </motion.p>
          )}
        </motion.div>
      </main>
    </div>
  )
}

function Shell({ source, eyebrow, title, subtitle, children, footer, maxWidthClass, brandBody, showLegal, documentTitle }) {
  const theme = useThemeAndTitle(source, title, documentTitle)

  return (
    <div className="au" data-au-theme={theme}>
      <div className="au-shell">
        <div className="au-main">
          <header className="au-header">
            <Link to="/" className="au-brand" aria-label="Campinity home">
              <Logo className="w-8 h-8" withWordmark forceDark={theme === 'dark'} forceLight={theme === 'light'} />
            </Link>
            {source === 'site' && <ThemeToggle />}
          </header>

          <main className="au-body">
            <motion.div variants={stagger} initial="hidden" animate="show" className={`au-column ${maxWidthClass}`}>
              {(eyebrow || title) && (
                <motion.div variants={item}>
                  {eyebrow && <p className="au-eyebrow">{eyebrow}</p>}
                  <h1 className="au-title">{title}</h1>
                  {subtitle && <p className="au-subtitle">{subtitle}</p>}
                </motion.div>
              )}

              <motion.div variants={item} className="au-card">
                {children}
              </motion.div>

              {footer && (
                <motion.div variants={item} className="au-footer">
                  {footer}
                </motion.div>
              )}

              {showLegal && (
                <motion.p variants={item} className="au-legal">
                  By continuing you agree to Campinity’s{' '}
                  <Link to="/legal/terms" className="au-link au-link--quiet">Terms</Link> and{' '}
                  <Link to="/legal/privacy" className="au-link au-link--quiet">Privacy Policy</Link>.
                </motion.p>
              )}
            </motion.div>
          </main>
        </div>

        <BrandPanel theme={theme} lead={brandBody} />
      </div>
    </div>
  )
}

/**
 * Shared frame for every sign-in, sign-up and onboarding screen, in the
 * same visual language as the public website.
 *
 * Theme (`themeSource`):
 *  - 'site' (default; Login, Sign up, Forgot password): on the web these
 *    are the website's front door, so they share the website's light/dark
 *    choice and show its switch. That switch only ever writes the
 *    website's own setting (campinity:siteTheme) — never the app's.
 *  - 'app' (verify email, campus verification, create profile — the
 *    signed-in steps): follow the app's own appearance setting.
 *  - In the Android app every screen follows the app's setting (no switch).
 *
 * The page scrolls naturally (no inner scroll box), so the on-screen
 * keyboard can always bring the focused field into view on phones.
 *
 * `mobileVariant` ('login' | 'signup'): below 768 px those two pages use a
 * dedicated phone layout (MobileShell + auth-mobile.css). At 768 px and up
 * the desktop/tablet design renders exactly as before.
 */
export default function AuthLayout({
  themeSource = 'site',
  eyebrow,
  title,
  subtitle,
  children,
  footer,
  maxWidthClass = 'max-w-[420px]',
  brandBody = 'The social space for verified college students — your campus, its people and everything happening around you, in one place.',
  showLegal = true,
  documentTitle,
  mobileVariant
}) {
  const source = themeSource === 'site' && !isNativeApp() ? 'site' : 'app'
  const phone = useMediaQuery(AUTH_MOBILE_QUERY)
  const shell = mobileVariant && phone ? (
    <MobileShell
      variant={mobileVariant}
      source={source}
      eyebrow={eyebrow}
      title={title}
      subtitle={subtitle}
      footer={footer}
      showLegal={showLegal}
      documentTitle={documentTitle}
    >
      {children}
    </MobileShell>
  ) : (
    <Shell
      source={source}
      eyebrow={eyebrow}
      title={title}
      subtitle={subtitle}
      footer={footer}
      maxWidthClass={maxWidthClass}
      brandBody={brandBody}
      showLegal={showLegal}
      documentTitle={documentTitle}
    >
      {children}
    </Shell>
  )
  return source === 'site' ? <SiteThemeProvider>{shell}</SiteThemeProvider> : shell
}
