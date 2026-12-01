import { Capacitor, registerPlugin } from '@capacitor/core'

/**
 * Deletes ID photos taken with "Take a photo" from the phone once they have
 * been uploaded (Android app). Capacitor saves each camera capture in the
 * app's private Pictures folder and never removes it; the native
 * CaptureCleanup plugin deletes only those capture files. No-op on the web
 * and wherever the plugin isn't present (e.g. iOS, which keeps captures in
 * its own temporary storage). Never throws.
 */
const CaptureCleanup = registerPlugin('CaptureCleanup')

export async function clearCapturedIdPhotos() {
  try {
    if (!Capacitor.isNativePlatform() || !Capacitor.isPluginAvailable('CaptureCleanup')) return 0
    const res = await CaptureCleanup.clearCapturedPhotos()
    return Number(res?.deleted) || 0
  } catch {
    return 0
  }
}
