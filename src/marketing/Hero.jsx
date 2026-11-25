import { lazy, Suspense } from 'react'
import { motion, useReducedMotion } from 'framer-motion'
import { BadgeCheck, Heart, MapPin, Smartphone } from 'lucide-react'
import PhoneFrame from './PhoneFrame.jsx'
import { ExploreButton } from './parts.jsx'
import { SCREENS } from './config.js'
import { useSiteTheme } from './siteTheme.jsx'

// The animated canvas is its own small chunk: text and CTAs render first.
const CampusConstellation = lazy(() => import('./CampusConstellation.jsx'))

const rise = (delay) => ({
  initial: { opacity: 0, y: 24 },
  animate: { opacity: 1, y: 0 },
  transition: { duration: 0.9, delay, ease: [0.2, 0.7, 0.2, 1] }
})

export default function Hero() {
  const reduce = useReducedMotion()
  const { theme } = useSiteTheme()
  const m = (delay) => (reduce ? {} : rise(delay))

  return (
    <section className="mk-hero" aria-labelledby="mk-hero-title">
      <div className="mk-hero__bg" aria-hidden="true" />
      <div className="mk-hero__grid" aria-hidden="true" />
      <div className="mk-container grid items-center gap-12 lg:grid-cols-[1.2fr_1fr] lg:gap-4">
        <div className="relative z-10">
          <motion.p {...m(0)} className="mk-eyebrow">The social space for verified college students</motion.p>
          <motion.h1 {...m(0.08)} id="mk-hero-title" className="mk-display mk-hero__title mt-5">
            <span className="block mk-sheen">Find Your Campus.</span>
            <span className="block mk-accent-text pb-[0.08em]">Find Your People.</span>
          </motion.h1>
          <motion.p {...m(0.18)} className="mk-lead mt-7 max-w-[560px]">
            Campinity brings your campus into one place — verified students, real conversations, stories, communities and everything happening around you.
          </motion.p>
          <motion.div {...m(0.28)} className="mt-9 flex flex-col gap-3 sm:flex-row sm:items-center">
            <ExploreButton />
            <a href="#get-the-app" className="mk-btn mk-btn--ghost">
              <Smartphone className="w-4 h-4" aria-hidden="true" />
              Get the App
            </a>
          </motion.div>
          <motion.ul {...m(0.38)} className="mt-9 flex flex-wrap gap-x-6 gap-y-2 text-[13.5px] mk-muted" aria-label="Highlights">
            <li className="flex items-center gap-2"><BadgeCheck className="w-4 h-4 mk-verified" aria-hidden="true" />Verified campus identity</li>
            <li className="flex items-center gap-2"><span className="w-1 h-1 rounded-full mk-dot" aria-hidden="true" />No ads</li>
            <li className="flex items-center gap-2"><span className="w-1 h-1 rounded-full mk-dot" aria-hidden="true" />Delete your account anytime</li>
          </motion.ul>
        </div>

        <motion.div
          className="mk-hero__visual"
          initial={reduce ? false : { opacity: 0, scale: 0.94 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 1.4, delay: 0.15, ease: [0.2, 0.7, 0.2, 1] }}
        >
          <Suspense fallback={null}>
            <CampusConstellation className="mk-hero__canvas" theme={theme} />
          </Suspense>
          <div className="mk-hero__phone">
            <PhoneFrame src={theme === 'light' ? SCREENS.home : SCREENS.homeDark} alt="The Campinity home feed: stories from classmates and a post about a hackathon" rotateY={-11} rotateX={6} eager />
          </div>

          {/* Real moments from the app (Radar's distance label, a grouped notification). */}
          <motion.div
            className="mk-chip left-[-2%] top-[20%] sm:left-[2%]"
            initial={reduce ? false : { opacity: 0, x: -16 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.8, delay: 0.9 }}
          >
            <span className="mk-chip__icon mk-chip__icon--green"><MapPin className="w-4 h-4" aria-hidden="true" /></span>
            <span>Priya Nair · Within 50m<small>Radar · approximate distance only</small></span>
          </motion.div>
          <motion.div
            className="mk-chip right-[-2%] bottom-[16%] sm:right-[0%]"
            initial={reduce ? false : { opacity: 0, x: 16 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.8, delay: 1.1 }}
          >
            <span className="mk-chip__icon mk-chip__icon--rose"><Heart className="w-4 h-4" aria-hidden="true" /></span>
            <span>Rohan and 2 others liked your post<small>Notifications · grouped</small></span>
          </motion.div>
        </motion.div>
      </div>
    </section>
  )
}
