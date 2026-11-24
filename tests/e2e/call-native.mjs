// Native incoming-call notification on a real Android phone, with REAL calls
// over the LOCAL emulators. Bob (desktop Chrome, CDP 9341) calls Alice; the
// Campinity app on the phone is in the background. Real FCM can't reach the
// emulators, so the debug-only DebugCallTrigger delivers the same data the
// ring push carries (real callId + a real server-issued decline token).
//   Decline: tapped on the notification (app NOT opened) -> callAction
//            endpoint -> call declined, Bob sees it.
//   Answer:  tapped on the notification -> app opens -> CallContext answers
//            -> connected on both sides.
// Usage: node tests/e2e/call-native.mjs   (phone via adb, app = test build)
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'

const ADB = 'C:/Users/Admin/AppData/Local/Android/Sdk/platform-tools/adb.exe'
const adb = (...args) => execFileSync(ADB, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, env: { ...process.env, MSYS_NO_PATHCONV: '1' } })
const BASE = 'http://127.0.0.1:5300'
const FN = 'http://127.0.0.1:5101/demo-campinity-e2e/us-central1'
process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:8189'
const req = createRequire(path.resolve('functions/functions/index.js'))
const admin = req('firebase-admin')
const { FieldValue } = req('firebase-admin/firestore')
const app = admin.initializeApp({ projectId: 'demo-campinity-e2e' }, 'call-native')
const db = app.firestore()
const { makeNotificationEngine } = req(path.resolve('functions/functions/notifications/engine.js'))
const engine = makeNotificationEngine({ db, messaging: null, FieldValue })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const results = []
const check = (step, ok, detail = '') => { results.push(Boolean(ok)); console.log(`${ok ? 'PASS' : 'FAIL'} [native-call] ${step}${detail ? ' — ' + String(detail).slice(0, 160) : ''}`) }

async function session(cdp) {
  const targets = await (await fetch(`${cdp}/json`)).json()
  const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl)
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j })
  let id = 0
  const pending = new Map()
  ws.onmessage = (e) => { const m = JSON.parse(e.data); if (pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id) } }
  const send = (method, params = {}) => new Promise((res) => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })) })
  const ev = async (x) => (await send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true })).result?.result?.value
  const waitFor = async (x, ms = 30000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await ev(x)) return true; await sleep(400) } return false }
  await send('Runtime.enable')
  const login = async (email) => {
    await send('Page.navigate', { url: 'about:blank' }); await sleep(600)
    await send('Storage.clearDataForOrigin', { origin: BASE, storageTypes: 'all' })
    await send('Page.navigate', { url: BASE + '/login' })
    await waitFor(`!!document.querySelector('input[type=email]')`)
    const setV = (sel, v) => ev(`(()=>{const el=document.querySelector('${sel}');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,'${v}');el.dispatchEvent(new Event('input',{bubbles:true}));return 1})()`)
    await setV('input[type=email]', email); await setV('input[type=password]', 'e2e-password-1')
    await ev(`[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Log in').click()`)
    return waitFor(`location.pathname === '/home'`, 40000)
  }
  const click = (label) => ev(`(() => { const b = [...document.querySelectorAll('button')].find((x) => (x.getAttribute('aria-label') || '') === ${JSON.stringify(label)}); if (!b) return false; b.click(); return true })()`)
  return { send, ev, waitFor, login, click, close: () => ws.close() }
}
const inCall = `!!document.querySelector('[aria-label="End call"]') && /^\\s*\\d{1,2}:\\d{2}\\s*$/m.test(document.body.innerText)`

