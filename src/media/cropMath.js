/**
 * Fixed-frame crop geometry (pre-deployment feature 2).
 *
 * The crop FRAME never moves or resizes. The image is scaled (s) and
 * translated (x, y = image top-left in frame coordinates) UNDER it.
 * Invariants enforced by every function here:
 *  - minimum scale = "cover": the image always covers the whole frame
 *    (s >= max(frameW / imgW, frameH / imgH)), so zooming out can never
 *    reveal empty pixels;
 *  - pan is clamped so no edge of the image can enter the frame:
 *      frameW - imgW*s <= x <= 0   and   frameH - imgH*s <= y <= 0;
 *  - zoom keeps the focal point (pinch centre / frame centre) still, then
 *    re-clamps;
 *  - export reads exactly the source rectangle the frame shows, so the
 *    preview and the uploaded image are the same pixels (no stretching:
 *    the source rect always has the frame's aspect ratio).
 */
export const CROP_PRESETS = Object.freeze({
  // Round avatars everywhere (profile photo, selfie avatar, community/club icon,
  // group photo, brand logo): square frame, circular guide, 512 x 512 output.
  avatar: Object.freeze({ aspect: 1, outputWidth: 512, outputHeight: 512, round: true, label: 'Photo' }),
  // Community / club cover: the header is full-width x 96px on phones (~4:1).
  cover: Object.freeze({ aspect: 4, outputWidth: 1600, outputHeight: 400, round: false, label: 'Cover' })
})

/** Zoom range relative to the cover scale. */
export const MAX_ZOOM = 4

export function coverScale(imgW, imgH, frameW, frameH) {
  if (!(imgW > 0 && imgH > 0 && frameW > 0 && frameH > 0)) return 1
  return Math.max(frameW / imgW, frameH / imgH)
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v))

/** Clamps a view {x, y, s} so the image always covers the frame. */
export function clampView(view, imgW, imgH, frameW, frameH) {
  const min = coverScale(imgW, imgH, frameW, frameH)
  const fin = (v, d) => (Number.isFinite(v) ? v : d)
  const s = clamp(fin(view.s, min), min, min * MAX_ZOOM)
  const x = clamp(fin(view.x, (frameW - imgW * s) / 2), frameW - imgW * s, 0)
  const y = clamp(fin(view.y, (frameH - imgH * s) / 2), frameH - imgH * s, 0)
  return { x, y, s }
}

/** Initial view: cover-scaled and centred (no empty pixels from the start). */
export function initialView(imgW, imgH, frameW, frameH) {
  const s = coverScale(imgW, imgH, frameW, frameH)
  return clampView({ s, x: (frameW - imgW * s) / 2, y: (frameH - imgH * s) / 2 }, imgW, imgH, frameW, frameH)
}

export function panView(view, dx, dy, imgW, imgH, frameW, frameH) {
  return clampView({ s: view.s, x: view.x + dx, y: view.y + dy }, imgW, imgH, frameW, frameH)
}

/** Zoom to scale `s` keeping frame point (fx, fy) fixed, then clamp. */
export function zoomViewTo(view, s, fx, fy, imgW, imgH, frameW, frameH) {
  const min = coverScale(imgW, imgH, frameW, frameH)
  const target = clamp(s, min, min * MAX_ZOOM)
  const k = target / view.s
  return clampView({ s: target, x: fx - (fx - view.x) * k, y: fy - (fy - view.y) * k }, imgW, imgH, frameW, frameH)
}

/** Zoom as a 1..MAX_ZOOM factor of the cover scale (for sliders). */
export function zoomFactor(view, imgW, imgH, frameW, frameH) {
  return view.s / coverScale(imgW, imgH, frameW, frameH)
}

/**
 * The source rectangle (image pixels) the frame currently shows.
 * Always inside the image and with the frame's aspect ratio.
 */
export function sourceRect(view, imgW, imgH, frameW, frameH) {
  const v = clampView(view, imgW, imgH, frameW, frameH)
  let sw = frameW / v.s
  let sh = frameH / v.s
  let sx = -v.x / v.s
  let sy = -v.y / v.s
  // Floating-point guard: never read outside the image.
  sw = Math.min(sw, imgW)
  sh = Math.min(sh, imgH)
  sx = clamp(sx, 0, imgW - sw)
  sy = clamp(sy, 0, imgH - sh)
  return { sx, sy, sw, sh }
}

/**
 * Re-maps a view when the frame's on-screen size changes (rotation /
 * resize) so the same part of the image stays framed.
 */
export function rescaleView(view, oldW, oldH, newW, newH, imgW, imgH) {
  if (!(oldW > 0 && newW > 0)) return initialView(imgW, imgH, newW, newH)
  const k = newW / oldW
  return clampView({ s: view.s * k, x: view.x * k, y: view.y * k }, imgW, imgH, newW, newH)
}
