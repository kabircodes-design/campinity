// College-ID form: "Take a photo" (direct rear-camera capture) next to the
// gallery picker. Both inputs must feed the SAME validation → compression →
// upload path. The service layer is mocked here (its pipeline has its own
// tests); this covers the form's camera/gallery wiring.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

vi.setConfig({ testTimeout: 30000 })
const SRC = vi.hoisted(() => process.env.SRC_DIR)
const m = vi.hoisted(() => ({ native: false, coarse: false, submits: [], release: null }))

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => m.native, isPluginAvailable: () => false },
  registerPlugin: () => ({ clearCapturedPhotos: async () => ({ deleted: 0 }) }) // capture cleanup (Phase 2)
}))
vi.mock(`${SRC}/verification/idVerificationService.js`, () => ({
  getMyVerificationState: async () => ({ verified: false, pending: null, lastRejected: null }),
  submitIdVerification: (args) => {
    m.submits.push(args)
    return new Promise((resolve) => { m.release = () => resolve({ requestId: 'R1', alreadyPending: false }) })
  }
}))

const { default: IdVerificationForm } = await import(`${SRC}/verification/IdVerificationForm.jsx`)
const { ACCEPT_ATTRIBUTE, prepareIdPhoto } = await import(`${SRC}/verification/idImage.js`)

const realMatchMedia = window.matchMedia
beforeEach(() => {
  m.native = false; m.coarse = false; m.submits = []; m.release = null
  window.matchMedia = (q) => ({ matches: q === '(pointer: coarse)' ? m.coarse : false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })
  globalThis.URL.createObjectURL = () => 'blob:preview'
  globalThis.URL.revokeObjectURL = () => {}
})
afterEach(() => { cleanup(); window.matchMedia = realMatchMedia })

const photo = (name = 'IMG_0001.jpg', type = 'image/jpeg', size = 3 * 1024 * 1024) => {
  const f = new File(['x'], name, { type })
  Object.defineProperty(f, 'size', { value: size })
  return f
}
const renderForm = async () => {
  render(<IdVerificationForm uid="u1" variant="app" />)
  await screen.findByText('Choose a photo of your ID')
}
const choose = (input, file) => fireEvent.change(input, { target: { files: [file] } })

describe('which options are offered', () => {
  test('Android app: gallery AND "Take a photo" (rear camera, image/* — what Capacitor needs to open the camera)', async () => {
    m.native = true
    await renderForm()
    const gallery = document.querySelector('#id-photo')
    const camera = document.querySelector('#id-camera')
    expect(gallery.getAttribute('accept')).toBe(ACCEPT_ATTRIBUTE)
    expect(gallery.hasAttribute('capture')).toBe(false)
    expect(camera.getAttribute('accept')).toBe('image/*')
    expect(camera.getAttribute('capture')).toBe('environment')
    expect(screen.getByText('Take a photo').closest('label').getAttribute('for')).toBe('id-camera')
  })

  test('mobile browser (touch-first): camera offered too', async () => {
    m.coarse = true
    await renderForm()
    expect(document.querySelector('#id-camera')).not.toBeNull()
  })

  test('desktop browser: gallery/file only — no camera button that would just open a file dialog', async () => {
    await renderForm()
    expect(document.querySelector('#id-photo')).not.toBeNull()
    expect(document.querySelector('#id-camera')).toBeNull()
    expect(screen.queryByText('Take a photo')).toBeNull()
  })
})

