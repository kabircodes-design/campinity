// Launch preparation (phase 1) — client side, local only:
//  - crash reporting: scrubbing, OFF by default, capped, never crashes the app;
//  - AppErrorBoundary: a render error shows a recovery screen, not a blank app;
//  - cover images: users can report a community/club; Admins can take the
//    cover down precisely (server side: tests/rules/launch-prep.emulator.test.mjs).
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { readFileSync } from 'node:fs'

const SRC = vi.hoisted(() => process.env.SRC_DIR)
const m = vi.hoisted(() => ({ adminCalls: [], reports: [] }))
vi.mock(`${SRC}/admin/hooks/useAdminSession.jsx`, () => ({ useAdminSession: () => ({ sessionToken: 'tok' }) }))
vi.mock(`${SRC}/admin/services/adminCallable.js`, () => ({
  callAdmin: async (name, data) => { m.adminCalls.push([name, data]); if (name === 'adminListReports') return { reports: m.reports }; return { ok: true } }
}))

const scrub = await import(`${SRC}/diagnostics/scrub.js`)
const crash = await import(`${SRC}/diagnostics/crashReporting.js`)
const { default: AppErrorBoundary } = await import(`${SRC}/components/AppErrorBoundary.jsx`)
const { default: AdminModerationPage } = await import(`${SRC}/admin/pages/AdminModerationPage.jsx`)
const src = (f) => readFileSync(`${SRC}/${f}`, 'utf8')

let stop = () => {}
beforeEach(() => { m.adminCalls = []; m.reports = [] })
afterEach(() => { cleanup(); stop(); stop = () => {} })

describe('scrubbing: nothing sensitive leaves the device', () => {
  test('tokens, keys, email links, emails, phone numbers and long ids are redacted', () => {
    const s = scrub.scrubText('id eyJhbGciOiJIUz.eyJ1aWQiOiJhbmEifQ.c2lnbmF0dXJlXw Bearer abc.def AIzaSyA1234567890abcdefghijk https://x/auth/action?mode=resetPassword&oobCode=SECRET123&apiKey=k ana.mehta@campus.edu +91 98765 43210 ' + 'a'.repeat(40))
    expect(s).not.toMatch(/eyJhbG|abc\.def|AIzaSy|SECRET123|ana\.mehta|98765|aaaaaaaaaa/)
    expect(s).toMatch(/\[token\]/)
    expect(s).toMatch(/\[email\]/)
    expect(scrub.scrubText('x'.repeat(5000)).length).toBeLessThanOrEqual(scrub.MAX_MESSAGE)
  })
  test('routes become templates (no ids or usernames)', () => {
    expect(scrub.routeTemplate('/messages/abc123XYZ/info')).toBe('/messages/:id/info')
    expect(scrub.routeTemplate('/student/alice')).toBe('/student/:id')
    expect(scrub.routeTemplate('/settings/privacy?x=1')).toBe('/settings/privacy')
    expect(scrub.routeTemplate('/auth/action')).toBe('/auth/action')
  })
  test('stack frames keep file:line:col, never origins or query strings', () => {
    const frames = scrub.scrubStack('Error: x\n    at f (https://campinity.app/assets/index-abc.js?token=SECRET:10:5)\n    at g (http://127.0.0.1:5310/src/a.jsx:2:3)')
    expect(frames.join(' ')).not.toMatch(/campinity\.app|127\.0\.0\.1|SECRET/)
    expect(frames[0]).toMatch(/assets\/index-abc\.js/)
  })
  test('a report carries only whitelisted fields — never customData, details or user ids', () => {
    const err = Object.assign(new Error('boom for ana@x.com'), { code: 'permission-denied', customData: { email: 'ana@x.com' }, details: { uid: 'u1' }, uid: 'u1' })
    const r = scrub.buildCrashReport(err, { kind: 'react', pathname: '/messages/chat123', platform: 'android', appVersion: '1.0.0', nowMs: 5 })
    expect(Object.keys(r).sort()).toEqual(['appVersion', 'code', 'kind', 'message', 'name', 'platform', 'route', 'stack', 'ts'])
    expect(JSON.stringify(r)).not.toMatch(/ana@x|u1|chat123/)
    expect(r).toMatchObject({ kind: 'react', route: '/messages/:id', platform: 'android', code: 'permission-denied' })
  })
})

