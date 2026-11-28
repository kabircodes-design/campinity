import { useCallback, useEffect, useRef, useState } from 'react'
import { Minus, Plus, RotateCcw } from 'lucide-react'
import { CROP_PRESETS, MAX_ZOOM, initialView, panView, rescaleView, sourceRect, zoomFactor, zoomViewTo, coverScale } from './cropMath.js'

/**
 * WhatsApp-style fixed-frame cropper (pre-deployment feature 2) — the ONE
 * cropper for every photo slot (profile photo, selfie avatar, community/club
 * icon and cover, group photo, brand logo).
 *
 *  - The frame has a fixed size/position per purpose (preset.aspect); the
 *    image pans and zooms UNDER it. The frame can't be moved or resized.
 *  - The image always covers the frame (cropMath.js): no black/empty areas
 *    when dragging to any edge or zooming out.
 *  - Preview and export use the same drawImage source rectangle, so what you
 *    see is exactly what is uploaded (no stretching: aspect is preserved).
 *  - EXIF orientation is applied when decoding; very large photos are
 *    downscaled to MAX_SOURCE px first (memory on low-end phones).
 *  - Touch: one finger pans, two fingers pinch (around the pinch centre);
 *    mouse: drag + wheel; keyboard: arrows pan, +/- zoom; slider and buttons.
 *    touch-action: none on the frame, so the page never scrolls underneath.
 *  - No animations (nothing to reduce for prefers-reduced-motion).
 */
export const MAX_SOURCE = 4096

