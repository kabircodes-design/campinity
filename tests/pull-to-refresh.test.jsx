// Pull-to-refresh (Home, Marketplace, Communities). Galaxy A15 finding: pulling
// down at the top only showed Android's stretch overscroll (the whole page was
// dragged down) and nothing refreshed.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { StrictMode } from 'react'

const SRC = process.env.SRC_DIR
const ptr = await import(`${SRC}/navigation/pullToRefresh.js`)
const { default: PullToRefresh } = await import(`${SRC}/components/PullToRefresh.jsx`)
const { pushOverlay } = await import(`${SRC}/navigation/overlayBackStack.js`)

afterEach(() => { cleanup(); vi.useRealTimers() })
beforeEach(() => { document.documentElement.style.overscrollBehaviorY = '' })

describe('curve, thresholds and classification', () => {
  test('resistance: follows the finger closely at first, never beyond PTR_MAX, monotonic', () => {
    expect(ptr.pullDistance(0)).toBe(0)
    expect(ptr.pullDistance(-50)).toBe(0)
    expect(ptr.pullDistance(20) / 20).toBeGreaterThan(0.65)
    let prev = 0
    for (const dy of [10, 50, 100, 200, 400, 2000]) { const d = ptr.pullDistance(dy); expect(d).toBeGreaterThan(prev); expect(d).toBeLessThan(ptr.PTR_MAX); prev = d }
    expect(ptr.pullDistance(110)).toBeLessThan(ptr.PTR_THRESHOLD) // a short tug doesn't refresh
    expect(ptr.pullDistance(170)).toBeGreaterThanOrEqual(ptr.PTR_THRESHOLD) // a deliberate pull does
  })
  test('first movement decides: down = pull, up = scroll, sideways = swipe (carousels, tab swipe, edge Back)', () => {
    expect(ptr.classifyPull(2, 3)).toBeNull()
    expect(ptr.classifyPull(1, 20)).toBe('pull')
    expect(ptr.classifyPull(1, -20)).toBe('scroll')
    expect(ptr.classifyPull(30, 10)).toBe('swipe')
    expect(ptr.classifyPull(-30, 25)).toBe('swipe')
  })
})

describe('when a pull may start', () => {
  const setup = () => {
    document.body.innerHTML = `<div id="root"><div id="nested" style="overflow-y:auto"><p id="inner">x</p></div><div data-ptr-ignore><p id="ignored">y</p></div><input id="field"><p id="plain">z</p></div>`
    const nested = document.getElementById('nested')
    Object.defineProperty(nested, 'scrollHeight', { value: 500, configurable: true })
    Object.defineProperty(nested, 'clientHeight', { value: 100, configurable: true })
    return { root: document.getElementById('root'), nested }
  }
  test('at the top, on plain content: yes', () => {
    const { root } = setup()
    expect(ptr.canStartPull({ root, target: document.getElementById('plain'), scroller: { scrollTop: 0 }, activeElement: document.body })).toBe(true)
  })
  test('page scrolled down (mid-feed): no', () => {
    const { root } = setup()
    expect(ptr.canStartPull({ root, target: document.getElementById('plain'), scroller: { scrollTop: 240 }, activeElement: document.body })).toBe(false)
  })
  test('inside a nested scroller that is itself scrolled: no; at its top: yes', () => {
    const { root, nested } = setup()
    nested.scrollTop = 40
    expect(ptr.canStartPull({ root, target: document.getElementById('inner'), scroller: { scrollTop: 0 }, activeElement: document.body })).toBe(false)
    nested.scrollTop = 0
    expect(ptr.canStartPull({ root, target: document.getElementById('inner'), scroller: { scrollTop: 0 }, activeElement: document.body })).toBe(true)
  })
  test('keyboard up (a field has focus) or [data-ptr-ignore]: no', () => {
    const { root } = setup()
    expect(ptr.canStartPull({ root, target: document.getElementById('plain'), scroller: { scrollTop: 0 }, activeElement: document.getElementById('field') })).toBe(false)
    expect(ptr.canStartPull({ root, target: document.getElementById('ignored'), scroller: { scrollTop: 0 }, activeElement: document.body })).toBe(false)
  })
})