describe('crash reporting is OFF unless the build turns it on', () => {
  test('only VITE_CRASH_REPORTING=on enables it', () => {
    expect(crash.crashReportingEnabled({})).toBe(false)
    expect(crash.crashReportingEnabled({ VITE_CRASH_REPORTING: 'true' })).toBe(false)
    expect(crash.crashReportingEnabled({ VITE_CRASH_REPORTING: 'on' })).toBe(true)
  })
  test('the current test/dev build has it off: errors are not sent', async () => {
    const send = vi.fn(async () => {})
    stop = crash.initCrashReporting({ send })
    expect(crash.reportError(new Error('x'))).toBe(false)
    // With reporting off the app registers no 'error' listener, so Vitest would
    // treat this synthetic event as a real uncaught exception: listen for it here.
    const seen = vi.fn((e) => e.preventDefault())
    window.addEventListener('error', seen)
    try {
      await act(async () => { window.dispatchEvent(new ErrorEvent('error', { error: new Error('uncaught'), cancelable: true })) })
    } finally {
      window.removeEventListener('error', seen)
    }
    expect(seen).toHaveBeenCalledTimes(1)
    expect(send).not.toHaveBeenCalled()
  })
  test('when enabled: uncaught errors and rejections are sent once each, scrubbed, capped per session', async () => {
    const send = vi.fn(async () => {})
    stop = crash.initCrashReporting({ enabled: true, send, platform: 'web', appVersion: '1.0.0' })
    await act(async () => {
      const same = new Error('token eyJaaaaaaaaa.eyJbbbbbbbbb.cccccccccc')
      window.dispatchEvent(new ErrorEvent('error', { error: same }))
      window.dispatchEvent(new ErrorEvent('error', { error: same })) // the same error again → not re-sent
      const ev = new Event('unhandledrejection'); ev.reason = new Error('rejected'); window.dispatchEvent(ev)
    })
    expect(send).toHaveBeenCalledTimes(2)
    expect(JSON.stringify(send.mock.calls)).not.toMatch(/eyJaaa/)
    for (let i = 0; i < 40; i++) crash.reportError(new Error(`distinct ${i}`))
    await act(async () => {})
    expect(send.mock.calls.length).toBeLessThanOrEqual(crash.MAX_PER_SESSION)
  })
  test('a failing transport never throws into the app', async () => {
    stop = crash.initCrashReporting({ enabled: true, send: async () => { throw new Error('offline') } })
    expect(() => crash.reportError(new Error('y'))).not.toThrow()
    await act(async () => {})
  })
})

describe('AppErrorBoundary', () => {
  function Boom() { throw new Error('render failed') }
  test('a render error shows a recovery screen with Reload (not a blank app)', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const onReload = vi.fn()
    render(<AppErrorBoundary onReload={onReload}><Boom /></AppErrorBoundary>)
    expect(screen.getByTestId('app-error-boundary').textContent).toMatch(/Something went wrong/)
    expect(screen.getByTestId('app-error-boundary').textContent).not.toMatch(/render failed/) // no raw error text
    fireEvent.click(screen.getByRole('button', { name: 'Reload Campinity' }))
    expect(onReload).toHaveBeenCalled()
    spy.mockRestore()
  })
  test('the app root is wrapped and crash reporting initialised (no-op by default)', () => {
    const main = src('main.jsx')
    expect(main).toMatch(/<AppErrorBoundary>/)
    expect(main).toMatch(/initCrashReporting\(\)/)
  })
})

describe('cover images: report and takedown', () => {
  test('community and club pages offer "Report" to non-owners', () => {
    expect(src('pages/CommunityDetailPage.jsx')).toMatch(/targetType="community"/)
    expect(src('pages/CommunityDetailPage.jsx')).toMatch(/Report club' : 'Report community'/)
    expect(src('pages/ClubDetailPage.jsx')).toMatch(/aria-label="Report club"[\s\S]*targetType="community"/)
  })
  test('Admin: a community report offers cover-only or cover+picture removal, sent precisely', async () => {
    m.reports = [{ id: 'r1', targetType: 'community', targetId: 'c1', targetOwnerUid: 'ana', reason: 'inappropriate', status: 'pending', createdAtMs: Date.now() }]
    render(<AdminModerationPage />)
    fireEvent.click(await screen.findByText(/inappropriate/i))
    expect(screen.queryByRole('button', { name: 'Remove content' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Remove cover image' }))
    expect(document.body.textContent).toMatch(/evidence copy is kept for 180 days/)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Confirm' })) })
    await waitFor(() => expect(m.adminCalls.find((c) => c[0] === 'adminModerateContent')[1]).toMatchObject({ reportId: 'r1', moderationAction: 'content_removed', targetType: 'community', targetId: 'c1', communityImages: ['coverImage'] }))
  })
  test('other report types keep the generic "Remove content"', async () => {
    m.reports = [{ id: 'r2', targetType: 'post', targetId: 'p1', reason: 'spam', status: 'pending', createdAtMs: Date.now() }]
    render(<AdminModerationPage />)
    fireEvent.click(await screen.findByText(/spam/i))
    expect(screen.getByRole('button', { name: 'Remove content' })).toBeTruthy()
  })
})
