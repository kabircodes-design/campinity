// Phase 4A · WS1 chat attachment URLs — rendering side. Messages stored
// BEFORE the Firestore rule tightening can still carry a javascript:,
// data:text/html or external link. The renderer must never turn them into a
// clickable link, a playable source or a loaded image: chat attachments only
// resolve through private storage, and no other URL helper passes an unsafe
// scheme through.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'

const SRC = vi.hoisted(() => process.env.SRC_DIR)
vi.mock(`${SRC}/firebase/firebase.js`, () => ({ auth: {}, db: {}, storage: {}, default: {} }))
const { safePublicUrl, resolvePrivateMedia, freshDownloadUrl, usePrivateMediaUrl, __setPrivateMediaCallable } = await import(`${SRC}/media/privateMedia.jsx`)

beforeEach(() => {
  __setPrivateMediaCallable(async (paths) => Object.fromEntries(paths.map((p) => [p, { url: `https://signed.test/${encodeURIComponent(p)}`, expiresAtMs: Date.now() + 600000 }])))
})
afterEach(cleanup)

const UNSAFE = ['javascript:alert(document.domain)', ' JavaScript:alert(1)', 'data:text/html,<script>alert(1)</script>', 'vbscript:msgbox(1)', 'file:///etc/passwd', '//evil.example/x']

function Link({ source, privateOnly }) {
  const { url, failed } = usePrivateMediaUrl(source, { privateOnly })
  return <a data-testid="link" data-failed={String(failed)} href={url || undefined}>file</a>
}

describe('safePublicUrl', () => {
  test.each(UNSAFE)('refuses %s', (u) => expect(safePublicUrl(u)).toBeNull())
  test('keeps https, blob and data: images', () => {
    expect(safePublicUrl('https://firebasestorage.googleapis.com/x')).toBe('https://firebasestorage.googleapis.com/x')
    expect(safePublicUrl('blob:https://app/123')).toBe('blob:https://app/123')
    expect(safePublicUrl('data:image/svg+xml;utf8,<svg/>')).toBe('data:image/svg+xml;utf8,<svg/>')
  })
})

describe('chat attachments (privateOnly) never render a stored unsafe or external URL', () => {
  test.each([...UNSAFE, 'https://phish.example/invoice.pdf', 'https://tracker.example/pixel.png'])('%s -> no href, shown as unavailable', async (u) => {
    render(<Link source={u} privateOnly />)
    const a = screen.getByTestId('link')
    expect(a.getAttribute('href')).toBeNull()
    expect(a.getAttribute('data-failed')).toBe('true')
    expect(await resolvePrivateMedia(u, { privateOnly: true })).toBeNull()
    expect(await freshDownloadUrl(u, { privateOnly: true })).toBeNull()
  })
  test('a private path still resolves to a short-lived URL', async () => {
    render(<Link source="chatMedia/a_b/a/1-x.pdf" privateOnly />)
    await waitFor(() => expect(screen.getByTestId('link').getAttribute('href')).toMatch(/^https:\/\/signed\.test\//))
  })
})

describe('other media helpers never pass an unsafe scheme through', () => {
  test.each(UNSAFE)('%s', async (u) => {
    render(<Link source={u} />)
    expect(screen.getByTestId('link').getAttribute('href')).toBeNull()
    expect(await resolvePrivateMedia(u)).toBeNull()
    expect(await freshDownloadUrl(u)).toBeNull()
  })
})
