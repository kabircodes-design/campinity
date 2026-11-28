import { useCallback, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import FixedFrameCropper from './FixedFrameCropper.jsx'
import { useBackToClose } from '../navigation/overlayBackStack.js'

/** Raw files above this are refused before decoding (phones choke on decoding huge files). */
export const MAX_CROP_INPUT_BYTES = 30 * 1024 * 1024

/**
 * Promise-style access to the shared fixed-frame cropper for any upload flow:
 *
 *   const [cropperUI, cropImage] = useImageCropper()
 *   const file = await cropImage(rawFile, 'cover')   // File (JPEG) or null if cancelled
 *   ...render {cropperUI} somewhere in the component
 *
 * The cropped File then goes through the flow's EXISTING upload path
 * unchanged (manual photo review, Storage rules, size limits all still apply).
 */
export function useImageCropper() {
  const [req, setReq] = useState(null)

  const finish = useCallback((value) => {
    setReq((cur) => {
      cur?.resolve(value)
      return null
    })
  }, [])

  const cropImage = useCallback((file, preset = 'avatar', opts = {}) => new Promise((resolve) => {
    if (!file) return resolve(null)
    const tooBig = file.size > MAX_CROP_INPUT_BYTES
    const notImage = file.type && !/^image\//.test(file.type)
    setReq({ file, preset, resolve, title: opts.title, confirmLabel: opts.confirmLabel, error: notImage ? "That file isn't an image. Choose a JPG, PNG or WEBP photo." : tooBig ? 'That image is too large. Choose one under 30 MB.' : '' })
  }), [])

  // Unmounting with an open cropper resolves as cancelled (never leaves a caller hanging).
  useEffect(() => () => setReq((cur) => { cur?.resolve(null); return null }), [])

  // Portal: renders above everything regardless of where {cropperUI} sits in the tree.
  const ui = req && typeof document !== 'undefined' ? createPortal(
    <CropperModal
      req={req}
      onCancel={() => finish(null)}
      onConfirm={(blob) => {
        const base = (req.file.name || 'photo').replace(/\.[a-z0-9]+$/i, '')
        finish(new File([blob], `${base}.jpg`, { type: 'image/jpeg' }))
      }}
    />,
    document.body
  ) : null
  return [ui, cropImage]
}

function CropperModal({ req, onCancel, onConfirm }) {
  useBackToClose(true, onCancel)
  return (
    <div role="dialog" aria-modal="true" aria-label={req.title || 'Adjust your photo'} className="fixed inset-0 z-[10000] bg-white dark:bg-[#0b0d12] overflow-y-auto" style={{ paddingTop: 'calc(var(--app-safe-top, env(safe-area-inset-top, 0px)) + 16px)', paddingBottom: 'calc(var(--app-safe-bottom, env(safe-area-inset-bottom, 0px)) + 16px)' }} data-testid="image-cropper-modal">
      <div className="px-4">
        {req.error ? (
          <div className="max-w-sm mx-auto text-center pt-10">
            <p role="alert" className="text-sm font-semibold text-gray-900 dark:text-gray-50">{req.error}</p>
            <button type="button" onClick={onCancel} className="mt-5 rounded-full bg-blue-600 text-white text-sm font-semibold px-5 py-2.5">Choose another photo</button>
          </div>
        ) : (
          <FixedFrameCropper source={req.file} preset={req.preset} title={req.title || (req.preset === 'cover' ? 'Position your cover' : 'Adjust your photo')} confirmLabel={req.confirmLabel || 'Use photo'} onCancel={onCancel} onConfirm={onConfirm} />
        )}
      </div>
    </div>
  )
}
