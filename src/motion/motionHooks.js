import { useCallback, useMemo, useRef, useState } from 'react'
import { useReducedMotion } from '../hooks/useReducedMotion.js'

/**
 * Phase 4B motion helpers — shared so every screen behaves the same.
 *
 * useReducedMotion(): true when the OS asks for less motion. CSS already
 * disables every cm-* animation in that case (src/motion/motion.css); this
 * hook is for logic that should also change (e.g. skip a confetti layer,
 * shorten a celebration's auto-dismiss).
 */
export { useReducedMotion }

/**
 * usePop(): replays the "pop" confirmation on demand.
 *   const [popKey, pop] = usePop()
 *   <PopBurst popKey={popKey} color="#f43f5e"><Heart /></PopBurst> ; onClick={() => { pop(); ... }}
 * Re-keying restarts the CSS animation without timers or re-renders of the
 * parent tree. The first render never animates.
 */
export function usePop() {
  const [popKey, setPopKey] = useState(0)
  const pop = useCallback(() => setPopKey((k) => k + 1), [])
  return [popKey, pop]
}

/**
 * Light haptic tick for confirmations (Android WebView supports
 * navigator.vibrate). Best effort, never throws; skipped when reduced motion
 * is requested or the API is unavailable (iOS Safari, desktop).
 */
export function hapticTick(ms = 8) {
  try {
    if (typeof window === 'undefined') return
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
    window.navigator?.vibrate?.(ms)
  } catch {
    // not supported — fine
  }
}

/**
 * useArrivals(ids, resetKey): the set of ids that ARRIVED after the list
 * first loaded (and landed near the end — new messages, not older history
 * paged in above), so only genuinely new items get the "rise" animation.
 * The initial load never animates (content is never delayed). `ids` must be
 * a memoised array; `resetKey` (e.g. chatId) starts over; `ready` = the list
 * has finished its first load.
 */
export function useArrivals(ids, resetKey, { tail = 3, ready = true } = {}) {
  const ref = useRef({ key: undefined, seen: null, arrived: new Set() })
  return useMemo(() => {
    const r = ref.current
    if (r.key !== resetKey) {
      r.key = resetKey
      r.seen = null
      r.arrived = new Set()
    }
    if (r.seen === null) {
      // baseline once the list has loaded (even if empty), so the first
      // message into an empty chat still rises
      if (ready || ids.length) r.seen = new Set(ids)
      return r.arrived
    }
    ids.forEach((id, i) => {
      if (r.seen.has(id)) return
      r.seen.add(id)
      if (i >= ids.length - tail) r.arrived.add(id)
    })
    return r.arrived
  }, [ids, resetKey, ready])
}
