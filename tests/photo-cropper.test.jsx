// Pre-deployment feature 2 · WhatsApp-style fixed-frame cropper.
// Geometry (src/media/cropMath.js), the shared component
// (src/media/FixedFrameCropper.jsx), the promise hook (useImageCropper) and
// that every photo-slot flow uses it with the right frame.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import path from 'node:path'

const SRC = vi.hoisted(() => process.env.SRC_DIR)
const math = await import(`${SRC}/media/cropMath.js`)
const { CROP_PRESETS, MAX_ZOOM, coverScale, clampView, initialView, panView, zoomViewTo, sourceRect, rescaleView } = math

const EPS = 1e-6
/** The crop shows only image pixels: frame fully covered, source rect inside the image, aspect preserved. */
function assertCovered(view, iw, ih, fw, fh) {
  expect(view.x).toBeLessThanOrEqual(0 + EPS)
  expect(view.y).toBeLessThanOrEqual(0 + EPS)
  expect(view.x + iw * view.s).toBeGreaterThanOrEqual(fw - EPS)
  expect(view.y + ih * view.s).toBeGreaterThanOrEqual(fh - EPS)
  const r = sourceRect(view, iw, ih, fw, fh)
  expect(r.sx).toBeGreaterThanOrEqual(-EPS)
  expect(r.sy).toBeGreaterThanOrEqual(-EPS)
  expect(r.sx + r.sw).toBeLessThanOrEqual(iw + EPS)
  expect(r.sy + r.sh).toBeLessThanOrEqual(ih + EPS)
  expect(r.sw / r.sh).toBeCloseTo(fw / fh, 6) // no stretching
}

const FRAMES = { avatar: [320, 320], cover: [360, 90] }
const IMAGES = { small: [100, 80], wide: [4000, 500], tall: [500, 4000], square: [1200, 1200], photo: [3024, 4032], landscape: [4032, 3024] }

describe('geometry: the image always covers the fixed frame', () => {
  for (const [presetName, [fw, fh]] of Object.entries(FRAMES)) {
    for (const [imgName, [iw, ih]] of Object.entries(IMAGES)) {
      test(`${presetName} frame · ${imgName} image: initial view is cover-scaled, centred, no empty area`, () => {
        const v = initialView(iw, ih, fw, fh)
        expect(v.s).toBeCloseTo(coverScale(iw, ih, fw, fh), 10)
        assertCovered(v, iw, ih, fw, fh)
        // centred on the overflowing axis
        expect(v.x + (iw * v.s) / 2).toBeCloseTo(fw / 2, 6)
        expect(v.y + (ih * v.s) / 2).toBeCloseTo(fh / 2, 6)
      })
      test(`${presetName} frame · ${imgName} image: dragging to all four boundaries stops at the image edge`, () => {
        const v0 = zoomViewTo(initialView(iw, ih, fw, fh), coverScale(iw, ih, fw, fh) * 2, fw / 2, fh / 2, iw, ih, fw, fh)
        const left = panView(v0, 1e6, 0, iw, ih, fw, fh)
        const right = panView(v0, -1e6, 0, iw, ih, fw, fh)
        const top = panView(v0, 0, 1e6, iw, ih, fw, fh)
        const bottom = panView(v0, 0, -1e6, iw, ih, fw, fh)
        expect(left.x).toBeCloseTo(0, 6)
        expect(right.x + iw * right.s).toBeCloseTo(fw, 6)
        expect(top.y).toBeCloseTo(0, 6)
        expect(bottom.y + ih * bottom.s).toBeCloseTo(fh, 6)
        for (const v of [left, right, top, bottom]) assertCovered(v, iw, ih, fw, fh)
      })
    }
  }

  test('image smaller than the viewport is scaled UP to cover it (never letterboxed)', () => {
    const v = initialView(100, 80, 320, 320)
    expect(v.s).toBe(4) // 320/80
    assertCovered(v, 100, 80, 320, 320)
  })

  test('zooming out never goes below cover; zooming in is capped; focal point stays put', () => {
    const [iw, ih, fw, fh] = [3024, 4032, 320, 320]
    const min = coverScale(iw, ih, fw, fh)
    let v = initialView(iw, ih, fw, fh)
    v = zoomViewTo(v, min / 10, 0, 0, iw, ih, fw, fh)
    expect(v.s).toBeCloseTo(min, 10)
    assertCovered(v, iw, ih, fw, fh)
    v = zoomViewTo(v, min * 100, 160, 160, iw, ih, fw, fh)
    expect(v.s).toBeCloseTo(min * MAX_ZOOM, 10)
    // focal point: the image point under (100, 120) is the same before and after a moderate zoom
    const a = zoomViewTo(initialView(iw, ih, fw, fh), min * 1.5, 100, 120, iw, ih, fw, fh)
    const b = zoomViewTo(a, min * 2, 100, 120, iw, ih, fw, fh)
    expect((100 - a.x) / a.s).toBeCloseTo((100 - b.x) / b.s, 6)
    expect((120 - a.y) / a.s).toBeCloseTo((120 - b.y) / b.s, 6)
  })

  test('fuzz: 2000 random pans and zooms on random images and both frames never expose empty pixels', () => {
    let seed = 42
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31)
    for (let t = 0; t < 40; t++) {
      const iw = Math.round(50 + rnd() * 5000)
      const ih = Math.round(50 + rnd() * 5000)
      const [fw, fh] = rnd() < 0.5 ? FRAMES.avatar : FRAMES.cover
      let v = initialView(iw, ih, fw, fh)
      for (let i = 0; i < 50; i++) {
        v = rnd() < 0.5
          ? panView(v, (rnd() - 0.5) * 2000, (rnd() - 0.5) * 2000, iw, ih, fw, fh)
          : zoomViewTo(v, v.s * (0.2 + rnd() * 3), rnd() * fw, rnd() * fh, iw, ih, fw, fh)
        assertCovered(v, iw, ih, fw, fh)
      }
    }
  })

  test('rotation/resize keeps the same framing and stays covered', () => {
    const v = zoomViewTo(initialView(4032, 3024, 320, 320), coverScale(4032, 3024, 320, 320) * 2, 80, 80, 4032, 3024, 320, 320)
    const r1 = sourceRect(v, 4032, 3024, 320, 320)
    const v2 = rescaleView(v, 320, 320, 480, 480, 4032, 3024)
    const r2 = sourceRect(v2, 4032, 3024, 480, 480)
    expect(r2.sx).toBeCloseTo(r1.sx, 4)
    expect(r2.sw).toBeCloseTo(r1.sw, 4)
    assertCovered(v2, 4032, 3024, 480, 480)
  })

  test('presets: avatar is square 512x512, cover is 4:1 1600x400 (output aspect = frame aspect)', () => {
    expect(CROP_PRESETS.avatar).toMatchObject({ aspect: 1, outputWidth: 512, outputHeight: 512, round: true })
    expect(CROP_PRESETS.cover).toMatchObject({ aspect: 4, outputWidth: 1600, outputHeight: 400, round: false })
    for (const p of Object.values(CROP_PRESETS)) expect(p.outputWidth / p.outputHeight).toBe(p.aspect)
  })

  test('a garbage view (huge, tiny or NaN) is always clamped back into a covering one', () => {
    assertCovered(clampView({ x: 9999, y: -9999, s: 0.0001 }, 800, 600, 320, 320), 800, 600, 320, 320)
    assertCovered(clampView({ x: NaN, y: Infinity, s: NaN }, 800, 600, 320, 320), 800, 600, 320, 320)
  })
})

