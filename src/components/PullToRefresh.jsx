import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useReducedMotion } from '../hooks/useReducedMotion.js'
import { openOverlayCount } from '../navigation/overlayBackStack.js'
import {
  PTR_HOLD,
  PTR_THRESHOLD,
  PTR_TIMEOUT_MS,
  canStartPull,
  classifyPull,
  pullDistance,
  pullProgress,
  scrollParentOf
} from '../navigation/pullToRefresh.js'

/**
 * Native-feeling pull-to-refresh for a scrolling list (Home, Marketplace,
 * Communities). Wrap the list; `onRefresh` returns a promise.
 *
 * - Only a gesture that STARTS at the top of the scroll area and moves DOWN
 *   is taken over; scrolling, horizontal swipes (carousels, tab swipe,
 *   Android edge Back), taps and long-presses are untouched (no
 *   preventDefault until the gesture is clearly a pull).
 * - The content follows the finger with resistance; release past the
 *   threshold refreshes, holding a branded spinner until `onRefresh`
 *   settles (or PTR_TIMEOUT_MS passes — it can never stay stuck), then
 *   eases back. One refresh at a time.
 * - While mounted, Android's stretch overscroll on the page is switched off
 *   (it dragged the whole page down — the original complaint); nothing else
 *   about scrolling changes.
 * - Reduced motion: the content doesn't move; the indicator just appears.
 * - Touch only: desktop mouse/trackpad scrolling is unaffected.
 */
