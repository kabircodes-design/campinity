/**
 * Pull-to-refresh: the pure parts (distance curve, thresholds, gating), kept
 * free of React and the DOM's event plumbing so they can be unit-tested.
 * The component lives in src/components/PullToRefresh.jsx.
 *
 * Why it exists (Galaxy A15): pulling down at the top of Home only showed
 * Android's stretch overscroll — the whole page was dragged down and nothing
 * refreshed.
 */

/** Distance (px) the content must be pulled before release refreshes. */
export const PTR_THRESHOLD = 64
/** The pull never travels further than this, however far the finger goes. */
export const PTR_MAX = 112
/** While refreshing, the content rests this far down under the spinner. */
export const PTR_HOLD = 52
/** Finger travel before the gesture is classified (pull vs scroll vs swipe). */
export const PTR_SLOP = 8
/** Safety net: a refresh that never settles is released after this long. */
export const PTR_TIMEOUT_MS = 15000

/**
 * Finger travel → visible pull, with natural resistance: close to 1:1 at
 * first, then asymptotically approaching PTR_MAX (no hard stop).
 */
export function pullDistance(fingerDy) {
  if (!(fingerDy > 0)) return 0
  return PTR_MAX * (1 - Math.exp(-fingerDy / 150))
}

/** 0 → 1 progress towards the release threshold (for the indicator). */
export function pullProgress(distance) {
  return Math.max(0, Math.min(1, distance / PTR_THRESHOLD))
}

/**
 * First meaningful movement decides what the gesture is:
 *  - 'pull'   downward, mostly vertical → ours
 *  - 'scroll' upward → normal scrolling, never ours
 *  - 'swipe'  mostly horizontal → carousels, tab swipe, system Back
 *  - null     not enough movement yet
 */
export function classifyPull(dx, dy) {
  const ax = Math.abs(dx)
  const ay = Math.abs(dy)
  if (ax < PTR_SLOP && ay < PTR_SLOP) return null
  if (ax > ay) return 'swipe'
  return dy > 0 ? 'pull' : 'scroll'
}

const isScrollableY = (el) => {
  const oy = getComputedStyle(el).overflowY
  return (oy === 'auto' || oy === 'scroll') && el.scrollHeight > el.clientHeight + 1
}

/** The element whose scroll position decides "at the top" for `el`. */
export function scrollParentOf(el) {
  for (let node = el?.parentElement; node && node !== document.body && node !== document.documentElement; node = node.parentElement) {
    if (isScrollableY(node)) return node
  }
  return document.scrollingElement || document.documentElement
}

/**
 * May a touch that starts on `target` (inside `root`) begin a pull?
 * Never when: the page isn't scrolled to the top; the touch is inside a
 * nested scroller that is itself scrolled; an editable field has focus (the
 * keyboard is up); the target opted out with [data-ptr-ignore].
 */
export function canStartPull({ root, target, scroller, activeElement }) {
  if (!root || !target || !root.contains(target)) return false
  if ((scroller?.scrollTop ?? 0) > 0) return false
  if (activeElement && activeElement !== document.body && (activeElement.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(activeElement.tagName))) return false
  for (let node = target; node && node !== root; node = node.parentElement) {
    if (node.hasAttribute?.('data-ptr-ignore')) return false
    if (node !== scroller && isScrollableY(node) && node.scrollTop > 0) return false
  }
  return true
}