// ---------------------------------------------------------------- component
// jsdom has no PointerEvent: without this, synthetic pointer events carry no coordinates.
if (typeof window.PointerEvent !== 'function') {
  window.PointerEvent = class PointerEvent extends MouseEvent {
    constructor(type, init = {}) { super(type, init); this.pointerId = init.pointerId ?? 1; this.pointerType = init.pointerType || 'touch' }
  }
}
const draws = []
let bitmapSize = [1600, 900]
let bitmapCalls = []
beforeEach(() => {
  draws.length = 0
  bitmapCalls = []
  bitmapSize = [1600, 900]
  globalThis.createImageBitmap = vi.fn(async (blob, opts) => {
    bitmapCalls.push(opts)
    const [w, h] = opts && opts.resizeWidth ? [opts.resizeWidth, opts.resizeHeight] : bitmapSize
    return { width: w, height: h, close: () => {} }
  })
  const ctx = () => ({ drawImage: (...a) => draws.push(a), clearRect() {}, fillRect() {}, set fillStyle(v) {}, set imageSmoothingEnabled(v) {}, set imageSmoothingQuality(v) {} })
  HTMLCanvasElement.prototype.getContext = function () { return ctx() }
  HTMLCanvasElement.prototype.toBlob = function (cb, type) { cb(new Blob(['jpeg'], { type })) }
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get() { return this.getAttribute?.('data-testid') === 'fixed-frame-cropper' ? 360 : this.getAttribute?.('role') === 'application' ? 360 : 0 } })
  HTMLElement.prototype.setPointerCapture = () => {}
  globalThis.requestAnimationFrame = (cb) => setTimeout(cb, 0)
})
afterEach(cleanup)