export default function PullToRefresh({ onRefresh, disabled = false, children, label = 'Refreshing' }) {
  const rootRef = useRef(null)
  const contentRef = useRef(null)
  const indicatorRef = useRef(null)
  const reducedMotion = useReducedMotion()
  const [phase, setPhase] = useState('idle') // idle | pulling | refreshing
  const state = useRef({ phase: 'idle', distance: 0, start: null, intent: null, scroller: null })
  const onRefreshRef = useRef(onRefresh)
  onRefreshRef.current = onRefresh
  // Set on every mount: React StrictMode mounts, unmounts and re-mounts once
  // in development — a guard that is only ever cleared left the spinner stuck
  // (found on the Galaxy A15).
  const mounted = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  // No Android stretch overscroll on this screen (restored on leave).
  useLayoutEffect(() => {
    const root = document.documentElement
    const previous = root.style.overscrollBehaviorY
    root.style.overscrollBehaviorY = 'none'
    return () => {
      root.style.overscrollBehaviorY = previous
    }
  }, [])

  useEffect(() => {
    const root = rootRef.current
    if (!root) return undefined
    const s = state.current

    const paint = (distance, { animate = false } = {}) => {
      s.distance = distance
      const content = contentRef.current
      const indicator = indicatorRef.current
      const progress = pullProgress(distance)
      const transition = animate && !reducedMotion ? 'transform 280ms cubic-bezier(0.22, 1, 0.36, 1)' : 'none'
      if (content) {
        content.style.transition = transition
        content.style.transform = !reducedMotion && distance > 0 ? `translate3d(0, ${distance}px, 0)` : ''
      }
      if (indicator) {
        const y = reducedMotion ? (distance > 0 ? 12 : -56) : distance - 44
        indicator.style.transition = animate && !reducedMotion ? 'transform 280ms cubic-bezier(0.22, 1, 0.36, 1), opacity 200ms ease' : 'opacity 150ms ease'
        indicator.style.transform = `translate3d(-50%, ${y}px, 0)`
        indicator.style.opacity = distance > 0 ? String(Math.min(1, 0.35 + progress)) : '0'
        indicator.style.setProperty('--ptr-progress', String(progress))
        indicator.dataset.armed = progress >= 1 ? 'true' : 'false'
      }
    }

    const reset = () => {
      s.start = null
      s.intent = null
    }

    const finishRefresh = () => {
      if (!mounted.current) return
      s.phase = 'idle'
      setPhase('idle')
      paint(0, { animate: true })
    }

    const startRefresh = () => {
      s.phase = 'refreshing'
      setPhase('refreshing')
      paint(PTR_HOLD, { animate: true })
      let timer
      const guard = new Promise((resolve) => { timer = setTimeout(resolve, PTR_TIMEOUT_MS) })
      Promise.race([Promise.resolve().then(() => onRefreshRef.current?.()).catch(() => {}), guard]).finally(() => {
        clearTimeout(timer)
        finishRefresh()
      })
    }

    const onStart = (e) => {
      if (disabled || s.phase === 'refreshing' || e.touches.length !== 1 || openOverlayCount() > 0) return reset()
      const scroller = scrollParentOf(root)
      if (!canStartPull({ root, target: e.target, scroller, activeElement: document.activeElement })) return reset()
      s.start = { x: e.touches[0].clientX, y: e.touches[0].clientY }
      s.intent = null
      s.scroller = scroller
    }

    const onMove = (e) => {
      if (!s.start) return
      if (e.touches.length !== 1) {
        reset()
        if (s.phase === 'pulling') { s.phase = 'idle'; setPhase('idle'); paint(0, { animate: true }) }
        return
      }
      const dx = e.touches[0].clientX - s.start.x
      const dy = e.touches[0].clientY - s.start.y
      if (s.intent === null) {
        const intent = classifyPull(dx, dy)
        if (intent === null) return
        if (intent !== 'pull' || (s.scroller?.scrollTop ?? 0) > 0) return reset()
        s.intent = 'pull'
        s.phase = 'pulling'
        setPhase('pulling')
      }
      // Ours now: no native scroll/overscroll for the rest of this gesture.
      if (e.cancelable) e.preventDefault()
      paint(pullDistance(Math.max(0, dy)))
    }

    const onEnd = () => {
      if (!s.start || s.intent !== 'pull') return reset()
      reset()
      if (s.distance >= PTR_THRESHOLD) startRefresh()
      else {
        s.phase = 'idle'
        setPhase('idle')
        paint(0, { animate: true })
      }
    }

    root.addEventListener('touchstart', onStart, { passive: true })
    root.addEventListener('touchmove', onMove, { passive: false })
    root.addEventListener('touchend', onEnd, { passive: true })
    root.addEventListener('touchcancel', onEnd, { passive: true })
    return () => {
      root.removeEventListener('touchstart', onStart)
      root.removeEventListener('touchmove', onMove)
      root.removeEventListener('touchend', onEnd)
      root.removeEventListener('touchcancel', onEnd)
    }
  }, [disabled, reducedMotion])

  const refreshing = phase === 'refreshing'
  return (
    <div ref={rootRef} className="relative" data-ptr-root="" data-ptr-phase={phase}>
      <div
        ref={indicatorRef}
        aria-hidden="true"
        className="ptr-indicator pointer-events-none absolute left-1/2 top-0 z-30 w-10 h-10 rounded-full bg-white dark:bg-[#1b1e27] shadow-[0_6px_20px_-6px_rgba(15,23,42,0.35)] ring-1 ring-black/5 dark:ring-white/10 grid place-items-center"
        style={{ transform: 'translate3d(-50%, -56px, 0)', opacity: 0 }}
        data-armed="false"
        data-refreshing={refreshing ? 'true' : 'false'}
      >
        <svg viewBox="0 0 36 36" className={`w-6 h-6 ${refreshing && !reducedMotion ? 'animate-spin' : ''}`}>
          <circle cx="18" cy="18" r="14" fill="none" strokeWidth="3.5" className="stroke-blue-100 dark:stroke-white/10" />
          <circle
            cx="18"
            cy="18"
            r="14"
            fill="none"
            strokeWidth="3.5"
            strokeLinecap="round"
            stroke="url(#ptr-grad)"
            strokeDasharray="88"
            style={{ strokeDashoffset: refreshing ? 60 : 'calc(88 - 70 * var(--ptr-progress, 0))', transform: 'rotate(-90deg)', transformOrigin: '50% 50%' }}
          />
          <defs>
            <linearGradient id="ptr-grad" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stopColor="#2563eb" />
              <stop offset="1" stopColor="#06b6d4" />
            </linearGradient>
          </defs>
        </svg>
      </div>
      <p role="status" aria-live="polite" className="sr-only">{refreshing ? `${label}…` : ''}</p>
      <div ref={contentRef}>{children}</div>
    </div>
  )
}
