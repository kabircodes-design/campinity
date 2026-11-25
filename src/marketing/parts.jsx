import { useRef } from 'react'
import { Link } from 'react-router-dom'
import { motion, useReducedMotion, useScroll, useTransform } from 'framer-motion'
import { ArrowRight } from 'lucide-react'
import { useAuth } from '../context/AuthContext.jsx'

/** Fades and lifts content in as it enters the viewport (static for reduced motion). */
export function Reveal({ children, delay = 0, className = '', as = 'div' }) {
  const reduce = useReducedMotion()
  const Tag = motion[as] || motion.div
  if (reduce) {
    const Plain = as
    return <Plain className={className}>{children}</Plain>
  }
  return (
    <Tag
      className={className}
      initial={{ opacity: 0, y: 28 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: '-80px' }}
      transition={{ duration: 0.8, delay, ease: [0.2, 0.7, 0.2, 1] }}
    >
      {children}
    </Tag>
  )
}

/** Moves its children vertically with scroll, for depth between layers. */
export function Parallax({ children, distance = 60, className = '' }) {
  const ref = useRef(null)
  const reduce = useReducedMotion()
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start end', 'end start'] })
  const y = useTransform(scrollYProgress, [0, 1], [distance, -distance])
  return (
    <motion.div ref={ref} className={className} style={reduce ? undefined : { y }}>
      {children}
    </motion.div>
  )
}

/** Where "Explore Campinity" goes: the web app if signed in, otherwise sign-up. */
export function useExploreTarget() {
  const { user } = useAuth()
  return user ? { to: '/home', label: 'Open Campinity' } : { to: '/signup', label: 'Explore Campinity' }
}

export function ExploreButton({ className = '', small = false }) {
  const { to, label } = useExploreTarget()
  return (
    <Link to={to} className={`mk-btn mk-btn--primary ${small ? 'mk-btn--sm' : ''} ${className}`}>
      {label}
      <ArrowRight className="w-4 h-4" aria-hidden="true" />
    </Link>
  )
}

/** A feature section: copy on one side, a visual on the other. */
export function FeatureSection({ id, eyebrow, title, lead, features, visual, flip = false }) {
  return (
    <section id={id} className="mk-section" aria-labelledby={`${id}-title`}>
      <div className="mk-container grid items-center gap-14 lg:grid-cols-2 lg:gap-20">
        <div className={flip ? 'lg:order-2' : ''}>
          <Reveal>
            <p className="mk-eyebrow">{eyebrow}</p>
            <h2 id={`${id}-title`} className="mk-h2 mt-4 mk-sheen">{title}</h2>
            <p className="mk-lead mt-5 max-w-[520px]">{lead}</p>
          </Reveal>
          <ul className="mk-feature-list">
            {features.map(({ icon: Icon, title: t, body }, i) => (
              <Reveal as="li" key={t} delay={0.08 * i} className="mk-feature">
                <span className="mk-feature__icon"><Icon className="w-[18px] h-[18px]" aria-hidden="true" /></span>
                <div>
                  <h3>{t}</h3>
                  <p>{body}</p>
                </div>
              </Reveal>
            ))}
          </ul>
        </div>
        <div className={flip ? 'lg:order-1' : ''}>{visual}</div>
      </div>
    </section>
  )
}
