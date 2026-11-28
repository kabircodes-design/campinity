/**
 * Campinity's mascot, as a lightweight vector (Phase 4B).
 *
 * The character is Campinity's OWN existing mascot (public/campinity-mascot.webp):
 * a glossy, rounded "campus companion" device with a dark screen face, cyan
 * pill eyes, a violet smile and orbiting rings of light. This SVG redraws that
 * character so its face can change with the moment — the raster artwork can't
 * blink or smile. No other product's mascot, art or animation is used.
 *
 * Moods: welcome · happy · celebrate · encourage · curious · thinking · oops · sleepy
 *
 * - All motion is CSS (src/motion/motion.css, .cm-buddy*): transform/opacity
 *   only, and switched off under prefers-reduced-motion.
 * - Decorative by default (aria-hidden). Pass `title` to make it an image with
 *   an accessible name.
 * - ~3 KB of markup, no network requests, identical in light and dark themes
 *   (the body is light and the screen dark, like the original artwork).
 */
import { useId } from 'react'

const MOUTH = '#c4b5fd'

function Eyes({ mood, EYE }) {
  switch (mood) {
    case 'celebrate':
      return (
        <g stroke={EYE} strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <path d="M43 56 l6 -6 l6 6" />
          <path d="M65 56 l6 -6 l6 6" />
        </g>
      )
    case 'encourage':
      return (
        <g>
          <rect className="cm-buddy-eye" x="45" y="46" width="7" height="15" rx="3.5" fill={EYE} />
          <path d="M65 55 q6 -6 12 0" stroke={EYE} strokeWidth="4.5" strokeLinecap="round" fill="none" />
        </g>
      )
    case 'curious':
      return (
        <g>
          <rect className="cm-buddy-eye" x="50" y="45" width="7" height="15" rx="3.5" fill={EYE} />
          <rect className="cm-buddy-eye" x="70" y="45" width="7" height="15" rx="3.5" fill={EYE} />
        </g>
      )
    case 'thinking':
      return (
        <g>
          <rect className="cm-buddy-eye" x="45" y="48" width="7" height="9" rx="3.5" fill={EYE} />
          <rect className="cm-buddy-eye" x="68" y="48" width="7" height="9" rx="3.5" fill={EYE} />
        </g>
      )
    case 'oops':
      return (
        <g fill={EYE}>
          <rect className="cm-buddy-eye" x="45" y="47" width="7" height="13" rx="3.5" transform="rotate(-12 48.5 53.5)" />
          <rect className="cm-buddy-eye" x="68" y="47" width="7" height="13" rx="3.5" transform="rotate(12 71.5 53.5)" />
        </g>
      )
    case 'sleepy':
      return (
        <g stroke={EYE} strokeWidth="4" strokeLinecap="round" fill="none">
          <path d="M43 54 q5 4 10 0" />
          <path d="M66 54 q5 4 10 0" />
        </g>
      )
    default: // welcome, happy
      return (
        <g>
          <rect className="cm-buddy-eye" x="45" y="45" width="7" height="15" rx="3.5" fill={EYE} />
          <rect className="cm-buddy-eye" x="68" y="45" width="7" height="15" rx="3.5" fill={EYE} />
        </g>
      )
  }
}

function Mouth({ mood }) {
  switch (mood) {
    case 'celebrate':
      return <path d="M50 64 q10 13 20 0 z" fill={MOUTH} />
    case 'curious':
      return <circle cx="63" cy="69" r="3.2" fill="none" stroke={MOUTH} strokeWidth="3" />
    case 'thinking':
      return (
        <g fill={MOUTH}>
          <circle className="cm-buddy-dot" cx="52" cy="69" r="2.4" />
          <circle className="cm-buddy-dot" cx="60" cy="69" r="2.4" />
          <circle className="cm-buddy-dot" cx="68" cy="69" r="2.4" />
        </g>
      )
    case 'oops':
      return <path d="M51 70 q4.5 -4 9 0 t9 0" stroke={MOUTH} strokeWidth="3" strokeLinecap="round" fill="none" />
    case 'sleepy':
      return <path d="M56 69 q4 2 8 0" stroke={MOUTH} strokeWidth="3" strokeLinecap="round" fill="none" />
    default:
      return <path d="M52 66 q8 8 16 0" stroke={MOUTH} strokeWidth="3.6" strokeLinecap="round" fill="none" />
  }
}

