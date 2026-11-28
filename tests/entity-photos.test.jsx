// Community / Club / Group profile pictures — client side. Server logic,
// authorization and rules: tests/rules/entity-photo-review.emulator.test.mjs.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

const SRC = vi.hoisted(() => process.env.SRC_DIR)
const m = vi.hoisted(() => ({ status: null, calls: [], adminCalls: [], items: [], upload: null, submitErr: null, cropResult: true }))

vi.mock(`${SRC}/firebase/firebase.js`, () => ({ auth: { currentUser: { uid: 'ana' } }, db: {}, storage: {}, default: {} }))
vi.mock('firebase/firestore', async (orig) => ({ ...(await orig()), doc: (...a) => a.slice(1).join('/'), onSnapshot: (ref, cb) => { m.calls.push(['snapshot', ref]); m.push = (s) => cb({ exists: () => Boolean(s), data: () => s }); cb({ exists: () => Boolean(m.status), data: () => m.status }); return () => {} } }))
vi.mock('firebase/functions', () => ({ getFunctions: () => ({}), httpsCallable: (_f, name) => async (data) => { m.calls.push([name, data]); if (name === 'submitProfilePhoto' && m.submitErr) throw m.submitErr; return { data: { status: name === 'submitProfilePhoto' ? 'pending' : 'cancelled' } } } }))
vi.mock(`${SRC}/avatar/quarantineUpload.js`, () => ({
  uploadToQuarantine: async () => 'quarantine/profilePhotos/ana/x.jpg',
  uploadToQuarantineWithProgress: (uid, blob, opts) => { m.calls.push(['upload', uid, blob.type]); return m.upload ? m.upload(opts) : (opts.onProgress?.(0.5), opts.onProgress?.(1), Promise.resolve(`quarantine/profilePhotos/${uid}/1.jpg`)) }
}))
vi.mock(`${SRC}/media/useImageCropper.jsx`, () => ({
  useImageCropper: () => [null, async (file, preset) => { m.calls.push(['crop', preset]); return m.cropResult ? new File([new Uint8Array(10)], 'cropped.jpg', { type: 'image/jpeg' }) : null }]
}))
vi.mock(`${SRC}/media/privateMedia.jsx`, () => ({ PrivateMedia: ({ source, fallback, placeholder, ...p }) => (source === 'broken' ? fallback : <img src={`signed:${source}`} {...p} />) }))
vi.mock(`${SRC}/admin/hooks/useAdminSession.jsx`, () => ({ useAdminSession: () => ({ sessionToken: 'tok' }) }))
vi.mock(`${SRC}/admin/services/adminCallable.js`, () => ({
  callAdmin: async (name, data) => { m.adminCalls.push([name, data]); if (name === 'adminListPhotoSubmissions') return { items: m.items }; if (name === 'adminGetPhotoSubmissionPreview') return { url: 'data:image/jpeg;base64,QQ==' }; return { status: data.decision } }
}))

const { CommunityAvatar, GroupAvatar } = await import(`${SRC}/components/EntityAvatar.jsx`)
const { default: EntityPhotoSheet, entityPhotoFileProblem } = await import(`${SRC}/components/EntityPhotoSheet.jsx`)
const { default: AdminProfilePhotosPage, submissionTitle } = await import(`${SRC}/admin/pages/AdminProfilePhotosPage.jsx`)

beforeEach(() => { m.status = null; m.calls = []; m.adminCalls = []; m.items = []; m.upload = null; m.submitErr = null; m.cropResult = true; URL.createObjectURL = () => 'blob:preview'; URL.revokeObjectURL = () => {} })
afterEach(cleanup)

const jpg = (size = 1000, type = 'image/jpeg') => { const f = new File([new Uint8Array(1)], 'p.jpg', { type }); Object.defineProperty(f, 'size', { value: size }); return f }

describe('display: own picture or a default — never a broken image, never the cover', () => {
  test('community: the approved picture; a failed load falls back to initials', () => {
    const { container } = render(<CommunityAvatar src="https://cdn.example/icon.jpg" name="Robotics Club" />)
    const img = container.querySelector('img')
    expect(img.getAttribute('src')).toBe('https://cdn.example/icon.jpg')
    fireEvent.error(img)
    expect(container.querySelector('img')).toBeNull()
    expect(container.textContent).toMatch(/RC/)
  })
  test('community without a picture: default initials (the cover is not used as the avatar)', () => {
    const { container } = render(<CommunityAvatar src="" name="Chess Club" />)
    expect(container.querySelector('[data-entity-avatar="default"]').textContent).toMatch(/CC/)
  })
  test('group: private photo via short-lived URL; missing or unreadable → default icon', () => {
    const a = render(<GroupAvatar source="chatMedia/g1/ana/1.jpg" />)
    expect(a.container.querySelector('img').getAttribute('src')).toBe('signed:chatMedia/g1/ana/1.jpg')
    a.unmount()
    expect(render(<GroupAvatar source="" />).container.querySelector('[data-entity-avatar="default"]')).toBeTruthy()
    cleanup()
    expect(render(<GroupAvatar source="broken" />).container.querySelector('[data-entity-avatar="default"]')).toBeTruthy()
  })
})

