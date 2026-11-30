// Campinity daily greeting: "Good Morning ☀️" on the FIRST opening of each
// 6 AM-to-6 AM local cycle (even at 11 PM — intentional), a welcome-back on
// later openings. Device-local, per signed-in user, no backend.
import { StrictMode } from 'react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { act, cleanup, render, screen } from '@testing-library/react'

const SRC = vi.hoisted(() => process.env.SRC_DIR)
const g = await import(`${SRC}/greeting/dailyGreeting.js`)
const openings = await import(`${SRC}/greeting/appOpenings.js`)
const { useDailyGreeting } = await import(`${SRC}/greeting/useDailyGreeting.js`)
const { syncAccountLocalData } = await import(`${SRC}/auth/utils/accountLocalData.js`)

/** In-memory Storage double (same API as localStorage). */
function memoryStorage(seed = {}) {
  const m = new Map(Object.entries(seed))
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), get length() { return m.size }, key: (i) => [...m.keys()][i] ?? null, _m: m }
}
const at = (y, mo, d, h, mi = 0) => new Date(y, mo - 1, d, h, mi) // LOCAL wall-clock time
const open = (storage, now, uid = 'ana') => g.recordOpening({ uid, now, storage })

beforeEach(() => { g.__resetGreetingMemo(); openings.__resetOpenings(); localStorage.clear() })
afterEach(() => cleanup())

describe('the 6 AM local cycle', () => {
  test('first opening at exactly 6:00 AM → Good Morning', () => {
    expect(open(memoryStorage(), at(2026, 12, 1, 6, 0))).toMatchObject({ text: 'Good Morning ☀️', kind: 'morning', cycle: '2026-12-01' })
  })
  test('first opening at 9:00 AM → Good Morning', () => {
    expect(open(memoryStorage(), at(2026, 12, 1, 9)).text).toBe('Good Morning ☀️')
  })
  test('first opening at 11:00 PM → still Good Morning (Campinity personality)', () => {
    expect(open(memoryStorage(), at(2026, 12, 1, 23)).text).toBe('Good Morning ☀️')
  })
  test('second and third openings the same day → welcome-back variants, not Good Morning', () => {
    const s = memoryStorage()
    expect(open(s, at(2026, 12, 1, 8)).kind).toBe('morning')
    const second = open(s, at(2026, 12, 1, 12))
    const third = open(s, at(2026, 12, 1, 18))
    expect(second).toMatchObject({ kind: 'again', text: 'Hello again!', opens: 2 })
    expect(third).toMatchObject({ kind: 'again', text: "Hey, you're back!", opens: 3 })
    expect(open(s, at(2026, 12, 1, 19)).text).toBe('Welcome back!')
    expect(g.WELCOME_BACK).toContain(open(s, at(2026, 12, 1, 20)).text)
  })
  test('an opening before 6 AM does not use up that day\'s Good Morning', () => {
    const s = memoryStorage()
    open(s, at(2026, 12, 1, 22)) // yesterday's cycle, already greeted
    expect(open(s, at(2026, 12, 2, 5, 30))).toMatchObject({ kind: 'again', cycle: '2026-12-01' })
    expect(open(s, at(2026, 12, 2, 6, 1))).toMatchObject({ text: 'Good Morning ☀️', cycle: '2026-12-02' })
  })
  test('a 2 AM opening after a whole day without Campinity is the first of ITS (previous) cycle → Good Morning', () => {
    const s = memoryStorage()
    open(s, at(2026, 11, 30, 10)) // the cycle before
    expect(open(s, at(2026, 12, 2, 2))).toMatchObject({ kind: 'morning', cycle: '2026-12-01' })
    expect(open(s, at(2026, 12, 2, 7)).kind).toBe('morning') // still gets today's own Good Morning
  })
  test('resets at the next 6:00 AM boundary (5:59 vs 6:00)', () => {
    const s = memoryStorage()
    open(s, at(2026, 12, 1, 7))
    expect(open(s, at(2026, 12, 2, 5, 59)).kind).toBe('again')
    expect(open(s, at(2026, 12, 2, 6, 0)).kind).toBe('morning')
  })
})

