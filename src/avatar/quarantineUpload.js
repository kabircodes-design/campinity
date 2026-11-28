/**
 * Uploads a cropped profile-photo blob to a QUARANTINE Storage path —
 * never the final public campusAvatars/{uid}/... path. This is the
 * insertion point requirement 6 asks for: "do not publish an
 * unmoderated upload directly to the final public Storage path."
 *
 * I don't have avatarStorage.js (the file with the real
 * uploadCampusAvatar implementation ProfilePhotoEditor.jsx already
 * uses), so this is a new, separate function rather than a
 * modification of that unseen file — but it follows the exact same
 * Firebase Storage SDK pattern already used elsewhere in this project
 * (uploadCommunityAsset in communityService.js: ref() + uploadBytes()
 * + getDownloadURL()), not an invented convention.
 *
 * The quarantine path is scoped under the uploading user's own uid
 * (quarantine/profilePhotos/{uid}/{timestamp}.jpg) so
 * moderateProfilePhoto's own uid-prefix check in the Cloud Function
 * can verify ownership before processing it.
 */
import { getStorage, ref, uploadBytes, uploadBytesResumable } from 'firebase/storage'

/**
 * Same quarantine upload, with progress (0..1) and cancellation (AbortSignal)
 * for the Community / Club / Group picture flow. A cancelled upload rejects
 * with code 'storage/canceled'.
 */
export function uploadToQuarantineWithProgress(uid, blob, { onProgress, signal } = {}) {
  if (!uid) return Promise.reject(new Error('You need to be signed in to upload a photo.'))
  const storage = getStorage()
  const path = `quarantine/profilePhotos/${uid}/${Date.now()}.jpg`
  const task = uploadBytesResumable(ref(storage, path), blob, { contentType: blob.type || 'image/jpeg' })
  return new Promise((resolve, reject) => {
    const abort = () => task.cancel()
    if (signal) {
      if (signal.aborted) abort()
      else signal.addEventListener('abort', abort, { once: true })
    }
    task.on(
      'state_changed',
      (snap) => onProgress?.(snap.totalBytes ? snap.bytesTransferred / snap.totalBytes : 0),
      (err) => {
        signal?.removeEventListener?.('abort', abort)
        reject(err)
      },
      () => {
        signal?.removeEventListener?.('abort', abort)
        onProgress?.(1)
        resolve(path)
      }
    )
  })
}

export async function uploadToQuarantine(uid, blob) {
  if (!uid) throw new Error('You need to be signed in to upload a photo.')
  const storage = getStorage()
  const path = `quarantine/profilePhotos/${uid}/${Date.now()}.jpg`
  const storageRef = ref(storage, path)
  await uploadBytes(storageRef, blob)
  return path
}
