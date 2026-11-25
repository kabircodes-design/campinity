// Captures the REAL app (this build) for the marketing website, on the LOCAL
// emulators with fictional demo students (seed.cjs + seed-showcase.cjs).
// Output: public/marketing/screens/*.webp (780x1688, phone proportions).
// Usage: node tests/e2e/marketing-screens.mjs   (Vite e2e on 5300, Chrome CDP 9340)
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'

const BASE = 'http://127.0.0.1:5300'
const FN = 'http://127.0.0.1:5101/demo-campinity-e2e/us-central1'
const OUT = path.resolve('public/marketing/screens')
fs.mkdirSync(OUT, { recursive: true })
process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:8189'
process.env.FIREBASE_STORAGE_EMULATOR_HOST = '127.0.0.1:9299'
const req = createRequire(path.resolve('functions/functions/index.js'))
const admin = req('firebase-admin')
const app = admin.initializeApp({ projectId: 'demo-campinity-e2e', storageBucket: 'demo-campinity-e2e.appspot.com' }, 'marketing-screens')
const db = app.firestore()
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const targets = await (await fetch('http://127.0.0.1:9340/json')).json()
const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl)
await new Promise((r) => (ws.onopen = r))
let id = 0
const pending = new Map()
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id) } }
const send = (method, params = {}) => new Promise((res) => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })) })
const ev = async (x) => (await send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true })).result?.result?.value
const waitFor = async (x, ms = 25000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await ev(x)) return true; await sleep(400) } return false }
const text = (re) => `${re}.test(document.body.innerText)`
await send('Runtime.enable'); await send('Page.enable')
await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true })
const scheme = (v) => send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: v }] })
await scheme('light')

// --- demo content: a story by Priya, Radar positions for nearby students ----
// A simple poster made here (demo content), uploaded as a private story file.
await send('Page.navigate', { url: 'about:blank' }); await sleep(400)
const poster = await ev(`(() => { const c = document.createElement('canvas'); c.width = 1080; c.height = 1920; const g = c.getContext('2d');
  const bg = g.createLinearGradient(0, 0, 1080, 1920); bg.addColorStop(0, '#0b1d4d'); bg.addColorStop(0.55, '#1d4ed8'); bg.addColorStop(1, '#06b6d4'); g.fillStyle = bg; g.fillRect(0, 0, 1080, 1920);
  g.globalAlpha = 0.12; g.fillStyle = '#fff'; for (let i = 0; i < 26; i++) { g.beginPath(); g.arc((i * 211) % 1080, (i * 397) % 1920, 3 + (i % 5), 0, 7); g.fill() } g.globalAlpha = 1;
  g.fillStyle = 'rgba(255,255,255,0.14)'; g.beginPath(); g.roundRect(120, 640, 840, 560, 56); g.fill();
  g.fillStyle = '#fff'; g.font = '800 96px Arial'; g.textAlign = 'center'; g.fillText('FINALS!', 540, 860); g.font = '600 54px Arial'; g.fillText('Inter-college hackathon', 540, 960); g.fillText('48 hours · 1 stubborn bug', 540, 1040);
  g.font = '700 150px Arial'; g.fillText('🚀', 540, 560); return c.toDataURL('image/png') })()`)
