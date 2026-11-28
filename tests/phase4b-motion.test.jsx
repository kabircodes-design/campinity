// Phase 4B · experience & motion. The mascot, branded states, the motion
// language's guarantees (compositor-only keyframes, reduced motion), the
// shared pop/burst, new-item arrivals and — most importantly — that
// celebrations are driven only by server progress, once, and never award.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import path from 'node:path'

const SRC = vi.hoisted(() => process.env.SRC_DIR)
const m = vi.hoisted(() => ({ listeners: [], writes: [], navigated: [] }))

vi.mock(`${SRC}/firebase/firebase.js`, () => ({ auth: { currentUser: { uid: 'alice' } }, db: {}, storage: {}, default: {} }))
vi.mock('firebase/firestore', async (orig) => ({
  ...(await orig()),
  doc: (...a) => a.slice(1).join('/'),
  onSnapshot: (ref, cb) => {
    m.listeners.push({ ref, cb })
    return () => {}
  },
  setDoc: async (...a) => m.writes.push(['setDoc', ...a]),
  updateDoc: async (...a) => m.writes.push(['updateDoc', ...a]),
  addDoc: async (...a) => m.writes.push(['addDoc', ...a])
}))
vi.mock('firebase/functions', () => ({ getFunctions: () => ({}), httpsCallable: () => async () => m.writes.push(['callable']) }))
vi.mock('react-router-dom', async (orig) => ({ ...(await orig()), useNavigate: () => (to) => m.navigated.push(to) }))

const { default: CampusBuddy, BUDDY_MOODS } = await import(`${SRC}/mascot/CampusBuddy.jsx`)
const { default: MascotState } = await import(`${SRC}/mascot/MascotState.jsx`)
const { default: PopBurst } = await import(`${SRC}/motion/PopBurst.jsx`)
const { default: PostActionButton } = await import(`${SRC}/components/post/PostActionButton.jsx`)
const { default: CelebrationCenter } = await import(`${SRC}/motion/CelebrationCenter.jsx`)
const cel = await import(`${SRC}/motion/celebrations.js`)
const hooks = await import(`${SRC}/motion/motionHooks.js`)
const { default: EmptyNotifications } = await import(`${SRC}/components/EmptyNotifications.jsx`)
const { default: EmptyChat } = await import(`${SRC}/components/EmptyChat.jsx`)
const { default: SearchEmptyState } = await import(`${SRC}/components/SearchEmptyState.jsx`)
const { default: CommentEmptyState } = await import(`${SRC}/components/CommentEmptyState.jsx`)
const { default: EmptyFollowState } = await import(`${SRC}/components/EmptyFollowState.jsx`)
const { getLevelForXP } = await import(`${SRC}/gamification/xpService.js`)

const realMatchMedia = window.matchMedia
function setReducedMotion(on) {
  window.matchMedia = (query) => ({
    matches: on && /prefers-reduced-motion: reduce/.test(query),
    media: query,
    addEventListener() {},
    removeEventListener() {}
  })
}

