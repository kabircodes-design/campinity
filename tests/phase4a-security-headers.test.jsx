// Phase 4A · WS8 web security headers (audit P1-10). vercel.json used to have
// only the SPA rewrite: no clickjacking protection (incl. /admin), no MIME
// sniffing protection, full-URL referrers, no CSP. The safe headers are now
// enforced; the CSP ships REPORT-ONLY first (it can't break anything), to be
// enforced after a clean preview soak. This guards against them being removed
// or weakened, and keeps the CSP's inline-script hash in sync with index.html.
import { describe, expect, test } from 'vitest'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(process.env.SRC_DIR, '..')
const vercel = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8'))
const all = (vercel.headers || []).find((h) => h.source === '/(.*)')
const header = (key) => all?.headers.find((h) => h.key.toLowerCase() === key.toLowerCase())?.value

describe('vercel.json security headers', () => {
  test('applied to every route, and the SPA rewrite is still there', () => {
    expect(all).toBeTruthy()
    expect(vercel.rewrites).toEqual([{ source: '/(.*)', destination: '/index.html' }])
  })
  test('enforced: no framing, no MIME sniffing, limited referrer, HSTS, scoped device permissions', () => {
    expect(header('X-Frame-Options')).toBe('DENY')
    expect(header('X-Content-Type-Options')).toBe('nosniff')
    expect(header('Referrer-Policy')).toBe('strict-origin-when-cross-origin')
    expect(header('Strict-Transport-Security')).toMatch(/max-age=\d{7,}/)
    const pp = header('Permissions-Policy')
    for (const f of ['camera=(self)', 'microphone=(self)', 'geolocation=(self)', 'payment=()']) expect(pp).toContain(f)
  })
  test('COOP keeps Google sign-in popups working (same-origin would break them)', () => {
    expect(header('Cross-Origin-Opener-Policy')).toBe('same-origin-allow-popups')
  })
  test("CSP (report-only for now): no plugins, no framing, no foreign base/form targets, no 'unsafe-inline' scripts", () => {
    const csp = header('Content-Security-Policy-Report-Only')
    expect(csp).toBeTruthy()
    expect(csp).toContain("default-src 'self'")
    expect(csp).toContain("object-src 'none'")
    expect(csp).toContain("frame-ancestors 'none'")
    expect(csp).toContain("base-uri 'self'")
    const scriptSrc = csp.split(';').find((d) => d.trim().startsWith('script-src'))
    expect(scriptSrc).not.toContain("'unsafe-inline'")
    expect(scriptSrc).not.toContain("'unsafe-eval'")
  })
  test("the CSP allows exactly index.html's inline theme script (hash in sync)", () => {
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8')
    const inline = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => `'sha256-${crypto.createHash('sha256').update(m[1]).digest('base64')}'`)
    expect(inline.length).toBeGreaterThan(0)
    const csp = header('Content-Security-Policy-Report-Only')
    for (const h of inline) expect(csp).toContain(h)
  })
})

// Phase 4A (CSP enforcement review): the policy names exact origins — no broad
// wildcards that would let any project's functions or any Google API host in —
// and stays REPORT-ONLY until a preview soak shows no violations (see
// docs/PHASE_4A_FINAL_VERIFICATION.md for the unresolved origins).
describe('CSP precision', () => {
  test('no broad wildcards or a bare https: source', () => {
    const csp = header('Content-Security-Policy-Report-Only')
    for (const bad of ['*.googleapis.com', '*.cloudfunctions.net', '*.run.app', '*.firebaseapp.com', '*.firebaseio.com']) expect(csp).not.toContain(bad)
    for (const directive of csp.split(';')) expect(directive.trim().split(/\s+/).slice(1)).not.toContain('https:')
  })
  test('the Functions host is this project only; not enforced yet', () => {
    const csp = header('Content-Security-Policy-Report-Only')
    expect(csp).toContain('https://us-central1-campinity-app.cloudfunctions.net')
    expect(header('Content-Security-Policy')).toBeUndefined()
  })
})