describe('file checks before cropping', () => {
  test('JPG/PNG/WEBP up to 15 MB; others refused with a clear message', () => {
    expect(entityPhotoFileProblem(jpg())).toBe('')
    expect(entityPhotoFileProblem(jpg(1000, 'image/png'))).toBe('')
    expect(entityPhotoFileProblem(jpg(1000, 'image/gif'))).toMatch(/isn't supported/)
    expect(entityPhotoFileProblem(jpg(1000, 'application/pdf'))).toMatch(/isn't supported/)
    expect(entityPhotoFileProblem(jpg(16 * 1024 * 1024))).toMatch(/too large/)
  })
})

describe('change a picture (EntityPhotoSheet)', () => {
  const openSheet = (props = {}) => render(<EntityPhotoSheet open onClose={() => {}} target="communityIcon" entityId="c-rob" entityKind="community" entityName="Robotics" currentSource="https://cdn.example/old.jpg" {...props} />)
  const choose = async (file = jpg()) => { await act(async () => { fireEvent.change(screen.getByTestId('entity-photo-input'), { target: { files: [file] } }) }) }

  for (const [target, kind, id] of [['communityIcon', 'community', 'c-rob'], ['communityIcon', 'club', 'club-chess'], ['groupAvatar', 'group', 'g1']]) {
    test(`${kind}: crop (square 512 preset) → preview → upload with progress → sent for review`, async () => {
      openSheet({ target, entityKind: kind, entityId: id })
      await choose()
      expect(m.calls).toContainEqual(['crop', 'avatar'])
      expect(await screen.findByRole('button', { name: 'Send for review' })).toBeTruthy()
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Send for review' })) })
      expect(await screen.findByTestId('entity-photo-sent')).toBeTruthy()
      expect(m.calls.find((c) => c[0] === 'submitProfilePhoto')[1]).toEqual({ quarantinePath: 'quarantine/profilePhotos/ana/1.jpg', target, entityId: id })
    })
  }

  test('wrong file type: clear message, nothing uploaded', async () => {
    openSheet()
    await choose(jpg(100, 'application/pdf'))
    expect(screen.getByRole('alert').textContent).toMatch(/isn't supported/)
    expect(m.calls.some((c) => c[0] === 'upload' || c[0] === 'crop')).toBe(false)
  })

  test('cropper cancelled: nothing happens', async () => {
    m.cropResult = false
    openSheet()
    await choose()
    expect(screen.queryByRole('button', { name: 'Send for review' })).toBeNull()
    expect(m.calls.some((c) => c[0] === 'upload')).toBe(false)
  })

  test('network failure: truthful message and "Try again" re-sends the same cropped picture', async () => {
    m.submitErr = Object.assign(new Error('unavailable'), { code: 'functions/unavailable' })
    openSheet()
    await choose()
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: 'Send for review' })) })
    expect((await screen.findByRole('alert')).textContent).toMatch(/temporarily unavailable/)
    m.submitErr = null
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Try again/ })) })
    expect(await screen.findByTestId('entity-photo-sent')).toBeTruthy()
    expect(m.calls.filter((c) => c[0] === 'crop')).toHaveLength(1) // not re-cropped
  })

  test('upload can be cancelled; back to the preview, nothing submitted', async () => {
    m.upload = ({ signal, onProgress }) => new Promise((_, reject) => { onProgress(0.3); signal.addEventListener('abort', () => reject(Object.assign(new Error('canceled'), { code: 'storage/canceled' }))) })
    openSheet()
    await choose()
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: 'Send for review' })) })
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('30')
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Cancel upload' })) })
    expect(await screen.findByRole('button', { name: 'Send for review' })).toBeTruthy()
    expect(m.calls.some((c) => c[0] === 'submitProfilePhoto')).toBe(false)
  })

  test('device finding: offline → fails at once with the offline message, picture kept for "Try again"', async () => {
    Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => false })
    try {
      openSheet()
      await choose()
      await act(async () => { fireEvent.click(await screen.findByRole('button', { name: 'Send for review' })) })
      expect(screen.getByRole('alert').textContent).toMatch(/offline/i)
      expect(m.calls.some((c) => c[0] === 'upload')).toBe(false)
      expect(screen.getByRole('button', { name: /Try again/ })).toBeTruthy()
    } finally { delete window.navigator.onLine }
  })

  test('device finding: going offline mid-upload aborts it with the offline message', async () => {
    m.upload = ({ signal }) => new Promise((_, reject) => { signal.addEventListener('abort', () => reject(Object.assign(new Error('canceled'), { code: 'storage/canceled' }))) })
    openSheet()
    await choose()
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: 'Send for review' })) })
    await act(async () => { window.dispatchEvent(new Event('offline')) })
    expect(screen.getByRole('alert').textContent).toMatch(/offline/i)
  })

  test('device finding: a decision that arrives while the sheet is open is shown (not "sent")', async () => {
    openSheet()
    await choose()
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: 'Send for review' })) })
    expect(screen.getByTestId('entity-photo-sent')).toBeTruthy()
    await act(async () => { m.push({ status: 'rejected', rejectionReason: 'Logo text is unreadable', submissionId: 's9' }) })
    expect(screen.queryByTestId('entity-photo-sent')).toBeNull()
    expect(screen.getByTestId('entity-photo-rejected').textContent).toMatch(/Logo text is unreadable/)
  })

  test('pending: says the current picture stays; managers can withdraw', async () => {
    m.status = { status: 'pending', entityKind: 'community', entityId: 'c-rob' }
    openSheet()
    expect(screen.getByTestId('entity-photo-pending').textContent).toMatch(/current one stays/)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Withdraw' })) })
    expect(m.calls.find((c) => c[0] === 'cancelProfilePhotoSubmission')[1]).toEqual({ target: 'communityIcon', entityId: 'c-rob' })
    expect(m.calls).toContainEqual(['snapshot', 'communities/c-rob/photoReview/status'])
  })

  test('rejected: the reason is shown', () => {
    m.status = { status: 'rejected', rejectionReason: 'Contains a phone number' }
    openSheet({ target: 'groupAvatar', entityKind: 'group', entityId: 'g1' })
    expect(screen.getByTestId('entity-photo-rejected').textContent).toMatch(/Contains a phone number/)
    expect(m.calls).toContainEqual(['snapshot', 'chats/g1/photoReview/status'])
  })

  test('remove: only after confirming; calls the explicit remove action', async () => {
    const onRemove = vi.fn(async () => {})
    openSheet({ onRemove })
    window.confirm = () => false
    fireEvent.click(screen.getByRole('button', { name: /Remove community picture/ }))
    expect(onRemove).not.toHaveBeenCalled()
    window.confirm = () => true
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Remove community picture/ })) })
    expect(onRemove).toHaveBeenCalledTimes(1)
  })

  test('no picture yet: no remove button; default avatar shown', () => {
    openSheet({ currentSource: '', onRemove: async () => {} })
    expect(screen.queryByRole('button', { name: /Remove/ })).toBeNull()
    expect(document.querySelector('[data-entity-avatar="default"]')).toBeTruthy()
  })
})

