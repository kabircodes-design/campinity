import { Link } from 'react-router-dom'
import { motion } from 'framer-motion'
import { Moon, ShieldCheck, Sparkles, Sun, Trash2 } from 'lucide-react'
import Logo from '../../components/Logo.jsx'
import { useTheme } from '../../theme/useTheme.js'
import { useReducedMotion } from '../../hooks/useReducedMotion.js'
import { PRIVACY_STATUS, TERMS_STATUS, isDraft } from '../../legal/legalMeta.js'
import '../auth.css'

const ease = [0.16, 1, 0.3, 1]

const stagger = {
  hidden: {},
  show: { transition: { staggerChildren: 0.07, delayChildren: 0.04 } }
}

const item = {
  hidden: { opacity: 0, y: 10 },
  show: { opacity: 1, y: 0, transition: { duration: 0.45, ease } }
}

const still = { hidden: { opacity: 1, y: 0 }, show: { opacity: 1, y: 0 } }

const trust = [
  { icon: ShieldCheck, label: 'Verified campus identity' },
  { icon: Sparkles, label: 'No ads' },
  { icon: Trash2, label: 'Delete your account anytime' }
]

/** Light/dark switch — the same control the public website uses, wired to
 *  the app's own appearance setting so the choice carries into the app. */
export function AuthThemeToggle() {
  const { resolvedIsDark, setMode } = useTheme()
  return (
    <button
      type="button"
      className="au-toggle"
      onClick={() => setMode(resolvedIsDark ? 'light' : 'dark')}
      aria-label={resolvedIsDark ? 'Switch to light mode' : 'Switch to dark mode'}
      title={resolvedIsDark ? 'Light mode' : 'Dark mode'}
    >
      {resolvedIsDark ? <Sun className="w-[18px] h-[18px]" strokeWidth={1.8} /> : <Moon className="w-[18px] h-[18px]" strokeWidth={1.8} />}
    </button>
  )
}

/**
 * Shared shell for every sign-in and onboarding screen (Login, Signup,
 * Forgot Password, Verify Email, Campus Verification, Create Profile).
 *
 * It carries the public website's look: the same hero canvas (soft
 * blue/cyan glow over a masked 64px grid), Inter Tight headlines with the
 * sheen/accent gradients, Plex Mono eyebrows, a glass card and pill buttons
 * — in the app's light or dark appearance.
 *
 * Layout: on large screens a brand column (logo, headline, trust points and
 * a real app screen) sits beside the form; on phones it is just the form
 * with a compact header. The page owns the full viewport (h-dvh,
 * overflow-hidden) and the form column is the single scroll region when the
 * content is taller than the screen.
 */
