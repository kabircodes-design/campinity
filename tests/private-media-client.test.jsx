// Client side of private media: path detection, batching, caching, refresh,
// pass-through of non-private URLs, and the hook used by the UI.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { act, cleanup, render, screen } from '@testing-library/react'

const SRC = vi.hoisted(() => process.env.SRC_DIR)
vi.mock(`${SRC}/firebase/firebase.js`, () => ({ auth: {}, db: {}, storage: {}, default: {} }))
const { privatePathOf, resolvePrivateMedia, usePrivateMediaUrl, PrivateMedia, __setPrivateMediaCallable } = await import(`${SRC}/media/privateMedia.jsx`)

let calls
const ok = (paths) => Object.fromEntries(paths.map((p) => [p, { url: `https://signed.test/${encodeURIComponent(p)}?n=${calls.length}`, expiresAtMs: Date.now() + 600000 }]))
beforeEach(() => {
  calls = []
  __setPrivateMediaCallable(async (paths) => { calls.push(paths); return ok(paths.filter((p) => !p.includes('denied'))) })
})
afterEach(() => { cleanup(); vi.useRealTimers() })

const legacy = (p) => `https://firebasestorage.googleapis.com/v0/b/campinity-app.firebasestorage.app/o/${encodeURIComponent(p)}?alt=media&token=abc`

describe('privatePathOf', () => {
  test('bare private paths and legacy download links map to Storage paths', () => {
    expect(privatePathOf('chatMedia/c/u/a.jpg')).toBe('chatMedia/c/u/a.jpg')
    expect(privatePathOf('stories/u/s/a.jpg')).toBe('stories/u/s/a.jpg')
    expect(privatePathOf(legacy('chatMedia/c/u/a.jpg'))).toBe('chatMedia/c/u/a.jpg')
  })
  test('public media and local previews are NOT private (passed through)', () => {
    expect(privatePathOf(legacy('campusAvatars/u/a.jpg'))).toBeNull()
    expect(privatePathOf('blob:http://x/123')).toBeNull()
    expect(privatePathOf('https://example.com/a.jpg')).toBeNull()
    expect(privatePathOf('')).toBeNull()
  })
})

describe('resolvePrivateMedia', () => {
  test('many requests in one tick become ONE server call; cached afterwards', async () => {
    const [a, b, c] = await Promise.all([resolvePrivateMedia('chatMedia/c/u/1.jpg'), resolvePrivateMedia('chatMedia/c/u/2.jpg'), resolvePrivateMedia(legacy('chatMedia/c/u/1.jpg'))])
    expect(calls).toHaveLength(1)
    expect(calls[0].sort()).toEqual(['chatMedia/c/u/1.jpg', 'chatMedia/c/u/2.jpg'])
    expect(a).toBe(c)
    expect(b).toMatch(/^https:\/\/signed\.test\//)
    await resolvePrivateMedia('chatMedia/c/u/1.jpg')
    expect(calls).toHaveLength(1)
  })
  test('denied paths resolve to null', async () => {
    expect(await resolvePrivateMedia('chatMedia/c/u/denied.jpg')).toBeNull()
  })
  test('public URLs come back unchanged without a server call', async () => {
    expect(await resolvePrivateMedia(legacy('products/u/p.jpg'))).toBe(legacy('products/u/p.jpg'))
    expect(calls).toHaveLength(0)
  })
  test('more than 50 paths are split into several calls', async () => {
    await Promise.all(Array.from({ length: 70 }, (_, i) => resolvePrivateMedia(`chatMedia/c/u/${i}.jpg`)))
    expect(calls.map((c) => c.length)).toEqual([50, 20])
  })
  test('an expiring URL is fetched again', async () => {
    __setPrivateMediaCallable(async (paths) => { calls.push(paths); return Object.fromEntries(paths.map((p) => [p, { url: `u${calls.length}`, expiresAtMs: Date.now() + 30000 }])) })
    expect(await resolvePrivateMedia('stories/u/s/x.jpg')).toBe('u1')
    expect(await resolvePrivateMedia('stories/u/s/x.jpg')).toBe('u2') // within the refresh margin
  })
})

describe('UI', () => {
  test('PrivateMedia renders the short-lived URL, and the fallback when denied', async () => {
    render(<div><PrivateMedia source="chatMedia/c/u/ok.jpg" alt="ok" /><PrivateMedia source="chatMedia/c/u/denied.jpg" alt="no" fallback={<span>unavailable</span>} /></div>)
    expect((await screen.findByAltText('ok')).getAttribute('src')).toMatch(/^https:\/\/signed\.test\//)
    expect(await screen.findByText('unavailable')).toBeTruthy()
    expect(screen.queryByAltText('no')).toBeNull()
  })
  test('the hook passes public URLs straight through', async () => {
    function Probe() { const { url } = usePrivateMediaUrl('https://cdn.example/a.png'); return <p>{url}</p> }
    render(<Probe />)
    expect(screen.getByText('https://cdn.example/a.png')).toBeTruthy()
    await act(async () => {})
    expect(calls).toHaveLength(0)
  })
})
