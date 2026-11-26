// Phase 3 — P1-6: Admin Marketplace lists must never show the response of an
// OLDER request after the Admin switched filters (it let "Suspend" act on the
// wrong kind of seller). Responses are resolved out of order on purpose.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'

const SRC = vi.hoisted(() => process.env.SRC_DIR)
const m = vi.hoisted(() => ({ pending: [] }))

vi.mock(`${SRC}/admin/hooks/useAdminSession.jsx`, () => ({ useAdminSession: () => ({ sessionToken: 'tok' }) }))
vi.mock(`${SRC}/admin/services/adminCallable.js`, () => ({
  callAdmin: (name, data) => new Promise((resolve) => m.pending.push({ name, data, resolve }))
}))
vi.mock(`${SRC}/navigation/overlayBackStack.js`, () => ({ useBackToClose: () => {} }))

const { default: AdminMarketplacePage } = await import(`${SRC}/admin/pages/AdminMarketplacePage.jsx`)
const find = (pred) => m.pending.find(pred)
const sellers = (kind) => (kind === 'brands'
  ? { sellers: [{ uid: 'bob', name: 'Chai Collective', category: 'food', status: 'active', verified: true }] }
  : { sellers: [{ uid: 'alice', name: 'Alice Mehta', collegeName: 'City College', status: 'active' }] })
const rows = () => screen.queryAllByTestId('admin-seller-row').map((r) => r.textContent)
const settle = () => act(async () => { await Promise.resolve() })

beforeEach(() => { m.pending = [] })
afterEach(() => cleanup())

describe('Admin Marketplace — stale responses', () => {
  test('Sellers: brands → students quickly; the slower brands response arriving last is ignored', async () => {
    render(<AdminMarketplacePage />)
    fireEvent.click(screen.getByRole('tab', { name: /Sellers/ }))
    const brandsReq = find((p) => p.name === 'adminListMarketplaceSellers' && p.data.kind === 'brands')
    fireEvent.click(screen.getByRole('button', { name: 'Student sellers' }))
    const studentsReq = find((p) => p.name === 'adminListMarketplaceSellers' && p.data.kind === 'students')
    expect(brandsReq && studentsReq).toBeTruthy()
    studentsReq.resolve(sellers('students')); await settle()
    brandsReq.resolve(sellers('brands')); await settle() // late, stale
    expect(rows().join(' ')).toContain('Alice Mehta')
    expect(rows().join(' ')).not.toContain('Chai Collective')
  })

  test('Sellers: switching filters clears the previous rows immediately (no Suspend on the old list while loading)', async () => {
    render(<AdminMarketplacePage />)
    fireEvent.click(screen.getByRole('tab', { name: /Sellers/ }))
    find((p) => p.data.kind === 'brands').resolve(sellers('brands')); await settle()
    expect(rows().join(' ')).toContain('Chai Collective')
    fireEvent.click(screen.getByRole('button', { name: 'Student sellers' }))
    await settle()
    expect(rows()).toEqual([]) // old brand row gone while the student list loads
  })

  test('Brand applications: a late "submitted" response never replaces the "all" list', async () => {
    render(<AdminMarketplacePage />)
    fireEvent.click(screen.getByRole('tab', { name: /Brand applications/ }))
    const submittedReq = find((p) => p.name === 'adminListBrandApplications' && p.data.status === 'submitted')
    fireEvent.click(screen.getByRole('button', { name: 'All' }))
    const allReq = find((p) => p.name === 'adminListBrandApplications' && p.data.status === 'all')
    allReq.resolve({ applications: [{ uid: 'bob', brandName: 'Chai Collective', status: 'approved', evidenceCount: 1, submittedAtMs: Date.now() }] }); await settle()
    submittedReq.resolve({ applications: [] }); await settle() // late, stale
    expect(screen.queryAllByTestId('admin-brand-application')).toHaveLength(1)
  })

  test('Listings: a late response for a previous load is ignored too', async () => {
    render(<AdminMarketplacePage />)
    const first = find((p) => p.name === 'adminListMarketplaceProducts')
    // Retry-style reload: switch away and back, which issues a second request.
    fireEvent.click(screen.getByRole('tab', { name: /Sellers/ }))
    fireEvent.click(screen.getByRole('tab', { name: /Listings/ }))
    const second = m.pending.filter((p) => p.name === 'adminListMarketplaceProducts')[1]
    second.resolve({ products: [{ id: 'new', name: 'Fresh listing', price: 1, category: 'books' }] }); await settle()
    first.resolve({ products: [{ id: 'old', name: 'Stale listing', price: 1, category: 'books' }] }); await settle()
    expect(screen.queryAllByTestId('admin-listing-row').map((r) => r.textContent).join(' ')).toContain('Fresh listing')
    expect(screen.queryAllByTestId('admin-listing-row').map((r) => r.textContent).join(' ')).not.toContain('Stale listing')
  })
})