describe('<PullToRefresh>', () => {
  const touch = (y, x = 100) => ({ touches: [{ clientX: x, clientY: y }] })
  function pull(el, { from = 100, to = 400, x = 100, toX = x } = {}) {
    fireEvent.touchStart(el, touch(from, x))
    for (let i = 1; i <= 6; i++) fireEvent.touchMove(el, touch(from + ((to - from) * i) / 6, x + ((toX - x) * i) / 6))
    fireEvent.touchEnd(el, { touches: [] })
  }
  const renderPtr = (onRefresh, props = {}) => {
    render(<PullToRefresh onRefresh={onRefresh} {...props}><div data-testid="content"><p data-testid="item">post</p></div></PullToRefresh>)
    return { item: screen.getByTestId('item'), root: document.querySelector('[data-ptr-root]') }
  }

  test('a deliberate pull at the top refreshes once; the content returns to rest afterwards', async () => {
    let release
    const onRefresh = vi.fn(() => new Promise((r) => { release = r }))
    const { item, root } = renderPtr(onRefresh)
    await act(async () => { pull(item) })
    expect(onRefresh).toHaveBeenCalledTimes(1)
    expect(root.dataset.ptrPhase).toBe('refreshing')
    expect(screen.getByRole('status').textContent).toMatch(/Refreshing/)
    await act(async () => { pull(item) }) // pulling again while refreshing → ignored (no duplicate request)
    expect(onRefresh).toHaveBeenCalledTimes(1)
    await act(async () => { release() })
    expect(root.dataset.ptrPhase).toBe('idle')
    expect(screen.getByTestId('content').parentElement.style.transform).toBe('')
  })

  test('a short tug, an upward scroll or a sideways swipe never refreshes', () => {
    const onRefresh = vi.fn(async () => {})
    const { item, root } = renderPtr(onRefresh)
    pull(item, { to: 160 })
    pull(item, { from: 400, to: 100 })
    pull(item, { from: 300, to: 330, x: 50, toX: 320 })
    expect(onRefresh).not.toHaveBeenCalled()
    expect(root.dataset.ptrPhase).toBe('idle')
  })

  test('mid-feed (page scrolled) normal scrolling is untouched', () => {
    const onRefresh = vi.fn(async () => {})
    const { item } = renderPtr(onRefresh)
    document.documentElement.scrollTop = 300
    Object.defineProperty(document, 'scrollingElement', { value: { scrollTop: 300 }, configurable: true })
    pull(item)
    expect(onRefresh).not.toHaveBeenCalled()
    Object.defineProperty(document, 'scrollingElement', { value: document.documentElement, configurable: true })
    document.documentElement.scrollTop = 0
  })

  test('a failed refresh still releases the spinner (caller keeps its content)', async () => {
    const onRefresh = vi.fn(async () => { throw new Error('unavailable') })
    const { item, root } = renderPtr(onRefresh)
    await act(async () => { pull(item) })
    expect(onRefresh).toHaveBeenCalledTimes(1)
    expect(root.dataset.ptrPhase).toBe('idle')
    expect(item.textContent).toBe('post')
  })

  test('a refresh that never settles is released after PTR_TIMEOUT_MS (never stuck)', async () => {
    vi.useFakeTimers()
    const onRefresh = vi.fn(() => new Promise(() => {}))
    const { item, root } = renderPtr(onRefresh)
    pull(item)
    expect(root.dataset.ptrPhase).toBe('refreshing')
    await act(async () => { await vi.advanceTimersByTimeAsync(ptr.PTR_TIMEOUT_MS + 50) })
    expect(root.dataset.ptrPhase).toBe('idle')
  })

  test('no pull while a sheet/dialog is open, or when disabled', () => {
    const onRefresh = vi.fn(async () => {})
    const { item } = renderPtr(onRefresh)
    const pop = pushOverlay(() => {})
    pull(item)
    pop()
    expect(onRefresh).not.toHaveBeenCalled()
    cleanup()
    const r = renderPtr(onRefresh, { disabled: true })
    pull(r.item)
    expect(onRefresh).not.toHaveBeenCalled()
  })

  test('device regression: under React StrictMode (dev double-mount) the spinner is still released', async () => {
    let release
    const onRefresh = vi.fn(() => new Promise((r) => { release = r }))
    render(<StrictMode><PullToRefresh onRefresh={onRefresh}><p data-testid="item">post</p></PullToRefresh></StrictMode>)
    const root = document.querySelector('[data-ptr-root]')
    await act(async () => { pull(screen.getByTestId('item')) })
    expect(root.dataset.ptrPhase).toBe('refreshing')
    await act(async () => { release() })
    expect(root.dataset.ptrPhase).toBe('idle')
    await act(async () => { pull(screen.getByTestId('item')) }) // and it can refresh again
    expect(onRefresh).toHaveBeenCalledTimes(2)
  })

  test('switches off the stretch overscroll only while mounted', () => {
    const { unmount } = render(<PullToRefresh onRefresh={async () => {}}><p>x</p></PullToRefresh>)
    expect(document.documentElement.style.overscrollBehaviorY).toBe('none')
    unmount()
    expect(document.documentElement.style.overscrollBehaviorY).toBe('')
  })
})
