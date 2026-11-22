/**
 * Bridge to the Android incoming-call notification
 * (android/.../CallNotificationPlugin.java). No-ops on the web.
 *
 * When the user taps Answer on the ringing notification, Android opens
 * the app and this reports { action: 'answer', callId, isGroup, chatId };
 * CallProvider then answers that call as soon as its own Firestore
 * listener shows it ringing.
 */
import { Capacitor, registerPlugin } from '@capacitor/core'

const CallNotifications = registerPlugin('CallNotifications')
const native = () => Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android'

export function onCallNotificationAction(handler) {
  if (!native()) return () => {}
  let removed = false
  let handle = null
  CallNotifications.addListener('callAction', (data) => handler(data))
    .then((h) => {
      handle = h
      if (removed) h.remove()
    })
    .catch(() => {})
  // An Answer tap that launched the app before this listener existed.
  CallNotifications.getPendingAction()
    .then((res) => {
      if (res && res.action) handler(res.action)
    })
    .catch(() => {})
  return () => {
    removed = true
    if (handle) handle.remove()
  }
}

export function cancelCallNotification(callId) {
  if (!native() || !callId) return
  CallNotifications.cancel({ callId }).catch(() => {})
}

export async function getFullScreenCallStatus() {
  if (!native()) return { allowed: true }
  return CallNotifications.fullScreenStatus().catch(() => ({ allowed: true }))
}

export function openFullScreenCallSettings() {
  if (!native()) return Promise.resolve()
  return CallNotifications.openFullScreenSettings().catch(() => {})
}

/** Debug builds only (rejected in release): show a test ringing notification. */
export function debugShowIncomingCall(options = {}) {
  if (!native()) return Promise.resolve()
  return CallNotifications.debugShowIncoming(options)
}
