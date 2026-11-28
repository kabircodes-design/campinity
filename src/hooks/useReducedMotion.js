import { useEffect, useState } from 'react'

const QUERY = '(prefers-reduced-motion: reduce)'

/**
 * True when the OS asks for less motion; follows live changes.
 * Phase 4B: reads the preference synchronously on the first render (so a
 * decorative layer is never mounted for one frame before being removed) and
 * tolerates environments without matchMedia. Shared by the whole app,
 * including src/motion/motionHooks.js.
 */
export function useReducedMotion() {
  const [reduced, setReduced] = useState(() => {
    try {
      return typeof window !== 'undefined' && Boolean(window.matchMedia?.(QUERY).matches)
    } catch {
      return false
    }
  })

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return undefined
    const query = window.matchMedia(QUERY)
    setReduced(query.matches)
    const handler = (e) => setReduced(e.matches)
    query.addEventListener?.('change', handler)
    return () => query.removeEventListener?.('change', handler)
  }, [])

  return reduced
}