describe('persistence and accounts', () => {
  test('survives an app restart (state on disk, fresh in-memory memo)', () => {
    const s = memoryStorage()
    expect(g.greetingFor({ uid: 'ana', openingId: 1, now: at(2026, 12, 1, 8), storage: s }).kind).toBe('morning')
    g.__resetGreetingMemo() // a cold start = new JS context
    expect(g.greetingFor({ uid: 'ana', openingId: 1, now: at(2026, 12, 1, 13), storage: s }).kind).toBe('again')
    expect(JSON.parse(s.getItem(g.greetingKey('ana')))).toEqual({ cycle: '2026-12-01', opens: 2 })
  })
  test('state is per user: another account on the same phone gets its own Good Morning', () => {
    const s = memoryStorage()
    expect(open(s, at(2026, 12, 1, 8), 'ana').kind).toBe('morning')
    expect(open(s, at(2026, 12, 1, 8, 5), 'ben').kind).toBe('morning')
    expect(open(s, at(2026, 12, 1, 9), 'ana').kind).toBe('again')
  })
  test('account switch / sign-out wipe the previous account\'s greeting state (account-scoped key)', () => {
    syncAccountLocalData('ana')
    g.recordOpening({ uid: 'ana', now: at(2026, 12, 1, 8) })
    expect(localStorage.getItem(g.greetingKey('ana'))).not.toBeNull()
    syncAccountLocalData('ben') // a different account signs in on this phone
    expect(localStorage.getItem(g.greetingKey('ana'))).toBeNull()
    g.recordOpening({ uid: 'ben', now: at(2026, 12, 1, 9) })
    syncAccountLocalData(null) // sign-out
    expect(localStorage.getItem(g.greetingKey('ben'))).toBeNull()
  })
  test('the same account signing in again (no switch) keeps its state', () => {
    syncAccountLocalData('ana')
    g.recordOpening({ uid: 'ana', now: at(2026, 12, 1, 8) })
    syncAccountLocalData('ana')
    expect(g.recordOpening({ uid: 'ana', now: at(2026, 12, 1, 9) }).kind).toBe('again')
  })
  test('no storage (private mode / blocked): still greets, never throws', () => {
    expect(g.recordOpening({ uid: 'ana', now: at(2026, 12, 1, 8), storage: null }).text).toBe('Good Morning ☀️')
    const broken = { getItem: () => { throw new Error('blocked') }, setItem: () => { throw new Error('blocked') } }
    expect(g.recordOpening({ uid: 'ana', now: at(2026, 12, 1, 8), storage: broken }).kind).toBe('morning')
  })
  test('corrupt stored state is treated as no state', () => {
    const s = memoryStorage({ [g.greetingKey('ana')]: '{"cycle":5,"opens":"x"}' })
    expect(open(s, at(2026, 12, 1, 8)).kind).toBe('morning')
  })
})

