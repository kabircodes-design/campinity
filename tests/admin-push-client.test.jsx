// Pre-deployment feature 1 · Admin push — client (src/admin/push/adminPushClient.js)
// and the Admin workspace wiring: registration only through the device-bound
// session callable, graceful states (no Firebase config, permission denied),
// tap → section/item (held until unlock), foreground banner, sign-out cleanup.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'

const SRC = vi.hoisted(() => process.env.SRC_DIR)
const m = vi.hoisted(() => ({ native: true, perm: 'granted', regMode: 'ok', calls: [], listeners: {}, channels: [], unregistered: 0, sessionToken: 'tok' }))

vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => m.native, isPluginAvailable: () => m.native, getPlatform: () => (m.native ? 'android' : 'web') } }))
// A Proxy like Capacitor's: an unknown property (including "then") is a native
// method that throws — so resolving a promise WITH the plugin fails (device bug).
vi.mock('@capacitor/push-notifications', () => ({
  PushNotifications: new Proxy({
    checkPermissions: async () => ({ receive: m.perm === 'granted' ? 'granted' : 'prompt' }),
    requestPermissions: async () => ({ receive: m.perm }),
    createChannel: async (c) => { m.channels.push(c) },
    addListener: (name, cb) => { (m.listeners[name] ||= []).push(cb); return Promise.resolve({ remove: () => { m.listeners[name] = (m.listeners[name] || []).filter((x) => x !== cb) } }) },
    register: async () => {
      if (m.regMode === 'ok') setTimeout(() => (m.listeners.registration || []).forEach((cb) => cb({ value: 'fcm_' + 'z'.repeat(140) })), 0)
      else if (m.regMode === 'error-event') setTimeout(() => (m.listeners.registrationError || []).forEach((cb) => cb({ error: 'Default FirebaseApp is not initialized' })), 0)
      else throw new Error('FirebaseApp is not initialized in this process')
    },
    unregister: async () => { m.unregistered++ }
  }, { get: (t, k) => (k in t ? t[k] : () => { throw new Error(`"PushNotifications.${String(k)}()" is not implemented on android`) }) })
}))
vi.mock(`${SRC}/admin/services/adminCallable.js`, () => ({ callAdmin: async (name, data) => { m.calls.push([name, data]); return { ok: true } } }))
vi.mock(`${SRC}/admin/services/adminAuthService.js`, () => ({ getAdminCapabilities: async () => ({}) }))
vi.mock(`${SRC}/admin/hooks/useAdminSession.jsx`, () => ({ useAdminSession: () => ({ sessionToken: m.sessionToken }) }))

const push = await import(`${SRC}/admin/push/adminPushClient.js`)
const { AdminWorkspaceProvider, useAdminWorkspace } = await import(`${SRC}/admin/hooks/useAdminWorkspace.jsx`)

// listeners persist: the app attaches them once at start (as in production)
beforeEach(() => { Object.assign(m, { native: true, perm: 'granted', regMode: 'ok', calls: [], channels: [], unregistered: 0, sessionToken: 'tok' }); sessionStorage.clear() })
afterEach(cleanup)

describe('registration', () => {
  test('registers through the session-bound callable with the FCM token, on the admin channel', async () => {
    expect(await push.registerAdminPush({ sessionToken: 'tok' })).toBe('registered')
    expect(m.calls).toEqual([['adminRegisterPushDevice', { sessionToken: 'tok', fcmToken: 'fcm_' + 'z'.repeat(140), platform: 'android' }]])
    expect(m.channels[0]).toMatchObject({ id: 'admin_attention', importance: 4 })
  })
  test('no Firebase config for the Admin package → "not-configured" (both failure styles), nothing sent', async () => {
    m.regMode = 'error-event'
    expect(await push.registerAdminPush({ sessionToken: 'tok' })).toBe('not-configured')
    m.regMode = 'throw'
    expect(await push.registerAdminPush({ sessionToken: 'tok' })).toBe('not-configured')
    expect(m.calls).toEqual([])
  })
  test('permission denied → "denied"; web/desktop → "unsupported"; no session → never registers', async () => {
    m.perm = 'denied'
    expect(await push.registerAdminPush({ sessionToken: 'tok' })).toBe('denied')
    m.native = false
    expect(await push.registerAdminPush({ sessionToken: 'tok' })).toBe('unsupported')
    m.native = true
    expect(await push.registerAdminPush({ sessionToken: null })).toBe('error')
    expect(m.calls).toEqual([])
  })
  test('sign-out: server unregister with a session, and the device token is always deleted', async () => {
    await push.unregisterAdminPush({ sessionToken: 'tok' })
    expect(m.calls).toEqual([['adminUnregisterPushDevice', { sessionToken: 'tok' }]])
    await push.unregisterAdminPush({ sessionToken: null }) // panel locked: no session
    expect(m.calls).toHaveLength(1)
    expect(m.unregistered).toBe(2)
  })
})

describe('tap targets', () => {
  test('only our payload shape and known sections are accepted', () => {
    expect(push.parseTarget({ type: 'admin_attention', section: 'reports', itemId: 'r1', kind: 'user_report' })).toEqual({ section: 'reports', itemId: 'r1', kind: 'user_report' })
    expect(push.parseTarget({ type: 'chat', section: 'reports' })).toBeNull()
    expect(push.parseTarget({ type: 'admin_attention', section: 'devices' })).toBeNull()
    expect(push.parseTarget({ type: 'admin_attention', section: 'reports', itemId: '../../etc<script>' }).itemId).toBe('')
  })
  test('a tap that cold-starts the app is held until the panel is unlocked, then opens the item once', async () => {
    await push.attachAdminPushListeners()
    act(() => m.listeners.pushNotificationActionPerformed.forEach((cb) => cb({ notification: { data: { type: 'admin_attention', section: 'profile-photos', itemId: 'sub9', kind: 'profile_photo' } } })))
    let ws
    function Probe() { ws = useAdminWorkspace(); return <p>{ws.section}:{ws.params.focusId || ''}</p> }
    render(<AdminWorkspaceProvider><Probe /></AdminWorkspaceProvider>)
    await waitFor(() => expect(screen.getByText('profile-photos:sub9')).toBeTruthy())
    expect(push.takeTarget()).toBeNull() // consumed exactly once
  })
  test('a push received while open shows an in-app banner whose Open goes to the item', async () => {
    await push.attachAdminPushListeners()
    function Probe() { const ws = useAdminWorkspace(); return <p data-testid="where">{ws.section}:{ws.params.focusId || ''}</p> }
    render(<AdminWorkspaceProvider><Probe /></AdminWorkspaceProvider>)
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('overview:'))
    act(() => m.listeners.pushNotificationReceived.forEach((cb) => cb({ title: 'New report', body: 'A user was reported.', data: { type: 'admin_attention', section: 'reports', itemId: 'r7', kind: 'user_report' } })))
    const banner = await screen.findByTestId('admin-push-banner')
    expect(banner.textContent).toMatch(/New report.*A user was reported\./)
    act(() => screen.getByRole('button', { name: 'Open' }).click())
    expect(screen.getByTestId('where').textContent).toBe('reports:r7')
  })
  test('the workspace registers this device once the panel is unlocked and exposes the status', async () => {
    let ws
    function Probe() { ws = useAdminWorkspace(); return null }
    render(<AdminWorkspaceProvider><Probe /></AdminWorkspaceProvider>)
    await waitFor(() => expect(ws.pushStatus).toBe('registered'))
    expect(m.calls.filter((c) => c[0] === 'adminRegisterPushDevice')).toHaveLength(1)
  })
})