describe('camera and gallery share one pipeline', () => {
  test('camera photo → preview + name → submitted through the same submitIdVerification()', async () => {
    m.native = true
    await renderForm()
    const shot = photo('1733041234567.jpg')
    choose(document.querySelector('#id-camera'), shot)
    expect(await screen.findByAltText('Selected ID photo')).toBeTruthy()
    expect(screen.getByText(/1733041234567\.jpg · 3\.0 MB/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Submit for review' }))
    await waitFor(() => expect(m.submits).toHaveLength(1))
    expect(m.submits[0].file).toBe(shot)
    expect(m.submits[0].uid).toBe('u1')
    await act(async () => m.release())
    expect(await screen.findByText('ID submitted for review')).toBeTruthy()
  })

  test('gallery photo → the same submitIdVerification()', async () => {
    m.native = true
    await renderForm()
    const pic = photo('id.png', 'image/png', 900 * 1024)
    choose(document.querySelector('#id-photo'), pic)
    fireEvent.click(await screen.findByRole('button', { name: 'Submit for review' }))
    await waitFor(() => expect(m.submits).toHaveLength(1))
    expect(m.submits[0].file).toBe(pic)
  })

  test('the camera path is validated exactly like the gallery path (no weaker MIME / size checks)', async () => {
    m.native = true
    await renderForm()
    for (const [file, msg] of [
      [photo('x.gif', 'image/gif'), /isn’t a supported photo/],
      [photo('x.pdf', 'application/pdf'), /not a PDF/],
      [photo('huge.jpg', 'image/jpeg', 25 * 1024 * 1024), /too large/],
      [photo('empty.jpg', 'image/jpeg', 0), /empty/]
    ]) {
      for (const id of ['#id-camera', '#id-photo']) {
        choose(document.querySelector(id), file)
        expect((await screen.findByRole('alert')).textContent).toMatch(msg)
        expect(screen.getByRole('button', { name: 'Submit for review' }).disabled).toBe(true)
      }
    }
  })

  test('camera closed without a photo / permission denied → calm note, no error, gallery still works', async () => {
    m.native = true
    await renderForm()
    fireEvent(document.querySelector('#id-camera'), new Event('cancel'))
    expect((await screen.findByRole('status')).textContent).toMatch(/No photo was taken.*allow camera access.*gallery/)
    expect(screen.queryByRole('alert')).toBeNull()
    choose(document.querySelector('#id-photo'), photo())
    await waitFor(() => expect(screen.queryByText(/No photo was taken/)).toBeNull())
    expect(screen.getByRole('button', { name: 'Submit for review' }).disabled).toBe(false)
  })

  test('while uploading: both pickers are disabled, Cancel is offered, a second submit does nothing', async () => {
    m.native = true
    await renderForm()
    choose(document.querySelector('#id-camera'), photo())
    const submit = await screen.findByRole('button', { name: 'Submit for review' })
    fireEvent.click(submit)
    await screen.findByText('Cancel upload')
    expect(document.querySelector('#id-camera').disabled).toBe(true)
    expect(document.querySelector('#id-photo').disabled).toBe(true)
    fireEvent.submit(document.querySelector('form'))
    expect(m.submits).toHaveLength(1)
    await act(async () => m.release())
  })
})

describe('prepareIdPhoto — the one pipeline both camera and gallery photos go through', () => {
  const realCIB = globalThis.createImageBitmap
  afterEach(() => { globalThis.createImageBitmap = realCIB })

  test('a damaged JPG (the browser has a decoder, but the file won’t open) is refused — never uploaded as-is', async () => {
    globalThis.createImageBitmap = async () => { throw new Error('The source image could not be decoded.') }
    await expect(prepareIdPhoto(photo('corrupt.jpg', 'image/jpeg', 60000))).rejects.toMatchObject({ code: 'unreadable' })
  })

  test('no decoder at all (old browsers): a small JPG still uploads as-is (unchanged behaviour)', async () => {
    globalThis.createImageBitmap = undefined
    const r = await prepareIdPhoto(photo('ok.jpg', 'image/jpeg', 60000))
    expect(r.compressed).toBe(false)
    expect(r.contentType).toBe('image/jpeg')
  })

  test('HEIC that can’t be decoded keeps its existing "format" guidance', async () => {
    globalThis.createImageBitmap = async () => { throw new Error('unsupported') }
    await expect(prepareIdPhoto(photo('x.heic', 'image/heic', 900000))).rejects.toMatchObject({ code: 'format' })
  })
})
