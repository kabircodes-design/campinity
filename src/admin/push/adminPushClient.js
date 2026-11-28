import { Capacitor } from '@capacitor/core'
import { callAdmin } from '../services/adminCallable.js'

/**
 * Admin app push notifications — client side (pre-deployment feature 1).
 * Server: functions/functions/adminPush.js.
 *
 * - The token is registered ONLY through adminRegisterPushDevice, which needs
 *   the unlocked, device-bound admin session (password + device key). It is
 *   stored server-side under the enrolled admin device, never in any
 *   client-readable place, and never in users/{uid}/devices (user tokens).
 * - A notification carries only { kind, section, itemId }. Tapping it opens
 *   that section after unlocking; details are fetched with the normal
 *   authorized admin calls.
 * - Taps are captured from app start (so a tap that launches the app from the
 *   terminated state isn't lost) and held until the panel is unlocked.
 * - Foreground pushes don't show a system notification on Android; they raise
 *   an in-app banner instead (ADMIN_PUSH_EVENT).
 */
export const ADMIN_PUSH_CHANNEL = 'admin_attention'
export const ADMIN_PUSH_EVENT = 'campinity-admin:push'
export const ADMIN_PUSH_TARGET_EVENT = 'campinity-admin:push-target'
const TARGET_KEY = 'campinity-admin:push-target'
const KNOWN_SECTIONS = new Set(['profile-photos', 'reports', 'marketplace', 'photo-verification', 'college-requests', 'achievement-verification'])

let pluginPromise = null
// Resolves { Push } — never the plugin proxy itself: a Capacitor proxy as a
// promise's resolved value makes the promise call ".then" on it, which
// Capacitor treats as a native method and rejects (seen on the Galaxy A15).
function pluginBox() {
  if (!pluginPromise) pluginPromise = import('@capacitor/push-notifications').then((m) => ({ Push: m.PushNotifications })).catch(() => ({ Push: null }))
  return pluginPromise
}
export const isPushSupported = () => Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('PushNotifications')

/** Only well-formed targets from OUR payload shape are accepted. */
export function parseTarget(data) {
  if (!data || data.type !== 'admin_attention') return null
  const section = String(data.section || '')
  if (!KNOWN_SECTIONS.has(section)) return null
  const itemId = typeof data.itemId === 'string' && /^[A-Za-z0-9_\-/]{1,200}$/.test(data.itemId) ? data.itemId : ''
  return { section, itemId, kind: String(data.kind || '') }
}

export function storeTarget(target) {
  if (!target) return
  try {
    sessionStorage.setItem(TARGET_KEY, JSON.stringify(target))
  } catch {}
  window.dispatchEvent(new CustomEvent(ADMIN_PUSH_TARGET_EVENT, { detail: target }))
}

/** Returns and clears the pending tap target (once). */
export function takeTarget() {
  try {
    const v = JSON.parse(sessionStorage.getItem(TARGET_KEY) || 'null')
    sessionStorage.removeItem(TARGET_KEY)
    return v
  } catch {
    return null
  }
}

let listenersAttached = false
/**
 * Call once at app start (before sign-in/unlock): attaches tap + foreground
 * listeners so a tap that cold-starts the app is remembered.
 */
export async function attachAdminPushListeners() {
  if (listenersAttached || !isPushSupported()) return
  listenersAttached = true
  const { Push } = await pluginBox()
  if (!Push) return
  await Push.addListener('pushNotificationActionPerformed', (action) => {
    storeTarget(parseTarget(action?.notification?.data))
  })
  await Push.addListener('pushNotificationReceived', (notification) => {
    const target = parseTarget(notification?.data)
    if (!target) return
    window.dispatchEvent(new CustomEvent(ADMIN_PUSH_EVENT, { detail: { ...target, title: notification.title || 'Needs attention', body: notification.body || '' } }))
  })
}

/**
 * Registers this enrolled device for Admin pushes. Resolves to a status:
 * 'registered' | 'unsupported' | 'denied' | 'not-configured' | 'error'.
 * Never throws; never blocks the panel.
 */
export async function registerAdminPush({ sessionToken, timeoutMs = 15000 }) {
  if (!sessionToken) return 'error'
  if (!isPushSupported()) return 'unsupported'
  const { Push } = await pluginBox()
  if (!Push) return 'unsupported'
  try {
    let perm = await Push.checkPermissions()
    if (perm.receive === 'prompt' || perm.receive === 'prompt-with-rationale') perm = await Push.requestPermissions()
    if (perm.receive !== 'granted') return 'denied'
    await Push.createChannel({ id: ADMIN_PUSH_CHANNEL, name: 'Needs attention', description: 'Reports, photos and requests waiting for an Admin', importance: 4, visibility: 0, vibration: true }).catch(() => {})
    const token = await new Promise((resolve, reject) => {
      const handles = []
      const done = (fn, v) => { handles.forEach((h) => h.then((x) => x.remove())); clearTimeout(timer); fn(v) }
      const timer = setTimeout(() => done(reject, Object.assign(new Error('timeout'), { code: 'timeout' })), timeoutMs)
      handles.push(Push.addListener('registration', (t) => done(resolve, t.value)))
      // Without google-services.json for this package, FCM can't initialise.
      handles.push(Push.addListener('registrationError', (e) => done(reject, Object.assign(new Error(e?.error || 'registration error'), { code: 'not-configured' }))))
      Push.register().catch((e) => done(reject, Object.assign(e instanceof Error ? e : new Error(String(e)), { code: 'not-configured' })))
    })
    await callAdmin('adminRegisterPushDevice', { sessionToken, fcmToken: token, platform: 'android' })
    return 'registered'
  } catch (err) {
    if (err?.code === 'not-configured' || /FirebaseApp|google-services|not initialized/i.test(err?.message || '')) return 'not-configured'
    return 'error'
  }
}

/**
 * Before signing the admin app out of Firebase: stop pushes to this device.
 * With an unlocked session the server record is disabled; either way the FCM
 * token on this device is deleted, so a later send fails as "not registered"
 * and the server disables the record itself (adminPush.js).
 */
export async function unregisterAdminPush({ sessionToken }) {
  if (!isPushSupported()) return
  if (sessionToken) {
    try {
      await callAdmin('adminUnregisterPushDevice', { sessionToken })
    } catch {
      // Best effort; the token deletion below and revocation also stop delivery.
    }
  }
  try {
    const { Push } = await pluginBox()
    await Push?.unregister()
  } catch {}
}