export default function AuthLayout({
  eyebrow,
  title,
  subtitle,
  children,
  footer,
  maxWidthClass = 'max-w-[420px]',
  brandHeading = (
    <>
      <span className="au-sheen">Find your campus.</span>
      <br />
      <span className="au-accent-text">Find your people.</span>
    </>
  ),
  brandBody = 'The private network for your college — feeds, communities, chats and the people around you, in one verified place.'
}) {
  const { resolvedIsDark } = useTheme()
  const reduced = useReducedMotion()
  const legalDraft = isDraft(TERMS_STATUS) || isDraft(PRIVACY_STATUS)
  const v = reduced ? still : item

  return (
    <div className="au au-shell h-dvh min-h-dvh w-full overflow-hidden flex flex-col lg:flex-row" data-auth-layout="">
      <div className="au-bg" aria-hidden="true" />
      <div className="au-grid" aria-hidden="true" />

      <aside className="hidden lg:flex relative lg:w-[46%] xl:w-[48%] flex-shrink-0 flex-col px-12 xl:px-16 py-10 overflow-hidden border-r border-[color:var(--au-line)]">
        <motion.div
          initial={reduced ? false : { opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, ease }}
          className="relative flex flex-col h-full"
        >
          <Link to="/" className="inline-flex items-center self-start rounded-lg" aria-label="Back to Campinity home">
            <Logo className="w-8 h-8" withWordmark />
          </Link>

          <div className="mt-[9vh] max-w-[440px] relative z-10">
            <p className="au-eyebrow">Campinity · for students</p>
            <p className="au-display mt-5 text-[2.6rem] xl:text-[3.1rem]">{brandHeading}</p>
            <p className="mt-5 text-[15.5px] leading-relaxed au-muted max-w-[380px]">{brandBody}</p>
            <ul className="mt-7 flex flex-wrap gap-2" aria-label="Why students trust Campinity">
              {trust.map(({ icon: TrustIcon, label }) => (
                <li key={label} className="au-chip">
                  <TrustIcon className="w-3.5 h-3.5" strokeWidth={2} aria-hidden="true" />
                  {label}
                </li>
              ))}
            </ul>
          </div>

          {/* A real app screen, peeking up from the bottom like on the website.
              Only where there is room for it (wide and tall screens). */}
          <div
            className="hidden xl:block [@media(max-height:799px)]:!hidden absolute right-0 -bottom-[150px] w-[230px] pointer-events-none select-none"
            aria-hidden="true"
          >
            <div className="au-phone-glow" />
            <div className="au-phone">
              <img src={resolvedIsDark ? '/marketing/screens/home-dark.webp' : '/marketing/screens/home.webp'} alt="" decoding="async" loading="lazy" />
            </div>
          </div>
        </motion.div>
      </aside>

      <div className="relative z-10 flex-1 min-h-0 flex flex-col">
        <header className="relative flex items-center justify-between gap-3 px-5 sm:px-8 pt-5 flex-shrink-0">
          <Link to="/" className="inline-flex items-center rounded-lg lg:invisible" aria-label="Back to Campinity home">
            <Logo className="w-7 h-7" withWordmark />
          </Link>
          <AuthThemeToggle />
        </header>

        <main className="au-scroll relative flex-1 min-h-0 overflow-y-auto">
          <div className="min-h-full flex items-center justify-center px-5 sm:px-8 py-6 sm:py-10">
            <motion.div variants={stagger} initial="hidden" animate="show" className={`w-full ${maxWidthClass}`}>
              {(eyebrow || title) && (
                <motion.div variants={v} className="text-center">
                  {eyebrow && <p className="au-eyebrow mb-3">{eyebrow}</p>}
                  <h1 className="au-title text-balance text-[1.75rem] sm:text-[2rem]">{title}</h1>
                  {subtitle && (
                    <p className="mt-2.5 text-[14px] sm:text-[15px] au-muted leading-relaxed text-balance">{subtitle}</p>
                  )}
                </motion.div>
              )}

              <motion.div variants={v} className="au-card mt-7 p-5 sm:p-7">
                {children}
              </motion.div>

              {footer && (
                <motion.div variants={v} className="mt-6 text-center text-[14px] au-muted">
                  {footer}
                </motion.div>
              )}

              {/* Truthful while the documents are drafts: nobody "agrees" to a
                  document that isn't in effect. Acceptance, once the Terms are
                  published, is captured by the explicit controls on sign-up
                  (src/legal/ConsentControls.jsx), not by this line. */}
              <motion.p variants={v} className="mt-4 text-center text-[12px] au-faint" data-legal-links="">
                Read our {legalDraft ? 'draft ' : ''}
                <Link to="/legal/terms" className="underline decoration-[color:var(--au-line-strong)] underline-offset-2 hover:text-[color:var(--au-text)]">
                  Terms
                </Link>{' '}
                and{' '}
                <Link to="/legal/privacy" className="underline decoration-[color:var(--au-line-strong)] underline-offset-2 hover:text-[color:var(--au-text)]">
                  Privacy Policy
                </Link>
                .
              </motion.p>
            </motion.div>
          </div>
        </main>
      </div>
    </div>
  )
}
