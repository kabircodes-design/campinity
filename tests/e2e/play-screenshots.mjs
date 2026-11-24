// Captures Play Store phone screenshots (1080x1920 PNG) of the REAL app
// running against the LOCAL emulators with demo data (seed.cjs +
// seed-showcase.cjs). Output: docs/play-store/screenshots/.
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'

const BASE = 'http://127.0.0.1:5300'
const OUT = path.resolve('docs/play-store/screenshots')
fs.mkdirSync(OUT, { recursive: true })
process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:8189'
const admin = createRequire(path.resolve('functions/functions/index.js'))('firebase-admin')
const app = admin.initializeApp({ projectId: 'demo-campinity-e2e' }, 'play-shots')
const adb = app.firestore()

const targets = await (await fetch('http://127.0.0.1:9340/json')).json()
const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl)
await new Promise((r) => (ws.onopen = r))
let id = 0
const pending = new Map()
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id) } }
const send = (method, params = {}) => new Promise((res) => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })) })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const ev = async (x) => (await send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true })).result?.result?.value
const waitFor = async (x, ms = 25000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await ev(x)) return true; await sleep(400) } return false }
const go = async (p, ready) => { await send('Page.navigate', { url: BASE + p }); await sleep(1500); const ok = await waitFor(ready); await sleep(1800); return ok }
const shot = async (name) => { const r = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false }); fs.writeFileSync(path.join(OUT, `${name}.png`), Buffer.from(r.result.data, 'base64')); console.log('saved', name) }
const text = (re) => `${re}.test(document.body.innerText)`

await send('Runtime.enable')
await send('Page.enable')
await send('Emulation.setDeviceMetricsOverride', { width: 360, height: 640, deviceScaleFactor: 3, mobile: true })
await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] })

// Sign in as Alice (demo account).
await send('Page.navigate', { url: 'about:blank' }); await sleep(500)
await send('Storage.clearDataForOrigin', { origin: BASE, storageTypes: 'all' })
await go('/login', `!!document.querySelector('input[type=email]')`)
const setV = (sel, v) => ev(`(()=>{const el=document.querySelector('${sel}');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,'${v}');el.dispatchEvent(new Event('input',{bubbles:true}));return 1})()`)
await setV('input[type=email]', 'alice@e2e.test'); await setV('input[type=password]', 'e2e-password-1')
await ev(`[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Log in').click()`)
await waitFor(`location.pathname === '/home'`, 30000)

// Clean slate for Alice's inbox (earlier E2E runs leave test entries), then
// activity created by the real server triggers.
// Test-only fixtures (deleted-account post, deletion test) don't belong in store screenshots.
await adb.doc('posts/ghost-post').delete()
await adb.doc('posts/dora-post').delete()
const old = await adb.collection('users/alice/notifications').get()
await Promise.all(old.docs.map((d) => d.ref.delete()))
await adb.doc('posts/alice-post').update({ likedBy: [], createdAt: admin.firestore.Timestamp.fromMillis(Date.now() - 8 * 3600 * 1000) })
for (const f of ['priya', 'rohan', 'aarav', 'meera']) await adb.doc(`follows/${f}_alice`).delete()
await sleep(1500)
for (const f of ['aarav', 'priya']) { await adb.doc(`follows/${f}_alice`).set({ followerId: f, followingId: 'alice', createdAt: new Date() }); await sleep(700) }
for (const u of ['rohan', 'meera', 'priya']) { await adb.doc('posts/alice-post').update({ likedBy: admin.firestore.FieldValue.arrayUnion(u) }); await sleep(900) }
for (let i = 0; i < 30; i++) { if ((await adb.collection('users/alice/notifications').get()).size >= 3) break; await sleep(1000) }
await sleep(3000)

const scenes = [
  ['01-home', '/home', text('/hackathon/i')],
  ['02-communities', '/community/robotics', text('/Robotics Club/')],
  ['03-chat', '/messages/alice_priya', text('/library at 5/')],
  ['04-notifications', '/notifications', text('/liked your post/') + ' && ' + text('/started following you/')],
  ['05-profile', '/profile', text('/Robotics club lead/')],
  ['06-post', '/post/show-1', text('/Congrats!/')]
]
for (const [name, p, ready] of scenes) {
  const ok = await go(p, ready)
  if (!ok) console.log('  (not ready: ' + name + ') ' + (await ev('document.body.innerText.slice(0,120)')))
  await ev('window.scrollTo(0,0)')
  await shot(name)
}
ws.close()
await app.delete()
process.exit(0)