describe('openings: once per opening, not per render', () => {
  function Greeting({ uid }) {
    const greeting = useDailyGreeting(uid)
    return <p data-testid="g">{greeting ? `${greeting.kind}:${greeting.text}` : 'none'}</p>
  }
  test('StrictMode, re-renders and remounts (tab switches) count ONE opening', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(at(2026, 12, 1, 8))
    try {
      const { rerender, unmount } = render(<StrictMode><Greeting uid="ana" /></StrictMode>)
      expect(screen.getByTestId('g').textContent).toBe('morning:Good Morning ☀️')
      rerender(<StrictMode><Greeting uid="ana" /></StrictMode>)
      unmount()
      render(<StrictMode><Greeting uid="ana" /></StrictMode>) // back to Home from another tab
      expect(screen.getByTestId('g').textContent).toBe('morning:Good Morning ☀️')
      expect(JSON.parse(localStorage.getItem(g.greetingKey('ana'))).opens).toBe(1)
    } finally { vi.useRealTimers() }
  })
  test('a short trip to the background is not a new opening; a long one is', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(at(2026, 12, 1, 8))
    try {
      render(<Greeting uid="ana" />)
      expect(screen.getByTestId('g').textContent).toBe('morning:Good Morning ☀️')
      const t = at(2026, 12, 1, 8).getTime()
      act(() => { openings.onVisibility('hidden', t + 1000); openings.onVisibility('visible', t + 5 * 60 * 1000) }) // 5 min
      expect(screen.getByTestId('g').textContent).toBe('morning:Good Morning ☀️')
      expect(openings.currentOpeningId()).toBe(1)
      vi.setSystemTime(at(2026, 12, 1, 12))
      act(() => { openings.onVisibility('hidden', t + 10 * 60 * 1000); openings.onVisibility('visible', at(2026, 12, 1, 12).getTime()) }) // ~4 h away
      expect(openings.currentOpeningId()).toBe(2)
      expect(screen.getByTestId('g').textContent).toBe("again:Hello again!")
      expect(JSON.parse(localStorage.getItem(g.greetingKey('ana'))).opens).toBe(2)
    } finally { vi.useRealTimers() }
  })
  test('coming back after a long break across 6 AM gives the new day its Good Morning', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(at(2026, 12, 1, 23))
    try {
      render(<Greeting uid="ana" />)
      act(() => { openings.onVisibility('hidden', at(2026, 12, 1, 23, 5).getTime()) })
      vi.setSystemTime(at(2026, 12, 2, 7))
      act(() => { openings.onVisibility('visible', at(2026, 12, 2, 7).getTime()) })
      expect(screen.getByTestId('g').textContent).toBe('morning:Good Morning ☀️')
      expect(JSON.parse(localStorage.getItem(g.greetingKey('ana')))).toEqual({ cycle: '2026-12-02', opens: 1 })
    } finally { vi.useRealTimers() }
  })
  test('no signed-in user: no greeting, nothing stored', () => {
    render(<Greeting uid={null} />)
    expect(screen.getByTestId('g').textContent).toBe('none')
    expect(localStorage.length).toBe(0)
  })
})

describe('time zones and day boundaries (device-local wall clock)', () => {
  const withTZ = (tz, fn) => { const prev = process.env.TZ; process.env.TZ = tz; try { return fn() } finally { if (prev === undefined) delete process.env.TZ; else process.env.TZ = prev } }
  test('India (no DST): 05:59 IST belongs to the previous cycle, 06:00 IST starts a new one', () => {
    withTZ('Asia/Kolkata', () => {
      expect(g.cycleIdOf(new Date('2026-12-02T05:59:00+05:30'))).toBe('2026-12-01')
      expect(g.cycleIdOf(new Date('2026-12-02T06:00:00+05:30'))).toBe('2026-12-02')
    })
  })
  test('the boundary follows the DEVICE zone: the same instant can be either side of 6 AM', () => {
    const instant = new Date('2026-12-02T00:45:00Z') // 06:15 in India, 19:45 the day before in New York
    expect(withTZ('Asia/Kolkata', () => g.cycleIdOf(instant))).toBe('2026-12-02')
    expect(withTZ('America/New_York', () => g.cycleIdOf(instant))).toBe('2026-12-01')
  })
  test('daylight-saving day: 6 AM local is still the boundary (wall clock, not "now − 6 h")', () => {
    withTZ('America/New_York', () => {
      // 2026-03-08: clocks jump 02:00 → 03:00 in New York.
      // After the jump New York is EDT (UTC−4): 05:59 EDT = 09:59Z, 06:00 EDT = 10:00Z.
      // ("now − 6 h" would put the boundary at 07:00 EDT on this day instead.)
      expect(g.cycleIdOf(new Date('2026-03-08T09:59:00Z'))).toBe('2026-03-07') // 05:59 EDT
      expect(g.cycleIdOf(new Date('2026-03-08T10:00:00Z'))).toBe('2026-03-08') // 06:00 EDT
      expect(g.cycleIdOf(new Date('2026-03-08T06:30:00Z'))).toBe('2026-03-07') // 01:30 EST, before the jump
    })
  })
  test('month and year rollover before 6 AM', () => {
    withTZ('Asia/Kolkata', () => {
      expect(g.cycleIdOf(new Date('2027-01-01T03:00:00+05:30'))).toBe('2026-12-31')
      expect(g.cycleIdOf(new Date('2026-03-01T05:00:00+05:30'))).toBe('2026-02-28')
    })
  })
})
