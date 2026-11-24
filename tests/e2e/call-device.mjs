// Two-party voice call against the LOCAL emulators: Bob in desktop Chrome
// (fake mic, CDP 9341) calls Alice in the Campinity app on a real Android
// phone (WebView DevTools forwarded to CDP 9350). Answers in-app, checks the
// call connects (WebRTC "active" with a running timer on both sides), then
// hangs up. Usage: node tests/e2e/call-device.mjs
import path from 'node:path'
import { createRequire } from 'node:module'

const BASE = 'http://127.0.0.1:5300'
process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:8189'
const admin = createRequire(path.resolve('functions/functions/index.js'))('firebase-admin')
const app = admin.initializeApp({ projectId: 'demo-campinity-e2e' }, 'call-device')
const adb = app.firestore()
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const results = []
const check = (step, ok, detail = '') => { results.push(Boolean(ok)); console.log(`${ok ? 'PASS' : 'FAIL'} [call] ${step}${detail ? ' — ' + String(detail).slice(0, 160) : ''}`) }

async function session(cdp) {
  const targets = await (await fetch(`${cdp}/json`)).json()
  const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl)
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j })
  let id = 0
  const pending = new Map()
  const logs = []
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data)
    if (pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id) }
    if (m.method === 'Runtime.consoleAPICalled') {
      const t = m.params.args.map((a) => a.value ?? a.description ?? '').join(' ')
      if (/call|ice|rtc|peer|media|getUserMedia|turn|stun/i.test(t)) logs.push(`${m.params.type}: ${t}`.slice(0, 240))
    }
    if (m.method === 'Runtime.exceptionThrown') logs.push('exception: ' + String(m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text).slice(0, 240))
  }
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
  const click = (label) => ev(`(() => { const b = [...document.querySelectorAll('button')].find((x) => (x.getAttribute('aria-label') || '') === ${JSON.stringify(label)} || x.textContent.trim() === ${JSON.stringify(label)}); if (!b) return false; b.click(); return true })()`)
  return { send, ev, waitFor, login, click, logs, close: () => ws.close() }
}

const bob = await session('http://127.0.0.1:9341')
const alice = await session('http://127.0.0.1:9350')
await bob.send('Emulation.setDeviceMetricsOverride', { width: 412, height: 915, deviceScaleFactor: 2, mobile: true })
check('Bob signs in (desktop Chrome)', await bob.login('bob@e2e.test'))
check('Alice signs in (Campinity app on the phone)', await alice.login('alice@e2e.test'))
await bob.send('Page.navigate', { url: BASE + '/messages/alice_bob' })
check('Bob opens the chat with Alice', await bob.waitFor(`!!document.querySelector('[aria-label="Voice call"]')`, 30000))
await sleep(1500)
const startedAt = Date.now()
check('Bob taps Voice call', await bob.click('Voice call'))
const ringing = await alice.waitFor(`!!document.querySelector('[aria-label="Accept call"]')`, 30000)
check('the phone shows the incoming call', ringing, `${Math.round((Date.now() - startedAt) / 100) / 10} s after dialing`)
check('Alice taps Accept on the phone', ringing && (await alice.click('Accept call')))
for (let i = 0; i < 10; i++) {
  await sleep(500)
  const t = await alice.ev(`(() => { const ov = [...document.querySelectorAll('[role=dialog],.fixed')].map((e) => e.innerText).filter((x) => /call|Connecting|ended|failed|microphone|camera|permission/i.test(x)); return ov.join(' | ').replace(/\\s+/g, ' ').slice(0, 200) })()`)
  if (t) console.log(`  phone +${(i + 1) * 0.5}s: ${t}`)
}
// In-call: the End call button plus a bare duration line ("0:07"), not a
// message timestamp like "3:12 PM".
const timer = `!!document.querySelector('[aria-label="End call"]') && /^\\s*\\d{1,2}:\\d{2}\\s*$/m.test(document.body.innerText)`
const aliceActive = await alice.waitFor(timer, 30000)
const bobActive = await bob.waitFor(timer, 30000)
check('call connects on the phone (timer running)', aliceActive, await alice.ev(`document.body.innerText.slice(0, 120).replace(/\\s+/g, ' ')`))
check('call connects on desktop (timer running)', bobActive, await bob.ev(`document.body.innerText.slice(0, 120).replace(/\\s+/g, ' ')`))
const call = (await adb.collection('calls').where('callerUid', '==', 'bob').where('calleeUid', '==', 'alice').get()).docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0))[0]
check('server call record is active', call && call.status === 'active', call ? `${call.id} ${call.status}` : 'none')
const conn = await alice.ev(`(async () => { const pcs = window.__campinityPeerConnections || []; return pcs.length ? pcs.map(p => p.connectionState).join(',') : 'n/a' })()`)
await sleep(4000)
const hung = await bob.ev(`(() => { const b = [...document.querySelectorAll('button')].find((x) => /end call|hang up|leave/i.test(x.getAttribute('aria-label') || '')); if (!b) return false; b.click(); return true })()`)
check('Bob hangs up', hung)
await sleep(4000)
const ended = call ? (await adb.doc(`calls/${call.id}`).get()).data().status : null
check('call record ends', ended === 'ended', ended)
check('the phone leaves the call screen', await alice.waitFor(`!/\\b\\d+:\\d\\d\\b/.test(document.body.innerText) || /Call ended/.test(document.body.innerText)`, 15000))
console.log(`peer connection (phone): ${conn}`)
console.log('--- phone console (call-related):\n' + alice.logs.slice(0, 25).join('\n'))
console.log('--- desktop console (call-related):\n' + bob.logs.slice(0, 25).join('\n'))
console.log(`\n${results.filter(Boolean).length}/${results.length} checks passed`)
bob.close(); alice.close(); await app.delete()
process.exit(0)