/** Decodes a File/Blob (or URL) with EXIF orientation applied; downsizes huge images. */
export async function decodeImage(source) {
  let blob = source
  if (typeof source === 'string') blob = await (await fetch(source)).blob()
  if (!(blob instanceof Blob)) throw new Error('unsupported')
  if (blob.type && !/^image\//.test(blob.type)) throw new Error('not-image')
  if (typeof createImageBitmap === 'function') {
    let bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' })
    const longest = Math.max(bmp.width, bmp.height)
    if (longest > MAX_SOURCE) {
      const k = MAX_SOURCE / longest
      const resized = await createImageBitmap(blob, { imageOrientation: 'from-image', resizeWidth: Math.round(bmp.width * k), resizeHeight: Math.round(bmp.height * k), resizeQuality: 'high' })
      bmp.close?.()
      bmp = resized
    }
    return { image: bmp, width: bmp.width, height: bmp.height }
  }
  // Fallback: <img> (browsers apply EXIF orientation to images by default).
  const url = URL.createObjectURL(blob)
  try {
    const img = new Image()
    img.decoding = 'async'
    img.src = url
    await img.decode()
    return { image: img, width: img.naturalWidth, height: img.naturalHeight, revoke: () => URL.revokeObjectURL(url) }
  } catch (e) {
    URL.revokeObjectURL(url)
    throw e
  }
}

/** Renders the framed part of `image` into a canvas of outW x outH (preview and export share this). */
export function drawCrop(ctx, image, view, imgW, imgH, frameW, frameH, outW, outH) {
  const { sx, sy, sw, sh } = sourceRect(view, imgW, imgH, frameW, frameH)
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.clearRect(0, 0, outW, outH)
  ctx.drawImage(image, sx, sy, sw, sh, 0, 0, outW, outH)
}

/** Exports the crop as a JPEG blob at the preset's output size. */
export function exportCrop(image, view, imgW, imgH, frameW, frameH, preset, { quality = 0.9 } = {}) {
  const canvas = document.createElement('canvas')
  canvas.width = preset.outputWidth
  canvas.height = preset.outputHeight
  const ctx = canvas.getContext('2d')
  if (!ctx) return Promise.reject(new Error('canvas'))
  // Opaque JPEG: paint white first so a transparent PNG never turns black.
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  const { sx, sy, sw, sh } = sourceRect(view, imgW, imgH, frameW, frameH)
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(image, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height)
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob'))), 'image/jpeg', quality))
}

export default function FixedFrameCropper({ source, preset: presetName = 'avatar', onCancel, onConfirm, confirmLabel = 'Save', title = 'Adjust your photo', busy = false }) {
  const preset = CROP_PRESETS[presetName] || CROP_PRESETS.avatar
  const frameRef = useRef(null)
  const canvasRef = useRef(null)
  const previewRef = useRef(null)
  const [img, setImg] = useState(null) // { image, width, height }
  const [error, setError] = useState('')
  const [frame, setFrame] = useState({ w: 0, h: 0 })
  const [view, setView] = useState(null)
  const [exporting, setExporting] = useState(false)
  const pointers = useRef(new Map())
  const gesture = useRef(null)

  // Decode
  useEffect(() => {
    let cancelled = false
    let decoded = null
    setImg(null)
    setView(null)
    setError('')
    decodeImage(source)
      .then((d) => {
        decoded = d
        if (cancelled) return d.revoke?.()
        if (!d.width || !d.height) throw new Error('empty')
        setImg(d)
      })
      .catch(() => { if (!cancelled) setError("This image couldn't be opened. Try a different photo (JPG, PNG or WEBP).") })
    return () => {
      cancelled = true
      decoded?.revoke?.()
      decoded?.image?.close?.()
    }
  }, [source])

  // Measure the fixed frame (and keep the same framing on resize/rotation)
  useEffect(() => {
    const el = frameRef.current
    if (!el) return undefined
    const measure = () => {
      const w = el.clientWidth
      const h = Math.round(w / preset.aspect)
      setFrame((old) => (old.w === w && old.h === h ? old : { w, h }))
    }
    measure()
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null
    ro?.observe(el)
    window.addEventListener('resize', measure)
    return () => {
      ro?.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [preset.aspect])

  // New image -> cover + centre. Same image, frame resized (rotation) -> keep the framing.
  const lastFrame = useRef(null)
  useEffect(() => {
    if (!img || !frame.w) return
    const lf = lastFrame.current
    lastFrame.current = { w: frame.w, h: frame.h, img }
    setView((v) => {
      if (!v || !lf || lf.img !== img) return initialView(img.width, img.height, frame.w, frame.h)
      return lf.w !== frame.w ? rescaleView(v, lf.w, lf.h, frame.w, frame.h, img.width, img.height) : v
    })
  }, [img, frame])

  // Paint preview + output thumbnail (same drawCrop as export)
  useEffect(() => {
    if (!img || !view || !frame.w) return undefined
    const id = requestAnimationFrame(() => {
      const dpr = Math.min(window.devicePixelRatio || 1, 3)
      const c = canvasRef.current
      if (c) {
        c.width = Math.round(frame.w * dpr)
        c.height = Math.round(frame.h * dpr)
        const ctx = c.getContext('2d')
        if (ctx) drawCrop(ctx, img.image, view, img.width, img.height, frame.w, frame.h, c.width, c.height)
      }
      const p = previewRef.current
      if (p) {
        const ctx = p.getContext('2d')
        if (ctx) drawCrop(ctx, img.image, view, img.width, img.height, frame.w, frame.h, p.width, p.height)
      }
    })
    return () => cancelAnimationFrame(id)
  }, [img, view, frame])

  const ready = Boolean(img && view && frame.w)
  const dims = () => [img.width, img.height, frame.w, frame.h]
  const local = (e) => {
    const r = frameRef.current.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }

  const onPointerDown = (e) => {
    if (!ready) return
    e.preventDefault()
    frameRef.current.setPointerCapture?.(e.pointerId)
    pointers.current.set(e.pointerId, local(e))
    gesture.current = null
  }
  const onPointerMove = (e) => {
    if (!ready || !pointers.current.has(e.pointerId)) return
    const prev = pointers.current.get(e.pointerId)
    const cur = local(e)
    pointers.current.set(e.pointerId, cur)
    const pts = [...pointers.current.values()]
    if (pts.length >= 2) {
      const [a, b] = pts
      const dist = Math.hypot(a.x - b.x, a.y - b.y)
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
      const g = gesture.current
      if (g && g.dist > 0) {
        setView((v) => {
          const zoomed = zoomViewTo(v, v.s * (dist / g.dist), mid.x, mid.y, ...dims())
          return panView(zoomed, mid.x - g.mid.x, mid.y - g.mid.y, ...dims())
        })
      }
      gesture.current = { dist, mid }
    } else {
      setView((v) => panView(v, cur.x - prev.x, cur.y - prev.y, ...dims()))
    }
  }
  const onPointerUp = (e) => {
    pointers.current.delete(e.pointerId)
    gesture.current = null
  }
  const onWheel = (e) => {
    if (!ready) return
    const p = local(e)
    setView((v) => zoomViewTo(v, v.s * (e.deltaY < 0 ? 1.1 : 1 / 1.1), p.x, p.y, ...dims()))
  }
  // Non-passive wheel listener so the page doesn't scroll while zooming.
  useEffect(() => {
    const el = frameRef.current
    if (!el) return undefined
    const h = (e) => { e.preventDefault(); onWheel(e) }
    el.addEventListener('wheel', h, { passive: false })
    return () => el.removeEventListener('wheel', h)
  })
  const zoomBy = (k) => ready && setView((v) => zoomViewTo(v, v.s * k, frame.w / 2, frame.h / 2, ...dims()))
  const setZoom = (factor) => ready && setView((v) => zoomViewTo(v, coverScale(...dims()) * factor, frame.w / 2, frame.h / 2, ...dims()))
  const onKeyDown = (e) => {
    if (!ready) return
    const step = e.shiftKey ? 40 : 10
    const moves = { ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }
    if (moves[e.key]) {
      e.preventDefault()
      setView((v) => panView(v, moves[e.key][0], moves[e.key][1], ...dims()))
    } else if (e.key === '+' || e.key === '=') zoomBy(1.1)
    else if (e.key === '-') zoomBy(1 / 1.1)
  }
  const reset = () => ready && setView(initialView(...dims()))

  const confirm = async () => {
    if (!ready || exporting || busy) return
    setExporting(true)
    try {
      const blob = await exportCrop(img.image, view, ...dims(), preset)
      await onConfirm?.(blob, { width: preset.outputWidth, height: preset.outputHeight })
    } catch {
      setError("Couldn't prepare the photo. Please try again.")
    } finally {
      setExporting(false)
    }
  }

  const factor = ready ? zoomFactor(view, ...dims()) : 1
  const previewW = preset.aspect >= 1 ? 96 : Math.round(96 * preset.aspect)
  const previewH = Math.round(previewW / preset.aspect)
  return (
    <div className="w-full max-w-sm mx-auto" data-testid="fixed-frame-cropper" data-preset={presetName}>
      {title && <p className="text-center text-sm font-semibold text-gray-900 dark:text-gray-50 mb-3">{title}</p>}
      <div
        ref={frameRef}
        role="application"
        tabIndex={0}
        aria-label={`${preset.label} crop area. Drag to move, pinch or use plus and minus to zoom.`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onKeyDown={onKeyDown}
        className="relative w-full overflow-hidden rounded-2xl bg-gray-100 dark:bg-white/5 select-none outline-none focus-visible:ring-2 focus-visible:ring-blue-500 cursor-grab active:cursor-grabbing"
        style={{ aspectRatio: String(preset.aspect), touchAction: 'none' }}
        data-view={view ? JSON.stringify({ x: Math.round(view.x * 100) / 100, y: Math.round(view.y * 100) / 100, s: Math.round(view.s * 10000) / 10000 }) : ''}
      >
        <canvas ref={canvasRef} className="absolute inset-0 w-full h-full" aria-hidden="true" />
        {/* Fixed guide over the image: circle for round avatars, frame edge for covers. */}
        {preset.round ? (
          <div className="absolute inset-0 pointer-events-none" style={{ boxShadow: '0 0 0 9999px rgba(0,0,0,0.42)', borderRadius: '50%' }} aria-hidden="true" />
        ) : (
          <div className="absolute inset-0 pointer-events-none rounded-2xl ring-2 ring-inset ring-white/80" aria-hidden="true" />
        )}
        {!ready && !error && <div className="absolute inset-0 grid place-items-center"><span className="w-6 h-6 rounded-full border-2 border-gray-300 border-t-blue-600 animate-spin motion-reduce:animate-none" aria-label="Loading image" /></div>}
      </div>

      {error ? (
        <p role="alert" className="mt-3 text-sm text-red-600 text-center">{error}</p>
      ) : (
        <>
          <div className="mt-4 flex items-center gap-2">
            <button type="button" onClick={() => zoomBy(1 / 1.2)} disabled={!ready} aria-label="Zoom out" className="w-11 h-11 rounded-full grid place-items-center border border-gray-200 dark:border-white/10 text-gray-700 dark:text-gray-200 disabled:opacity-40"><Minus className="w-4 h-4" /></button>
            <input type="range" min="1" max={MAX_ZOOM} step="0.01" value={factor} disabled={!ready} onChange={(e) => setZoom(Number(e.target.value))} aria-label="Zoom" className="flex-1 accent-blue-600" />
            <button type="button" onClick={() => zoomBy(1.2)} disabled={!ready} aria-label="Zoom in" className="w-11 h-11 rounded-full grid place-items-center border border-gray-200 dark:border-white/10 text-gray-700 dark:text-gray-200 disabled:opacity-40"><Plus className="w-4 h-4" /></button>
          </div>
          <div className="mt-3 flex items-center gap-3">
            <canvas ref={previewRef} width={previewW * 2} height={previewH * 2} style={{ width: previewW, height: previewH }} className={`${preset.round ? 'rounded-full' : 'rounded-lg'} bg-gray-100 dark:bg-white/5 border border-gray-200 dark:border-white/10 flex-shrink-0`} aria-label="Preview of the result" role="img" />
            <p className="text-xs text-gray-500 dark:text-gray-400">Preview — this is exactly what will be {confirmLabel === 'Save' ? 'saved' : 'used'}.</p>
          </div>
        </>
      )}

      <div className="mt-4 flex items-center gap-2">
        <button type="button" onClick={reset} disabled={!ready} className="inline-flex items-center gap-1.5 rounded-full border border-gray-200 dark:border-white/10 text-gray-700 dark:text-gray-200 text-sm font-semibold px-4 py-2.5 disabled:opacity-40">
          <RotateCcw className="w-3.5 h-3.5" /> Reset
        </button>
        <div className="flex-1" />
        <button type="button" onClick={onCancel} className="rounded-full border border-gray-200 dark:border-white/10 text-gray-700 dark:text-gray-200 text-sm font-semibold px-4 py-2.5">
          Cancel
        </button>
        <button type="button" onClick={confirm} disabled={!ready || exporting || busy || Boolean(error)} className="rounded-full bg-blue-600 text-white text-sm font-semibold px-5 py-2.5 hover:bg-blue-700 disabled:opacity-60">
          {exporting || busy ? 'Saving…' : confirmLabel}
        </button>
      </div>
    </div>
  )
}