beforeEach(() => {
  m.listeners = []
  m.writes = []
  m.navigated = []
  window.localStorage.clear()
  window.matchMedia = realMatchMedia
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

// ------------------------------------------------------------------ mascot
describe('CampusBuddy mascot', () => {
  test('every mood renders with its data-mood; unknown moods fall back to happy', () => {
    for (const mood of BUDDY_MOODS) {
      const { getByTestId, unmount } = render(<CampusBuddy mood={mood} />)
      expect(getByTestId('campus-buddy').getAttribute('data-mood')).toBe(mood)
      unmount()
    }
    render(<CampusBuddy mood="dancing" />)
    expect(screen.getByTestId('campus-buddy').getAttribute('data-mood')).toBe('happy')
  })
  test('decorative by default; an image with a name when titled', () => {
    const { container, unmount } = render(<CampusBuddy />)
    expect(container.querySelector('svg').getAttribute('aria-hidden')).toBe('true')
    unmount()
    render(<CampusBuddy title="Campinity mascot" />)
    expect(screen.getByRole('img', { name: 'Campinity mascot' })).toBeTruthy()
  })
  test('two mascots on one page never share gradient ids', () => {
    const { container } = render(
      <>
        <CampusBuddy />
        <CampusBuddy mood="celebrate" />
      </>
    )
    const ids = [...container.querySelectorAll('linearGradient')].map((g) => g.id)
    expect(ids.length).toBe(8)
    expect(new Set(ids).size).toBe(8)
    // every url(#…) reference points at a gradient in the same instance
    for (const svg of container.querySelectorAll('svg')) {
      const own = new Set([...svg.querySelectorAll('linearGradient')].map((g) => g.id))
      for (const el of svg.querySelectorAll('[fill^="url("], [stroke^="url("]')) {
        const ref = (el.getAttribute('fill') || '').match(/url\(#(.+)\)/)?.[1] || el.getAttribute('stroke').match(/url\(#(.+)\)/)[1]
        expect(own.has(ref)).toBe(true)
      }
    }
  })
})

describe('MascotState (branded empty / error / loading)', () => {
  test('error: announced as an alert, "oops" mood, working retry', () => {
    const onClick = vi.fn()
    render(<MascotState kind="error" title="Couldn't load" body="Try again." action={{ label: 'Try again', onClick }} />)
    const alert = screen.getByRole('alert')
    expect(alert.textContent).toMatch(/Couldn't load/)
    expect(screen.getByTestId('campus-buddy').getAttribute('data-mood')).toBe('oops')
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(onClick).toHaveBeenCalledTimes(1)
  })
  test('empty: status role and curious mood by default; loading thinks', () => {
    const { unmount } = render(<MascotState title="Nothing yet" />)
    expect(screen.getByRole('status').textContent).toBe('Nothing yet')
    expect(screen.getByTestId('campus-buddy').getAttribute('data-mood')).toBe('curious')
    unmount()
    render(<MascotState kind="loading" title="Loading" />)
    expect(screen.getByTestId('campus-buddy').getAttribute('data-mood')).toBe('thinking')
  })
  test('existing empty states keep their exact copy (now with the mascot)', () => {
    const cases = [
      [<EmptyNotifications key="n" />, /You're all caught up!.*Nothing new here/],
      [<EmptyChat key="c" />, /No messages yet.*When you start a conversation/],
      [<CommentEmptyState key="m" />, /Start the conversation.*Be the first person to comment\./],
      [<EmptyFollowState key="f" message="No followers yet" />, /No followers yet/],
      [<SearchEmptyState key="s" query="zz" suggestions={['Alex']} onSuggestionClick={() => {}} />, /No results for "zz".*Try a username/]
    ]
    for (const [el, text] of cases) {
      const { container, unmount } = render(el)
      expect(container.textContent).toMatch(text)
      expect(container.querySelector('[data-testid="campus-buddy"]')).toBeTruthy()
      unmount()
    }
  })
})

// ------------------------------------------------------------------ motion language
describe('motion.css guarantees', () => {
  const css = readFileSync(path.join(SRC, 'motion', 'motion.css'), 'utf8')
  test('every keyframe animates only transform and opacity (compositor-only)', () => {
    const blocks = [...css.matchAll(/@keyframes\s+([\w-]+)\s*\{([\s\S]*?)\n\}/g)]
    expect(blocks.length).toBeGreaterThanOrEqual(10)
    for (const [, name, body] of blocks) {
      const props = [...body.matchAll(/([a-z-]+)\s*:/g)].map((p) => p[1])
      for (const p of props) expect([name, p]).toEqual([name, expect.stringMatching(/^(transform|opacity)$/)])
    }
  })
  test('reduced motion switches off every cm-* animation and hides decorative layers', () => {
    const block = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'))
    expect(block).toMatch(/animation:\s*none\s*!important/)
    for (const cls of ['.cm-pop', '.cm-rise', '.cm-drop-in', '.cm-stagger > *', '.cm-skeleton::after', '.cm-burst > i', '.cm-confetti > i', '.cm-buddy .cm-buddy-body', '.cm-buddy .cm-buddy-eye', '.cm-buddy .cm-buddy-orbit']) {
      expect(block).toContain(cls)
    }
    expect(block).toMatch(/\.cm-burst, \.cm-confetti, \.cm-ring, \.cm-float-up \{ display: none !important; \}/)
  })
  test('the stylesheet is loaded by both the app and the Admin app', () => {
    expect(readFileSync(path.join(SRC, 'main.jsx'), 'utf8')).toMatch(/import '\.\/motion\/motion\.css'/)
    expect(readFileSync(path.join(SRC, '..', 'admin-app', 'src', 'main.jsx'), 'utf8')).toMatch(/motion\/motion\.css/)
  })
})

describe('pop + burst (like / save / follow / join)', () => {
  test('the first render never animates; each pop replays the effect', () => {
    const { result } = renderHook(() => hooks.usePop())
    const { container, rerender } = render(<PopBurst popKey={result.current[0]} color="#f43f5e">♥</PopBurst>)
    expect(container.querySelector('.cm-pop')).toBeNull()
    expect(container.querySelector('.cm-burst')).toBeNull()
    act(() => result.current[1]())
    rerender(<PopBurst popKey={result.current[0]} color="#f43f5e">♥</PopBurst>)
    const first = container.querySelector('.cm-pop')
    expect(first).toBeTruthy()
    expect(container.querySelectorAll('.cm-burst > i').length).toBe(6)
    expect(container.querySelector('.cm-burst').getAttribute('aria-hidden')).toBe('true')
    act(() => result.current[1]())
    rerender(<PopBurst popKey={result.current[0]} color="#f43f5e">♥</PopBurst>)
    expect(container.querySelector('.cm-pop')).not.toBe(first) // re-keyed → animation restarts
  })
  test('PostActionButton keeps its accessible state and pops on demand', () => {
    const { container, rerender } = render(<PostActionButton action="like" active={false} showLabel={false} label="Like" count={3} popKey={0} />)
    const btn = screen.getByRole('button', { name: 'Like' })
    expect(btn.getAttribute('aria-pressed')).toBe('false')
    expect(container.querySelector('.cm-pop')).toBeNull()
    rerender(<PostActionButton action="like" active showLabel={false} label="Unlike" count={4} popKey={1} />)
    expect(screen.getByRole('button', { name: 'Unlike' }).getAttribute('aria-pressed')).toBe('true')
    expect(container.querySelector('.cm-pop')).toBeTruthy()
    expect(container.querySelectorAll('.cm-burst > i').length).toBe(6)
  })
  test('haptics are best effort: skipped under reduced motion, never throw', () => {
    const vibrate = vi.fn()
    Object.defineProperty(window.navigator, 'vibrate', { value: vibrate, configurable: true })
    setReducedMotion(false)
    hooks.hapticTick()
    expect(vibrate).toHaveBeenCalledTimes(1)
    setReducedMotion(true)
    hooks.hapticTick()
    expect(vibrate).toHaveBeenCalledTimes(1)
    Object.defineProperty(window.navigator, 'vibrate', { value: () => { throw new Error('nope') }, configurable: true })
    setReducedMotion(false)
    expect(() => hooks.hapticTick()).not.toThrow()
    delete window.navigator.vibrate
  })
})

describe('useArrivals (new chat messages rise in)', () => {
  test('initial load and older history never animate; new tail items do; reset per chat', () => {
    let ids = ['a', 'b']
    let chat = 'c1'
    const { result, rerender } = renderHook(() => hooks.useArrivals(ids, chat, { ready: true }))
    expect([...result.current]).toEqual([])
    ids = ['a', 'b', 'c']
    rerender()
    expect([...result.current]).toEqual(['c'])
    ids = ['old1', 'old2', 'old3', 'old4', 'a', 'b', 'c'] // history paged in above
    rerender()
    expect([...result.current]).toEqual(['c'])
    chat = 'c2'
    ids = ['x']
    rerender()
    expect([...result.current]).toEqual([])
  })
  test('the first message into an empty, loaded chat still rises', () => {
    let ids = []
    const { result, rerender } = renderHook(() => hooks.useArrivals(ids, 'c', { ready: true }))
    ids = ['first']
    rerender()
    expect([...result.current]).toEqual(['first'])
  })
})

// ------------------------------------------------------------------ celebrations
describe('celebration rules (pure)', () => {
  const opts = { levelInfo: getLevelForXP }
  test('no baseline yet: record silently, celebrate nothing', () => {
    const r = cel.detectCelebrations(null, { xp: 900, level: 8, streak: 9 }, opts)
    expect(r.events).toEqual([])
    expect(r.baseline).toEqual({ xp: 900, level: 8, streak: 9 })
  })
  test('a level-up celebrates once with the tier from config; the same snapshot again does not', () => {
    const base = { xp: 480, level: 4, streak: 1 }
    const next = { xp: 520, level: 5, streak: 1 }
    const r1 = cel.detectCelebrations(base, next, opts)
    expect(r1.events).toEqual([{ type: 'level', id: 'level:5', level: 5, title: 'Explorer', emoji: '🧭' }])
    expect(cel.detectCelebrations(r1.baseline, next, opts).events).toEqual([])
  })
  test('XP chip only for meaningful gains (likes/messages stay quiet)', () => {
    expect(cel.detectCelebrations({ xp: 100, level: 2, streak: 0 }, { xp: 102, level: 2, streak: 0 }).events).toEqual([])
    expect(cel.detectCelebrations({ xp: 100, level: 2, streak: 0 }, { xp: 125, level: 2, streak: 0 }).events).toEqual([{ type: 'xp', id: 'xp:125', amount: 25 }])
  })
  test('a delayed snapshot that skips several streak days celebrates the highest milestone crossed', () => {
    const r = cel.detectCelebrations({ xp: 10, level: 1, streak: 2 }, { xp: 10, level: 1, streak: 8 })
    expect(r.events).toEqual([{ type: 'streak', id: 'streak:7:10', days: 7 }])
  })
  test('a stale (lower) snapshot never lowers the level/XP baseline; a reset streak can be earned again', () => {
    const r = cel.detectCelebrations({ xp: 600, level: 6, streak: 3 }, { xp: 400, level: 4, streak: 0 })
    expect(r.events).toEqual([])
    expect(r.baseline).toEqual({ xp: 600, level: 6, streak: 0 })
    expect(cel.detectCelebrations(r.baseline, { xp: 600, level: 6, streak: 3 }).events.map((e) => e.type)).toEqual(['streak'])
  })
  test('baseline storage is per account and under the account-scoped prefix (cleared on sign-out)', () => {
    cel.writeBaseline('alice', { xp: 1, level: 1, streak: 0 })
    expect(cel.baselineKey('alice')).toMatch(/^campinity:/)
    expect(cel.readBaseline('alice')).toEqual({ xp: 1, level: 1, streak: 0 })
    expect(cel.readBaseline('bob')).toBeNull()
    window.localStorage.setItem(cel.baselineKey('carol'), '{not json')
    expect(cel.readBaseline('carol')).toBeNull()
  })
})

describe('CelebrationCenter (server progress → one celebration, no writes)', () => {
  const snap = (data, metadata = {}) => ({ exists: () => true, data: () => data, metadata: { fromCache: false, hasPendingWrites: false, ...metadata } })
  const emit = (s) => act(() => m.listeners.find((l) => l.ref === 'userProgress/alice').cb(s))

  test('listens to the user’s own progress doc; cached and first snapshots never celebrate', () => {
    render(<CelebrationCenter uid="alice" />)
    expect(m.listeners.map((l) => l.ref)).toEqual(['userProgress/alice'])
    emit(snap({ xp: 520, level: 5, currentStreak: 1 }, { fromCache: true }))
    expect(screen.queryByRole('status')).toBeNull()
    expect(cel.readBaseline('alice')).toBeNull() // cache did not even set the baseline
    emit(snap({ xp: 520, level: 5, currentStreak: 1 }))
    expect(screen.queryByRole('status')).toBeNull()
    expect(cel.readBaseline('alice')).toEqual({ xp: 520, level: 5, streak: 1 })
  })

  test('a server level-up celebrates exactly once, can be dismissed, and nothing is written', () => {
    cel.writeBaseline('alice', { xp: 480, level: 4, streak: 1 })
    render(<CelebrationCenter uid="alice" />)
    emit(snap({ xp: 520, level: 5, currentStreak: 1 }))
    const card = screen.getByTestId('celebration-level')
    expect(card.textContent).toMatch(/Level up.*Level 5.*Explorer/)
    emit(snap({ xp: 520, level: 5, currentStreak: 1 })) // duplicate delivery
    emit(snap({ xp: 520, level: 5, currentStreak: 1 }, { hasPendingWrites: true }))
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
    expect(screen.queryByTestId('celebration-level')).toBeNull()
    expect(m.writes).toEqual([])
  })

  test('a second tab / remount with the stored baseline does not celebrate the same level again', () => {
    cel.writeBaseline('alice', { xp: 480, level: 4, streak: 1 })
    const first = render(<CelebrationCenter uid="alice" />)
    emit(snap({ xp: 520, level: 5, currentStreak: 1 }))
    expect(screen.getByTestId('celebration-level')).toBeTruthy()
    first.unmount()
    m.listeners = []
    render(<CelebrationCenter uid="alice" />)
    emit(snap({ xp: 520, level: 5, currentStreak: 1 }))
    expect(screen.queryByTestId('celebration-level')).toBeNull()
  })

  test('queue: level-up first, then the streak; "See progress" opens /progress', () => {
    cel.writeBaseline('alice', { xp: 480, level: 4, streak: 6 })
    render(<CelebrationCenter uid="alice" />)
    emit(snap({ xp: 520, level: 5, currentStreak: 7 }))
    expect(screen.getByTestId('celebration-level')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
    expect(screen.getByTestId('celebration-streak').textContent).toMatch(/7-day streak/)
    fireEvent.click(screen.getByRole('button', { name: 'See progress' }))
    expect(m.navigated).toEqual(['/progress'])
  })

  test('XP chip auto-dismisses; it is pointer-transparent', () => {
    vi.useFakeTimers()
    cel.writeBaseline('alice', { xp: 100, level: 2, streak: 0 })
    render(<CelebrationCenter uid="alice" />)
    emit(snap({ xp: 125, level: 2, currentStreak: 0 }))
    const chip = screen.getByTestId('xp-chip')
    expect(chip.textContent).toBe('+25 XP')
    expect(chip.parentElement.className).toMatch(/pointer-events-none/)
    act(() => vi.advanceTimersByTime(2000))
    expect(screen.queryByTestId('xp-chip')).toBeNull()
  })

  test('reduced motion: the same message, without the confetti layer', () => {
    setReducedMotion(true)
    cel.writeBaseline('alice', { xp: 480, level: 4, streak: 1 })
    const { container } = render(<CelebrationCenter uid="alice" />)
    emit(snap({ xp: 520, level: 5, currentStreak: 1 }))
    expect(screen.getByTestId('celebration-level').textContent).toMatch(/Level 5/)
    expect(container.querySelector('.cm-confetti')).toBeNull()
  })

  test('device regression: celebrations float above the nav’s Create-post button, on the app’s safe-area variable', async () => {
    // Galaxy A15: nav ≈75px (incl. gesture padding) + button mb-3 (12px) + 52px ≈ 139px from the bottom.
    // The first build used 88px and the XP chip covered the button.
    const { CELEBRATION_BOTTOM } = await import(`${SRC}/motion/CelebrationCenter.jsx`)
    expect(CELEBRATION_BOTTOM).toContain('var(--app-safe-bottom')
    const px = Number(CELEBRATION_BOTTOM.match(/\+\s*(\d+)px\)$/)[1])
    expect(px).toBeGreaterThanOrEqual(139 + 8)
    const nav = readFileSync(path.join(SRC, 'components', 'BottomNav.jsx'), 'utf8')
    expect(nav).toMatch(/bottom-full mb-3 w-\[52px\] h-\[52px\]/) // the button geometry this offset was measured against
  })

  test('signed out: no listener at all', () => {
    render(<CelebrationCenter uid={undefined} />)
    expect(m.listeners).toEqual([])
  })
})