export const BUDDY_MOODS = ['welcome', 'happy', 'celebrate', 'encourage', 'curious', 'thinking', 'oops', 'sleepy']

export default function CampusBuddy({ mood = 'happy', size = 96, title = '', className = '' }) {
  const m = BUDDY_MOODS.includes(mood) ? mood : 'happy'
  // Unique gradient ids per instance: shared ids break when one copy is hidden.
  const uid = 'cb' + useId().replace(/[^a-zA-Z0-9]/g, '')
  const EYE = `url(#${uid}e)`
  const a11y = title ?{ role: 'img', 'aria-label': title } : { 'aria-hidden': true }
  return (
    <span className={`cm-buddy ${className}`} data-mood={m} data-testid="campus-buddy" style={{ width: size, height: (size * 128) / 120 }}>
      <svg viewBox="0 0 120 128" width="100%" height="100%" focusable="false" {...a11y}>
        {title ? <title>{title}</title> : null}
        <defs>
          <linearGradient id={`${uid}b`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#f5f7ff" />
            <stop offset="0.55" stopColor="#d6dcff" />
            <stop offset="1" stopColor="#a9b4ff" />
          </linearGradient>
          <linearGradient id={`${uid}s`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#141a33" />
            <stop offset="1" stopColor="#05070f" />
          </linearGradient>
          <linearGradient id={`${uid}e`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#67e8f9" />
            <stop offset="1" stopColor="#c4b5fd" />
          </linearGradient>
          <linearGradient id={`${uid}r`} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="#22d3ee" stopOpacity="0.15" />
            <stop offset="0.5" stopColor="#8b5cf6" stopOpacity="0.85" />
            <stop offset="1" stopColor="#1d5dfa" stopOpacity="0.15" />
          </linearGradient>
        </defs>
        {/* floor glow */}
        <ellipse cx="60" cy="116" rx="34" ry="6" fill="#8b5cf6" opacity="0.18" />
        {/* orbiting ring of light — the brand motif */}
        <g className="cm-buddy-orbit">
          <ellipse cx="60" cy="64" rx="56" ry="20" fill="none" stroke={`url(#${uid}r)`} strokeWidth="1.6" transform="rotate(-18 60 64)" />
          <circle cx="112" cy="50" r="2.6" fill="#a5f3fc" />
          <circle cx="10" cy="80" r="2" fill="#c4b5fd" />
        </g>
        <g className="cm-buddy-body">
          {/* body */}
          <rect x="22" y="24" width="76" height="76" rx="26" fill={`url(#${uid}b)`} />
          <rect x="27" y="28" width="40" height="10" rx="5" fill="#ffffff" opacity="0.55" />
          {/* screen face */}
          <rect x="31" y="33" width="58" height="54" rx="16" fill={`url(#${uid}s)`} />
          <rect x="35" y="36" width="20" height="5" rx="2.5" fill="#ffffff" opacity="0.08" />
          <Eyes mood={m} EYE={EYE} />
          <Mouth mood={m} />
          {m === 'sleepy' && <text x="92" y="30" fontSize="12" fontWeight="700" fill="#8b5cf6">z</text>}
        </g>
        {m === 'celebrate' && (
          <g fill="#facc15">
            <path d="M14 30 l2 5 l5 2 l-5 2 l-2 5 l-2 -5 l-5 -2 l5 -2 z" />
            <path d="M104 18 l1.5 3.5 l3.5 1.5 l-3.5 1.5 l-1.5 3.5 l-1.5 -3.5 l-3.5 -1.5 l3.5 -1.5 z" />
          </g>
        )}
      </svg>
    </span>
  )
}
