/**
 * College/student ID PHOTO handling — validation and on-device compression,
 * shared by onboarding and the in-app Verify page.
 *
 * Why compress: the Admin review screen previews the document inline
 * (adminGetVerificationDocumentUrl) and refuses files over 6 MB, and it shows
 * images only. Phone camera photos are often 4–10 MB, so they are resized
 * (longest side 2000 px) and re-encoded as JPEG before upload. The stored
 * file must also pass storage.rules (image, under 6 MB).
 *
 * Photos only: a PDF cannot be previewed in the review screen.
 */

export const ACCEPTED_ID_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif']
export const ACCEPT_ATTRIBUTE = 'image/jpeg,image/png,image/webp,image/heic,image/heif'
/**
 * The camera input's accept value. It must be exactly "image/*": Capacitor's
 * Android WebView client only opens the camera for capture + "image/*". The
 * photo is still checked against ACCEPTED_ID_TYPES by validateIdFile().
 */
export const CAMERA_ACCEPT_ATTRIBUTE = 'image/*'
/** Largest photo we accept from the device before compression. */
export const MAX_INPUT_BYTES = 20 * 1024 * 1024
/** Largest file we upload (storage.rules + Admin preview allow < 6 MB). */
export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024
export const MAX_EDGE_PX = 2000
const UPLOADABLE_AS_IS = ['image/jpeg', 'image/png', 'image/webp']

export class IdPhotoError extends Error {
  constructor(code, message) {
    super(message)
    this.code = code
  }
}

/** Synchronous checks on the picked file. Returns an error message or ''. */
export function validateIdFile(file) {
  if (!file) return 'Choose a photo of your college ID card.'
  const type = (file.type || '').toLowerCase()
  if (type === 'application/pdf') return 'Please upload a photo of your ID card, not a PDF.'
  if (!ACCEPTED_ID_TYPES.includes(type)) return 'That file isn’t a supported photo. Use a JPG, PNG or WebP image of your ID card.'
  if (file.size === 0) return 'That photo is empty. Please choose it again.'
  if (file.size > MAX_INPUT_BYTES) return 'That photo is too large (over 20 MB). Please choose a smaller one.'
  return ''
}

async function decode(file) {
  if (typeof createImageBitmap !== 'function') return null
  try {
    return await createImageBitmap(file, { imageOrientation: 'from-image' })
  } catch {
    return null
  }
}

function toJpeg(canvas, quality) {
  return new Promise((resolve) => canvas.toBlob((b) => resolve(b), 'image/jpeg', quality))
}

/**
 * Returns an upload-ready Blob (JPEG when the browser can decode the photo,
 * otherwise the original file if it's already an uploadable type and size).
 * Throws IdPhotoError with a user-facing message otherwise.
 */
export async function prepareIdPhoto(file) {
  const invalid = validateIdFile(file)
  if (invalid) throw new IdPhotoError('invalid', invalid)

  const bitmap = await decode(file)
  if (bitmap && typeof document !== 'undefined') {
    const scale = Math.min(1, MAX_EDGE_PX / Math.max(bitmap.width, bitmap.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    const ctx = canvas.getContext('2d')
    if (ctx) {
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
      bitmap.close?.()
      for (const q of [0.85, 0.72, 0.6]) {
        const blob = await toJpeg(canvas, q)
        if (blob && blob.size <= MAX_UPLOAD_BYTES) return { blob, contentType: 'image/jpeg', compressed: true }
      }
    }
  }

  // Couldn't decode/re-encode here (e.g. HEIC on a browser without HEIC support).
  const type = (file.type || '').toLowerCase()
  // This browser CAN decode images, yet this JPG/PNG/WebP wouldn't open: the
  // file is damaged or isn't really a photo. Never send it for review (found
  // on a real phone: a corrupt .jpg would otherwise upload unchanged).
  if (bitmap === null && typeof createImageBitmap === 'function' && UPLOADABLE_AS_IS.includes(type)) {
    throw new IdPhotoError('unreadable', 'We couldn’t open that photo — it may be damaged. Please choose or take another photo of your ID card.')
  }
  if (UPLOADABLE_AS_IS.includes(type) && file.size <= MAX_UPLOAD_BYTES) return { blob: file, contentType: type, compressed: false }
  if (!UPLOADABLE_AS_IS.includes(type)) throw new IdPhotoError('format', 'This photo format can’t be opened on this device. Please choose a JPG or PNG photo of your ID card.')
  throw new IdPhotoError('too-large', 'That photo is too large to upload (over 5 MB). Please choose a smaller photo.')
}
