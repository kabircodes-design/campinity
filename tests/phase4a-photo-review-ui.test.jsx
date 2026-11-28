// Phase 4A · manual photo review — UI. The student sees their pending /
// rejected status (and can cancel); the Admin queue previews privately and
// can't reject without a reason. Server logic and authorization are covered in
// tests/rules/phase4a-photo-review.emulator.test.mjs.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

const SRC = vi.hoisted(() => process.env.SRC_DIR)
const m = vi.hoisted(() => ({ status: null, calls: [], adminCalls: [], items: [] }))

vi.mock(`${SRC}/firebase/firebase.js`, () => ({ auth: { currentUser: { uid: 'alice' } }, db: {}, storage: {}, default: {} }))
vi.mock('firebase/firestore', async (orig) => ({ ...(await orig()), doc: (...a) => a.slice(1).join('/'), onSnapshot: (_ref, cb) => { cb({ exists: () => Boolean(m.status), data: () => m.status }); return () => {} } }))
vi.mock('firebase/functions', () => ({ getFunctions: () => ({}), httpsCallable: (_f, name) => async (data) => { m.calls.push([name, data]); return { data: { status: 'cancelled' } } } }))
vi.mock(`${SRC}/admin/hooks/useAdminSession.jsx`, () => ({ useAdminSession: () => ({ sessionToken: 'tok' }) }))
vi.mock(`${SRC}/admin/services/adminCallable.js`, () => ({
  callAdmin: async (name, data) => {
    m.adminCalls.push([name, data])
    if (name === 'adminListPhotoSubmissions') return { items: m.items }
    if (name === 'adminGetPhotoSubmissionPreview') return { url: 'data:image/jpeg;base64,QQ==' }
    return { status: data.decision }
  }
}))

const { default: PhotoReviewStatus } = await import(`${SRC}/avatar/PhotoReviewStatus.jsx`)
const { default: AdminProfilePhotosPage } = await import(`${SRC}/admin/pages/AdminProfilePhotosPage.jsx`)

beforeEach(() => { m.status = null; m.calls = []; m.adminCalls = []; m.items = [] })
afterEach(cleanup)

describe('student status', () => {
  test('pending: explains it appears after Admin approval; Cancel calls the server', async () => {
    m.status = { status: 'pending', submissionId: 's1' }
    render(<PhotoReviewStatus uid="alice" target="photo" />)
    expect(screen.getByTestId('photo-review-pending').textContent).toMatch(/after an Admin approves it/)
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(m.calls).toEqual([['cancelProfilePhotoSubmission', { target: 'photo' }]]))
  })
  test('rejected: shows the Admin reason', () => {
    m.status = { status: 'rejected', rejectionReason: 'Please use a clear photo of yourself.' }
    render(<PhotoReviewStatus uid="alice" target="campusAvatar" />)
    expect(screen.getByTestId('photo-review-rejected').textContent).toMatch(/Please use a clear photo of yourself\./)
  })
  test('approved / nothing submitted: no banner', () => {
    m.status = { status: 'approved' }
    const { container } = render(<PhotoReviewStatus uid="alice" />)
    expect(container.textContent).toBe('')
  })
})

describe('Admin queue', () => {
  const item = { id: 's1', uid: 'bob', target: 'photo', status: 'pending', createdAtMs: Date.now(), submitter: { displayName: 'Bob', username: 'bob', college: 'College One', verifiedCampus: true } }
  test('lists pending submissions with submitter context, previews privately, approves', async () => {
    m.items = [item]
    render(<AdminProfilePhotosPage />)
    fireEvent.click(await screen.findByTestId('photo-submission-row'))
    await waitFor(() => expect(screen.getByAltText('Submitted photo').getAttribute('src')).toMatch(/^data:image\//))
    fireEvent.click(screen.getByRole('button', { name: /Approve/ }))
    await waitFor(() => expect(m.adminCalls.find((c) => c[0] === 'adminReviewPhotoSubmission')[1]).toMatchObject({ sessionToken: 'tok', submissionId: 's1', decision: 'approved' }))
  })
  test('reject is impossible without a reason; with one it is sent', async () => {
    m.items = [item]
    render(<AdminProfilePhotosPage />)
    fireEvent.click(await screen.findByTestId('photo-submission-row'))
    fireEvent.click(await screen.findByRole('button', { name: /Reject…/ }))
    const send = screen.getByRole('button', { name: /^Reject$/ })
    expect(send.disabled).toBe(true)
    fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: 'Not a photo of you.' } })
    expect(send.disabled).toBe(false)
    fireEvent.click(send)
    await waitFor(() => expect(m.adminCalls.find((c) => c[0] === 'adminReviewPhotoSubmission')[1]).toMatchObject({ decision: 'rejected', reason: 'Not a photo of you.' }))
  })
})