describe('Admin queue: entity type is unmistakable', () => {
  const base = { status: 'pending', createdAtMs: Date.now(), submitter: { displayName: 'Ana', username: 'ana' } }
  test('Community / Club / Group badges with names; student photos unchanged', async () => {
    m.items = [
      { ...base, id: 'a', uid: 'ana', target: 'communityIcon', entity: { kind: 'community', id: 'c-rob', name: 'Robotics', exists: true, privacy: 'public', membersCount: 3, hasCurrentPicture: true } },
      { ...base, id: 'b', uid: 'dee', target: 'communityIcon', entity: { kind: 'club', id: 'club-chess', name: 'Chess Club', exists: true, privacy: 'private', membersCount: 2, hasCurrentPicture: false } },
      { ...base, id: 'c', uid: 'ana', target: 'groupAvatar', entity: { kind: 'group', id: 'g1', name: 'Study group', exists: true, privacy: 'private', membersCount: 2, hasCurrentPicture: true } },
      { ...base, id: 'd', uid: 'cy', target: 'photo', submitter: { displayName: 'Cy', username: 'cy', college: 'C1' } }
    ]
    render(<AdminProfilePhotosPage />)
    const rows = await screen.findAllByTestId('photo-submission-row')
    expect(rows).toHaveLength(4)
    expect(screen.getAllByTestId('photo-entity-kind').map((e) => e.textContent)).toEqual(['Community', 'Club', 'Group'])
    expect(rows[1].textContent).toMatch(/Chess Club/)
    expect(rows[3].textContent).toMatch(/Profile photo/)
    fireEvent.click(rows[1])
    await waitFor(() => expect(document.body.textContent).toMatch(/Private \(members only\)/))
    expect(document.body.textContent).toMatch(/None \(default avatar\)/)
  })
  test('titles', () => {
    expect(submissionTitle({ target: 'groupAvatar', entity: { kind: 'group' } })).toBe('Group picture')
    expect(submissionTitle({ target: 'communityIcon', entity: { kind: 'club' } })).toBe('Club picture')
    expect(submissionTitle({ target: 'campusAvatar' })).toBe('Campus avatar (from a selfie)')
  })
})