const storyPath = 'stories/priya/story-show-1/1-finals.png'
await app.storage().bucket().file(storyPath).save(Buffer.from(poster.split(',')[1], 'base64'), { contentType: 'image/png' })
await db.doc('stories/story-show-1').set({ userId: 'priya', displayName: 'Priya Nair', username: 'priya.codes', profilePhoto: '', mediaUrl: storyPath, storagePath: storyPath, mediaType: 'image', visibility: 'public', createdAt: new Date(Date.now() - 50 * 60 * 1000), expiresAt: new Date(Date.now() + 20 * 3600 * 1000) })
await db.doc('stories/story-show-2').set({ userId: 'rohan', displayName: 'Rohan Kulkarni', username: 'rohan_k', profilePhoto: '', mediaUrl: storyPath, storagePath: storyPath, mediaType: 'image', visibility: 'public', createdAt: new Date(Date.now() - 80 * 60 * 1000), expiresAt: new Date(Date.now() + 20 * 3600 * 1000) })
for (const [uid, lat, lng] of [['bob', 19.2109123, 72.8732456], ['priya', 19.2114, 72.8738], ['rohan', 19.2106, 72.8729], ['meera', 19.2118, 72.8731]]) {
  const t = await (await fetch('http://127.0.0.1:9199/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: `${uid}@e2e.test`, password: 'e2e-password-1', returnSecureToken: true }) })).json()
  await fetch(`${FN}/radarNearby`, { method: 'POST', headers: { Authorization: `Bearer ${t.idToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ data: { lat, lng, accuracy: 8 } }) }).catch(() => {})
}
// Fresh, realistic notification state for Alice (created by the real triggers).
for (const d of (await db.collection('users/alice/notifications').get()).docs) await d.ref.delete()
for (const p of ['ghost-post', 'dora-post']) await db.doc(`posts/${p}`).delete()
await db.doc('posts/alice-post').update({ likedBy: [], createdAt: admin.firestore.Timestamp.fromMillis(Date.now() - 8 * 3600 * 1000) })
for (const f of ['priya', 'rohan', 'aarav', 'meera']) await db.doc(`follows/${f}_alice`).delete()
await sleep(1200)
for (const f of ['aarav', 'priya']) { await db.doc(`follows/${f}_alice`).set({ followerId: f, followingId: 'alice', createdAt: new Date() }); await sleep(600) }
for (const u of ['rohan', 'meera', 'priya']) { await db.doc('posts/alice-post').update({ likedBy: admin.firestore.FieldValue.arrayUnion(u) }); await sleep(700) }

// --- sign in as Alice ---------------------------------------------------------
await send('Storage.clearDataForOrigin', { origin: BASE, storageTypes: 'all' })
await send('Page.navigate', { url: BASE + '/login' })
await waitFor(`!!document.querySelector('input[type=email]')`)
const setV = (sel, v) => ev(`(()=>{const el=document.querySelector('${sel}');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,'${v}');el.dispatchEvent(new Event('input',{bubbles:true}));return 1})()`)
await setV('input[type=email]', 'alice@e2e.test'); await setV('input[type=password]', 'e2e-password-1')
await ev(`[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Log in').click()`)
await waitFor(`location.pathname === '/home'`, 40000)
await sleep(3000)

const ONLY = process.env.ONLY ? process.env.ONLY.split(',') : null // e.g. ONLY=story
async function capture(name, route, ready, after) {
  if (ONLY && !ONLY.includes(name)) return
  await send('Page.navigate', { url: BASE + route })
  await sleep(1200)
  let ok = await waitFor(ready, 30000)
  if (!ok) { await send('Page.navigate', { url: BASE + route }); ok = await waitFor(ready, 30000) }
  if (after) await after()
  await sleep(1800)
  const r = await send('Page.captureScreenshot', { format: 'webp', quality: 84 })
  fs.writeFileSync(path.join(OUT, `${name}.webp`), Buffer.from(r.result.data, 'base64'))
  console.log(ok ? 'saved' : 'saved (NOT READY)', name)
}

await capture('home', '/home', text('/hackathon/i') + ' && ' + text('/Priya/'))
await capture('chat', '/messages/alice_priya', text('/library at 5/'))
await capture('notifications', '/notifications', text('/liked your post/'))
await capture('profile', '/profile', text('/Robotics club lead/'))
await capture('community', '/community/robotics', text('/Robotics Club/'))
await capture('post', '/post/show-1', text('/Congrats!/'))
await capture('story', '/home', text('/Priya/'), async () => {
  await ev(`(() => { const b = [...document.querySelectorAll('button,[role=button]')].find((x) => /Priya/.test(x.textContent + (x.getAttribute('aria-label') || ''))); b && b.click(); return 1 })()`)
  // The private-media proxy can be slow on its first request: wait, then reopen once if needed.
  const img = `[...document.images].some(i => i.complete && i.naturalWidth > 200 && /mediaProxy|X-Goog-Signature/.test(i.src))`
  if (!(await waitFor(img, 45000))) { await send('Page.navigate', { url: BASE + '/home' }); await waitFor(text('/Priya/'), 30000); await ev(`(() => { const b = [...document.querySelectorAll('button,[role=button]')].find((x) => /Priya/.test(x.textContent + (x.getAttribute('aria-label') || ''))); b && b.click(); return 1 })()`); await waitFor(img, 45000) }
  await sleep(600)
  // Pause the story so the progress bar isn't mid-transition.
})
await send('Browser.grantPermissions', { origin: BASE, permissions: ['geolocation'] })
await send('Emulation.setGeolocationOverride', { latitude: 19.2111, longitude: 72.8734, accuracy: 10 })
await capture('radar', '/radar', `/Within 50m|~\\d+m away/.test(document.body.innerText)`)
await scheme('dark')
await capture('home-dark', '/home', text('/hackathon/i'))
await capture('chat-dark', '/messages/alice_priya', text('/library at 5/'))
await scheme('light')
ws.close()
await app.delete()
process.exit(0)
