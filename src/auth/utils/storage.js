import { getDownloadURL, ref, uploadBytes } from 'firebase/storage'
import { storage } from '../../firebase/firebase.js'

/** Uploads a profile photo to profileImages/{uid} and returns its public download URL. */
export async function uploadProfileImage(uid, file) {
  const fileRef = ref(storage, `profileImages/${uid}`)
  await uploadBytes(fileRef, file)
  return getDownloadURL(fileRef)
}

// College ID photos: see src/verification/idVerificationService.js (private path, no download URL).