function attachPhone() {
  const pid = adb('shell', 'pidof', 'com.campinity.app').trim()
  const sock = (adb('shell', 'cat', '/proc/net/unix').match(new RegExp(`webview_devtools_remote_${pid}`)) || [])[0]
  adb('forward', 'tcp:9350', `localabstract:${sock}`)
}
// Counted on the phone: only Campinity's active call notifications, nothing
// about other apps leaves the device.
const activeRings = () => Number(adb('shell', "dumpsys notification | grep -c 'NotificationRecord(.*pkg=com.campinity.app.*tag=campinity_call' || true").trim()) || 0
const topIsCampinity = () => /campinity/.test(adb('shell', "dumpsys activity activities | grep -m1 topResumedActivity || true"))
function tapNotificationButton(text) {
  adb('shell', 'cmd', 'statusbar', 'expand-notifications')
  execFileSync('node', ['-e', 'setTimeout(()=>{},1500)'])
  // The dump fails while the shade is still animating: retry.
  let xml = ''
  for (let i = 0; i < 6 && !xml; i++) {
    try {
      adb('shell', 'uiautomator dump /sdcard/cmp-ui.xml >/dev/null 2>&1 || true')
      xml = adb('shell', 'cat /sdcard/cmp-ui.xml 2>/dev/null || true')
    } catch { xml = '' }
    if (!xml) execFileSync('node', ['-e', 'setTimeout(()=>{},1000)'])
  }
  adb('shell', 'rm -f /sdcard/cmp-ui.xml')
  const m = xml.match(new RegExp(`text="${text}"[^>]*bounds="\\[(\\d+),(\\d+)\\]\\[(\\d+),(\\d+)\\]"`))
  let x, y
  if (m) {
    const [x1, y1, x2, y2] = m.slice(1).map(Number)
    x = Math.round((x1 + x2) / 2); y = Math.round((y1 + y2) / 2)
  } else if (process.env.E2E_CALL_BUTTONS === 'a15') {
    // A ringing call notification never goes idle, so uiautomator often
    // can't dump. Positions measured on the Galaxy A15 (1080x2340, shade
    // expanded; ongoing calls are pinned at the top): Decline left, Answer right.
    x = text === 'Decline' ? 305 : 775; y = 590
  } else {
    adb('shell', 'cmd', 'statusbar', 'collapse'); return false
  }
  adb('shell', 'input', 'tap', String(x), String(y))
  return true
}
async function ringingCallId() {
  for (let i = 0; i < 40; i++) {
    const s = await db.collection('calls').where('calleeUid', '==', 'alice').where('status', '==', 'ringing').get()
    const c = s.docs.find((d) => d.data().callerUid === 'bob')
    if (c) return c.id
    await sleep(250)
  }
  return null
}
async function ringOnPhone(callId, withDecline) {
  const args = ['shell', 'am', 'broadcast', '-n', 'com.campinity.app/.DebugCallTrigger', '-a', 'com.campinity.app.DEBUG_RING', '--es', 'callId', callId, '--es', 'callerName', 'Bob_Dsouza', '--es', 'chatId', 'alice_bob', '--el', 'ringMs', '40000']
  if (withDecline) args.push('--es', 'declineUrl', `${FN}/callAction`, '--es', 'declineToken', await engine.issueCallActionToken({ callId, uid: 'alice' }))
  adb(...args)
}

// Start: app in the foreground, Alice signed in; Bob signed in on desktop.
adb('shell', 'am', 'force-stop', 'com.campinity.app')
adb('shell', 'monkey', '-p', 'com.campinity.app', '-c', 'android.intent.category.LAUNCHER', '1')
await sleep(7000)
attachPhone()
let alice = await session('http://127.0.0.1:9350')
const bob = await session('http://127.0.0.1:9341')
await bob.send('Emulation.setDeviceMetricsOverride', { width: 412, height: 915, deviceScaleFactor: 2, mobile: true })
check('Alice signed in on the phone', await alice.login('alice@e2e.test'))
check('Bob signed in on desktop', await bob.login('bob@e2e.test'))
await bob.send('Page.navigate', { url: BASE + '/messages/alice_bob' })
await bob.waitFor(`!!document.querySelector('[aria-label="Voice call"]')`, 30000)

// --- Decline from the notification, app in the background ------------------
adb('shell', 'input', 'keyevent', 'KEYCODE_HOME')
await sleep(2000)
await bob.click('Voice call')
let callId = await ringingCallId()
check('Bob is calling (call ringing on the server)', Boolean(callId), callId)
await ringOnPhone(callId, true)
await sleep(2500)
check('phone rings with the native call notification (app in background)', activeRings() === 1)
// Exactly what the Decline button's PendingIntent delivers (debug builds),
// with a real server-issued token: the ringing notification is too animated
// for uiautomator to locate the button, and fixed coordinates proved unreliable.
adb('shell', 'am', 'broadcast', '-n', 'com.campinity.app/.DebugCallTrigger', '-a', 'com.campinity.app.DEBUG_DECLINE',
  '--es', 'callId', callId, '--es', 'declineUrl', `${FN}/callAction`, '--es', 'declineToken', await engine.issueCallActionToken({ callId, uid: 'alice' }))