const { default: FixedFrameCropper, decodeImage, exportCrop } = await import(`${SRC}/media/FixedFrameCropper.jsx`)
const { useImageCropper } = await import(`${SRC}/media/useImageCropper.jsx`)
const file = (type = 'image/jpeg', size = 10) => new File([new Uint8Array(size)], 'p.jpg', { type })
const viewOf = () => JSON.parse(screen.getByRole('application').getAttribute('data-view') || 'null')
const ptr = (type, id, x, y) => fireEvent[type](screen.getByRole('application'), { pointerId: id, clientX: x, clientY: y })

describe('FixedFrameCropper', () => {
  test('cover preset: fixed 4:1 frame, drag to every edge never uncovers it, Reset restores', async () => {
    render(<FixedFrameCropper source={file()} preset="cover" onCancel={() => {}} onConfirm={() => {}} />)
    await waitFor(() => expect(viewOf()).not.toBeNull())
    expect(screen.getByRole('application').getAttribute('style')).toMatch(/aspect-ratio: 4/)
    const init = viewOf()
    const [iw, ih, fw, fh] = [1600, 900, 360, 90]
    for (const [dx, dy] of [[5000, 0], [-5000, 0], [0, 5000], [0, -5000]]) {
      ptr('pointerDown', 1, 100, 40)
      ptr('pointerMove', 1, 100 + dx, 40 + dy)
      ptr('pointerUp', 1, 100 + dx, 40 + dy)
      await waitFor(() => assertCovered(viewOf(), iw, ih, fw, fh))
    }
    act(() => screen.getByRole('button', { name: /Reset/ }).click())
    await waitFor(() => expect(viewOf()).toEqual(init))
  })

  test('pinch zooms in around the fingers; zoom-out button stops at cover', async () => {
    render(<FixedFrameCropper source={file()} preset="avatar" onCancel={() => {}} onConfirm={() => {}} />)
    await waitFor(() => expect(viewOf()).not.toBeNull())
    const s0 = viewOf().s
    ptr('pointerDown', 1, 150, 180)
    ptr('pointerDown', 2, 210, 180)
    ptr('pointerMove', 2, 212, 180) // establish
    ptr('pointerMove', 2, 300, 180) // fingers apart -> zoom in
    ptr('pointerUp', 1, 0, 0)
    ptr('pointerUp', 2, 0, 0)
    await waitFor(() => expect(viewOf().s).toBeGreaterThan(s0 * 1.2))
    for (let i = 0; i < 20; i++) act(() => screen.getByRole('button', { name: 'Zoom out' }).click())
    await waitFor(() => expect(viewOf().s).toBeCloseTo(s0, 3))
    assertCovered(viewOf(), 1600, 900, 360, 360)
  })

  test('Confirm exports exactly the framed source rect at the preset size; Cancel calls onCancel', async () => {
    const onConfirm = vi.fn()
    const onCancel = vi.fn()
    render(<FixedFrameCropper source={file()} preset="cover" onCancel={onCancel} onConfirm={onConfirm} />)
    await waitFor(() => expect(viewOf()).not.toBeNull())
    draws.length = 0
    await act(async () => screen.getByRole('button', { name: 'Save' }).click())
    await waitFor(() => expect(onConfirm).toHaveBeenCalled())
    const [blob, meta] = onConfirm.mock.calls[0]
    expect(blob.type).toBe('image/jpeg')
    expect(meta).toEqual({ width: 1600, height: 400 })
    const exportDraw = draws.find((a) => a[7] === 1600 && a[8] === 400)
    expect(exportDraw).toBeTruthy()
    const [, sx, sy, sw, sh, dx, dy] = exportDraw
    expect([dx, dy]).toEqual([0, 0])
    expect(sx).toBeGreaterThanOrEqual(0)
    expect(sy).toBeGreaterThanOrEqual(0)
    expect(sx + sw).toBeLessThanOrEqual(1600 + EPS)
    expect(sy + sh).toBeLessThanOrEqual(900 + EPS)
    expect(sw / sh).toBeCloseTo(4, 6)
    act(() => screen.getByRole('button', { name: 'Cancel' }).click())
    expect(onCancel).toHaveBeenCalled()
  })

  test('an undecodable file shows a clear error and Save stays disabled', async () => {
    globalThis.createImageBitmap = vi.fn(async () => { throw new Error('bad') })
    render(<FixedFrameCropper source={file()} preset="avatar" onCancel={() => {}} onConfirm={() => {}} />)
    expect((await screen.findByRole('alert')).textContent).toMatch(/couldn't be opened/)
    expect(screen.getByRole('button', { name: 'Save' }).disabled).toBe(true)
  })
})

describe('decoding: orientation and huge images', () => {
  test('EXIF orientation is applied ("from-image") and huge photos are downscaled to 4096 px', async () => {
    bitmapSize = [8000, 6000]
    const d = await decodeImage(file())
    expect(bitmapCalls[0]).toMatchObject({ imageOrientation: 'from-image' })
    expect(bitmapCalls[1]).toMatchObject({ imageOrientation: 'from-image', resizeWidth: 4096, resizeHeight: 3072, resizeQuality: 'high' })
    expect([d.width, d.height]).toEqual([4096, 3072])
  })
  test('portrait camera photo (rotated by EXIF) keeps its orientation through to the crop', async () => {
    bitmapSize = [3024, 4032] // what createImageBitmap returns after applying EXIF rotation
    const d = await decodeImage(file())
    const v = initialView(d.width, d.height, 320, 320)
    expect(sourceRect(v, d.width, d.height, 320, 320).sw).toBeCloseTo(3024, 6)
  })
  test('non-image blobs are refused', async () => {
    await expect(decodeImage(new Blob(['%PDF'], { type: 'application/pdf' }))).rejects.toThrow()
  })
  test('export paints an opaque white background first (transparent PNG never turns black)', async () => {
    const fills = []
    HTMLCanvasElement.prototype.getContext = function () { return { set fillStyle(v) { fills.push(v) }, fillRect: (...a) => fills.push(a), drawImage() {}, set imageSmoothingEnabled(v) {}, set imageSmoothingQuality(v) {} } }
    await exportCrop({ width: 10, height: 10 }, initialView(10, 10, 100, 100), 10, 10, 100, 100, CROP_PRESETS.avatar)
    expect(fills).toEqual(['#ffffff', [0, 0, 512, 512]])
  })
})

describe('useImageCropper (all upload flows)', () => {
  function Harness({ onResult, preset = 'avatar' }) {
    const [ui, cropImage] = useImageCropper()
    return (
      <div>
        {ui}
        <button type="button" onClick={async () => onResult(await cropImage(file(), preset))}>pick</button>
        <button type="button" onClick={async () => onResult(await cropImage(file('application/pdf'), preset))}>pick-pdf</button>
      </div>
    )
  }
  test('cancel resolves null (nothing uploaded); retry works; confirm resolves a JPEG File', async () => {
    const results = []
    render(<Harness onResult={(r) => results.push(r)} />)
    act(() => screen.getByText('pick').click())
    await screen.findByTestId('image-cropper-modal')
    act(() => screen.getByRole('button', { name: 'Cancel' }).click())
    await waitFor(() => expect(results).toEqual([null]))
    expect(screen.queryByTestId('image-cropper-modal')).toBeNull()
    act(() => screen.getByText('pick').click()) // retry
    await waitFor(() => expect(viewOf()).not.toBeNull())
    await act(async () => screen.getByRole('button', { name: 'Use photo' }).click())
    await waitFor(() => expect(results).toHaveLength(2))
    expect(results[1]).toBeInstanceOf(File)
    expect(results[1]).toMatchObject({ type: 'image/jpeg', name: 'p.jpg' })
  })
  test('a non-image file shows an explanation instead of the cropper', async () => {
    const results = []
    render(<Harness onResult={(r) => results.push(r)} />)
    act(() => screen.getByText('pick-pdf').click())
    expect((await screen.findByRole('alert')).textContent).toMatch(/isn't an image/)
    act(() => screen.getByRole('button', { name: 'Choose another photo' }).click())
    await waitFor(() => expect(results).toEqual([null]))
  })
})

describe('every photo-slot flow uses the shared cropper with the right frame', () => {
  const read = (p) => readFileSync(path.join(SRC, p), 'utf8')
  test.each([
    ['avatar/ProfilePhotoEditor.jsx', /FixedFrameCropper[^>]*preset="avatar"/],
    ['components/CommunityCoverEditor.jsx', /preset=\{kind === 'cover' \? 'cover' : 'avatar'\}/],
    ['pages/CommunitySettingsPage.jsx', /cropImage\(rawFile, kind === 'cover' \? 'cover' : 'avatar'/],
    ['avatar/CampusAvatarFlow.jsx', /cropImage\(new File\(\[blob\], 'selfie\.jpg'[\s\S]*cropImage\(raw, 'avatar'/],
    ['auth/pages/CreateProfilePage.jsx', /cropImage\(raw, 'avatar'\)/],
    // Group photo and Community/Club picture: the shared EntityPhotoSheet (square avatar frame)
    ['messaging/GroupInfoPage.jsx', /<EntityPhotoSheet[\s\S]*target="groupAvatar"/],
    ['components/EntityPhotoSheet.jsx', /cropImage\(raw, 'avatar'/],
    ['marketplace/BrandApplyPage.jsx', /kind === 'logo' \? await cropImage\(picked, 'avatar'/]
  ])('%s', (file, re) => {
    expect(read(file)).toMatch(re)
  })
  test('the old free-floating cropper is gone', () => {
    expect(() => read('avatar/ImageCropper.jsx')).toThrow()
  })
})