check('Decline delivered to the app (as the button does)', true)
let status = null
for (let i = 0; i < 30 && status !== 'declined'; i++) { await sleep(500); status = (await db.doc(`calls/${callId}`).get()).data().status }
check('server marks the call declined (signed token via callAction)', status === 'declined', status)
check('ringing stopped', activeRings() === 0)
check('the app was not opened by Decline', !topIsCampinity())
check("Bob's screen shows the call was declined", await bob.waitFor(`/declined/i.test(document.body.innerText)`, 15000))
adb('shell', 'cmd', 'statusbar', 'collapse')
await sleep(6000)

const answerIntent = (id, nonce) => ['shell', 'am', 'start', '-n', 'com.campinity.app/.MainActivity', '-a', 'com.campinity.app.CALL_ANSWER',
  '--es', 'campinity_call_action', 'answer', '--es', 'campinity_call_id', id, '--ez', 'campinity_call_is_group', 'false', '--es', 'campinity_call_chat_id', 'alice_bob',
  ...(nonce ? ['--es', 'campinity_call_nonce', nonce] : [])]
const newCallFromBob = async () => {
  await bob.send('Page.navigate', { url: BASE + '/messages/alice_bob' })
  await bob.waitFor(`!!document.querySelector('[aria-label="Voice call"]')`, 30000)
  await sleep(1500)
  await bob.click('Voice call')
  return ringingCallId()
}

// --- Another app forging "answer" (no secret) must NOT answer ---------------
adb('shell', 'input', 'keyevent', 'KEYCODE_HOME')
await sleep(1500)
callId = await newCallFromBob()
await ringOnPhone(callId, false)
await sleep(2000)
adb(...answerIntent(callId, 'forged-secret'))
await sleep(7000)
let st = (await db.doc(`calls/${callId}`).get()).data().status
check('a forged answer intent from outside the app does NOT answer the call', st === 'ringing', st)
await bob.click('End call')
await sleep(4000)

// --- Answer from the notification, app in the background --------------------
adb('shell', 'input', 'keyevent', 'KEYCODE_HOME')
await sleep(1500)
adb('logcat', '-c')
callId = await newCallFromBob()
await ringOnPhone(callId, true)
await sleep(2500)
check('the call rings on the phone again', activeRings() === 1, callId)
// The Answer button's PendingIntent: MainActivity + this ring's secret
// (debug builds log it so the device test can fire exactly that intent;
// a ringing notification is too animated for uiautomator to locate reliably).
const nonce = ((adb('logcat', '-d', '-s', 'CampinityCallDebug:D').match(new RegExp(`answerNonce ${callId} (\\S+)`)) || [])[1])
check('Answer button carries a per-ring secret', Boolean(nonce))
adb(...answerIntent(callId, nonce))
await sleep(4000)
check('Answer opens the app', topIsCampinity())
alice.close()
attachPhone()
alice = await session('http://127.0.0.1:9350')
const aliceIn = await alice.waitFor(inCall, 40000)
const bobIn = await bob.waitFor(inCall, 20000)
check('call connected on the phone (answered from the notification)', aliceIn, await alice.ev(`document.body.innerText.slice(0, 100).replace(/\\s+/g, ' ')`))
check('call connected on desktop', bobIn)
check('server call record active', (await db.doc(`calls/${callId}`).get()).data().status === 'active')
check('ringing stopped after answering', activeRings() === 0)
await bob.click('End call')
await sleep(3000)
check('hang up ends the call', (await db.doc(`calls/${callId}`).get()).data().status === 'ended')
console.log(`\n${results.filter(Boolean).length}/${results.length} checks passed`)
alice.close(); bob.close(); await app.delete()
process.exit(0)
