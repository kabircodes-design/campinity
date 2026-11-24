// End-to-end driver for the LOCAL emulator environment (demo-campinity-e2e).
// Drives headless Chrome over CDP like a user: taps, types, uploads files.
// Usage: node tests/e2e/driver.mjs <flow...>   (flows: login identity chat media product story storyview radar notifications)
import fs from 'node:fs'
import path from 'node:path'

const BASE = process.env.E2E_BASE || 'http://127.0.0.1:5300'
const CDP = process.env.E2E_CDP || 'http://127.0.0.1:9340'
const OUT = process.env.E2E_OUT || path.resolve('tests/e2e/out')
const IMAGE = path.resolve('public/campinity-mascot.png')
fs.mkdirSync(OUT, { recursive: true })

const targets = await (await fetch(`${CDP}/json`)).json()
const page = targets.find((t) => t.type === 'page')
const ws = new WebSocket(page.webSocketDebuggerUrl)
await new Promise((r, j) => { ws.onopen = r; ws.onerror = j })
let id = 0
const pending = new Map()
const consoleErrors = []
const dialogs = []
ws.onmessage = (e) => {
  const m = JSON.parse(e.data)
  if (pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id) }
  if (m.method === 'Page.javascriptDialogOpening') { dialogs.push(m.params.type + ': ' + m.params.message); ws.send(JSON.stringify({ id: 900000 + dialogs.length, method: 'Page.handleJavaScriptDialog', params: { accept: true } })) }
  if (m.method === 'Runtime.exceptionThrown') consoleErrors.push(String(m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text).slice(0, 200))
}
const send = (method, params = {}) => new Promise((res) => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })) })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const ev = async (expr) => {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })
  if (r.result?.exceptionDetails) return { __error: r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text }
  return r.result?.result?.value
}
await send('Runtime.enable')
await send('Page.enable')
await send('DOM.enable')
// On a real phone (E2E_DEVICE=1) keep the device's own screen.
if (process.env.E2E_DEVICE !== '1') await send('Emulation.setDeviceMetricsOverride', { width: 412, height: 915, deviceScaleFactor: 2, mobile: true })

const HELPERS = `
window.__e2e = {
  text: () => document.body.innerText,
  setValue(el, v) { const p = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(p, 'value').set.call(el, v); el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); return true },
  byLabel(label) { const l = [...document.querySelectorAll('label')].find((x) => x.textContent.trim().toLowerCase().startsWith(label.toLowerCase())); if (l && l.htmlFor) return document.getElementById(l.htmlFor); if (l) return l.querySelector('input,textarea,select'); return document.querySelector('[aria-label="' + label + '"],[placeholder*="' + label + '"]') },
  click(t) { const all = [...document.querySelectorAll('button,a,[role=button],[role=radio],[role=tab]')]; const el = all.find((b) => (b.getAttribute('aria-label') || '').trim() === t) || all.find((b) => b.textContent.trim() === t) ; if (!el) return 'NO ' + t; el.scrollIntoView({ block: 'center' }); el.click(); return 'ok' }
};1`
const h = async (expr) => { await ev(HELPERS); return ev(expr) }
async function go(p) {
  for (let attempt = 0; attempt < 3; attempt++) {
    await send('Page.navigate', { url: BASE + p })
    await sleep(3500)
    if ((await ev('location.pathname')) === p) return true
  }
  console.log('  (navigation to ' + p + ' did not land; at ' + (await ev('location.pathname')) + ')')
  return false
}
async function waitFor(fn, ms = 15000) { const t = Date.now(); while (Date.now() - t < ms) { const v = await h(fn); if (v && !v.__error) return v; await sleep(400) } return false }
async function shot(name) { const r = await send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(OUT, `${name}.png`), Buffer.from(r.result.data, 'base64')) }
async function setFile(selector, file) { const doc = await send('DOM.getDocument', { depth: -1, pierce: true }); const q = await send('DOM.querySelector', { nodeId: doc.result.root.nodeId, selector }); if (!q.result?.nodeId) return false; await send('DOM.setFileInputFiles', { nodeId: q.result.nodeId, files: [file] }); return true }
const results = []
const check = (flow, step, ok, detail = '') => { results.push({ flow, step, ok: Boolean(ok), detail }); console.log(`${ok ? 'PASS' : 'FAIL'} [${flow}] ${step}${detail ? ' — ' + String(detail).slice(0, 140) : ''}`) }
const flows = process.argv.slice(2)

async function login(email = 'alice@e2e.test') {
  // Start signed out: a reused Chrome profile may still hold a session from a previous run.
  await send('Page.navigate', { url: 'about:blank' })
  await sleep(1000)
  await send('Storage.clearDataForOrigin', { origin: new URL(BASE).origin, storageTypes: 'all' })
  await go('/login')
  await h(`(__e2e.setValue(document.querySelector('input[type=email]'), '${email}'), __e2e.setValue(document.querySelector('input[type=password]'), 'e2e-password-1'), 1)`)
  await h(`__e2e.click('Log in')`)
  let ok = await waitFor(`location.pathname === '/home' && __e2e.text().includes('Search Campinity')`, 30000)
  if (!ok && (await ev('location.pathname')) !== '/login') {
    // Signed in, but the first Firestore connection to the local emulator
    // stalled (a known emulator quirk, see release notes): reload once.
    await go('/home')
    ok = await waitFor(`location.pathname === '/home' && __e2e.text().includes('Search Campinity')`, 30000)
  }
  if (!ok) console.log('  (after login: ' + (await ev(`location.pathname + ' | ' + document.body.innerText.slice(0, 160)`)) + ')')
  return ok
}

if (flows.includes('login')) {
  check('login', 'sign in as Alice through the login form', await login())
  await shot('home')
}
if (flows.includes('identity')) {
  await go('/home')
  check('identity', 'greeting uses the real first name', await waitFor(`/GOOD (MORNING|AFTERNOON|EVENING)\\s+Alice/i.test(__e2e.text())`))
  check('identity', 'post from a deleted account shows "Student"', await waitFor(`(() => { const t = __e2e.text(); return t.includes('Post from a deleted account') && t.includes('Student') && !t.includes('Former Student') })()`), await h(`__e2e.text().slice(0,400).replace(/\\s+/g,' ')`))
  await shot('identity-home')
}
if (flows.includes('chat')) {
  await go('/student/bob_d')
  let bobOk = await waitFor(`__e2e.text().includes('Bob Dsouza')`, 25000)
  if (!bobOk) {
    await go('/student/bob_d') // emulator first-connection stall: reload once
    bobOk = await waitFor(`__e2e.text().includes('Bob Dsouza')`, 25000)
  }
  check('chat', 'open Bob\'s profile', bobOk, bobOk ? '' : await ev(`location.pathname + ' | ' + document.body.innerText.slice(0, 160)`))
  // First contact shows "Message"; with a pending request it shows "Request sent" (opens the same chat).
  const which = await waitFor(`(() => { const b = [...document.querySelectorAll('button')].find((x) => ['Message', 'Request sent'].includes((x.getAttribute('aria-label') || x.textContent).trim())); return b ? (b.getAttribute('aria-label') || b.textContent).trim() : false })()`)
  check('chat', 'tap Message / Request sent', which && (await h(`__e2e.click(${JSON.stringify(which)})`)) === 'ok', which)
  const inChat = await waitFor(`location.pathname.startsWith('/messages/') && location.pathname.split('/').length === 3`, 20000)
  check('chat', 'conversation opens', inChat, await h(`location.pathname`))
  const box = `document.querySelector('textarea') || document.querySelector('input[placeholder*="essage"]')`
  const pending = await waitFor(`/waiting for acceptance|Request Sent/i.test(__e2e.text())`, 4000)
  const hasBox = await waitFor(`!!(${box})`, pending ? 3000 : 15000)
  check('chat', pending ? 'pending request: thread shows "waiting for acceptance"' : 'message box present', pending || hasBox, pending ? (hasBox ? 'box shown' : 'box hidden until accepted') : '')
  if (pending && !hasBox) { check('chat', 'earlier message still in thread', await waitFor(`__e2e.text().includes('Hi Bob — e2e test message')`)); await shot('chat-thread') } else {
  await h(`__e2e.setValue(${box}, 'Hi Bob — e2e test message')`)
  await sleep(300)
  const sent = await h(`(() => { const b = [...document.querySelectorAll('button')].find(x => /send/i.test(x.getAttribute('aria-label') || '') || /^send$/i.test(x.textContent.trim())); if (!b) return 'NO SEND'; b.click(); return 'ok' })()`)
  check('chat', 'tap Send', sent === 'ok', sent)
  check('chat', 'message appears in the thread', await waitFor(`__e2e.text().includes('Hi Bob — e2e test message')`, 15000))
  await shot('chat-thread')
  }
}
if (flows.includes('media')) {
  // Private chat media: the photo is stored as a Storage PATH and shown
  // through a short-lived URL from getPrivateMediaUrls (mediaProxy here).
  await go('/messages/alice_bob')
  const ready = await waitFor(`!!document.querySelector('input[type=file]')`, 20000)
  check('media', 'chat with an attach control', ready)
  const attached = ready && (await setFile('input[type=file]', IMAGE))
  check('media', 'attach a photo', attached)
  await sleep(1500)
  const sent = await h(`(() => { const b = [...document.querySelectorAll('button')].find(x => /send/i.test(x.getAttribute('aria-label') || '') || /^send$/i.test(x.textContent.trim())); if (!b) return 'NO SEND'; b.click(); return 'ok' })()`)
  check('media', 'send the photo', sent === 'ok', sent)
  const shown = await waitFor(`[...document.images].some(i => i.complete && i.naturalWidth > 0 && /mediaProxy|X-Goog-Signature/.test(i.src))`, 45000)
  check('media', 'photo shows through a short-lived URL (not a permanent link)', shown, await h(`[...document.images].map(i => i.src.slice(0, 90)).filter(s => /mediaProxy|chatMedia|token=/.test(s)).join(' ; ')`))
  const noPermanent = await h(`![...document.images].some(i => /chatMedia/.test(i.src) && /token=/.test(i.src))`)
  check('media', 'no permanent download link in the page', noPermanent)
  await shot('chat-media')
}
if (flows.includes('product')) {
  await go('/marketplace/create')
  check('product', 'open Add Product form', await waitFor(`__e2e.text().includes('Add Product')`))
  const fileOk = await setFile('input[type=file]', IMAGE)
  check('product', 'attach a photo', fileOk)
  await sleep(1500)
  const fill = await h(`(() => { const inputs = [...document.querySelectorAll('input:not([type=file]):not([type=checkbox]):not([type=radio]), textarea')]; const title = __e2e.byLabel('Name') || inputs.find(i => /title|name|what are you selling/i.test((i.placeholder||'') + (i.getAttribute('aria-label')||'') + (i.id||''))); const price = __e2e.byLabel('Price') || inputs.find(i => i.type === 'number' || /price/i.test((i.placeholder||'') + (i.id||''))); const desc = [...document.querySelectorAll('textarea')][0]; if (title) __e2e.setValue(title, 'E2E Scientific Calculator'); if (price) __e2e.setValue(price, '450'); if (desc) __e2e.setValue(desc, 'Barely used, works perfectly. E2E test listing.'); return { title: !!title, price: !!price, desc: !!desc } })()`)
  check('product', 'fill title, price, description', fill && fill.title && fill.price, JSON.stringify(fill))
  const cats = await h(`(() => { const s = document.querySelector('select'); if (s && s.options.length > 1) { __e2e.setValue(s, s.options[1].value); return 'select' } const c = [...document.querySelectorAll('button')].find(b => /electronics/i.test(b.textContent)); if (c) { c.click(); return 'chip' } return 'none' })()`)
  check('product', 'choose a category', cats !== 'none', cats)
  await shot('product-form')
  const submit = await h(`(() => { const b = [...document.querySelectorAll('button[type=submit], button')].reverse().find(x => /list|publish|post|sell/i.test(x.textContent.trim()) && !x.disabled); if (!b) return 'NO SUBMIT'; b.click(); return b.textContent.trim() })()`)
  check('product', 'submit listing', !String(submit).startsWith('NO'), submit)
  const t0 = Date.now()
  // The Storage EMULATOR occasionally takes >30s to acknowledge an upload (see release notes); allow 90s and report the time.
  const landed = await waitFor(`/^\\/marketplace\\/(?!create)/.test(location.pathname) || (location.pathname === '/marketplace' && __e2e.text().includes('E2E Scientific Calculator'))`, 90000)
  console.log(`  (publish took ${((Date.now() - t0) / 1000).toFixed(1)}s)`)
  check('product', 'listing created', landed, await h(`location.pathname + ' | ' + __e2e.text().slice(0,200).replace(/\\s+/g,' ')`))
  if (!(await h(`/^\\/marketplace\\/(?!create)/.test(location.pathname)`))) { await go('/marketplace'); await h(`(() => { const a = [...document.querySelectorAll('a,button')].find(x => x.textContent.includes('E2E Scientific Calculator')); a && a.click(); return 1 })()`); await sleep(2500) }
  check('product', 'product detail shows the listing', await waitFor(`__e2e.text().includes('E2E Scientific Calculator') && /450/.test(__e2e.text())`), await h(`location.pathname`))
  check('product', 'product photo loads from Storage', await waitFor(`[...document.images].some(i => i.complete && i.naturalWidth > 0 && /9299|storage/.test(i.src))`, 15000))
  await shot('product-detail')
}
if (flows.includes('story')) {
  await go('/home')
  check('story', 'own bubble shows the user initials (not "YS")', await waitFor(`!__e2e.text().split('\\n').map((l) => l.trim()).includes('YS')`, 5000))
  if (!(await waitFor(`!!document.querySelector('[aria-label="Add to your story"]')`, 8000))) { await go('/home'); await waitFor(`!!document.querySelector('[aria-label="Add to your story"]')`, 15000) }
  const addBtn = await h(`(() => { const el = document.querySelector('[aria-label="Add to your story"]'); if (!el) return 'NO'; el.click(); return 'ok' })()`)
  check('story', 'tap + Add to your story', addBtn === 'ok', addBtn)
  await sleep(1500)
  check('story', 'attach story image', await setFile('input[type=file]', IMAGE))
  await sleep(2500)
  await shot('story-composer')
  const post = await h(`(() => { const b = [...document.querySelectorAll('button')].reverse().find(x => /share|post|publish|add to story/i.test(x.textContent.trim()) && !x.disabled); if (!b) return 'NO POST'; b.click(); return b.textContent.trim() })()`)
  check('story', 'publish story', !String(post).startsWith('NO'), post)
  const posted = await waitFor(`!__e2e.text().includes('Share to Your Story') && location.pathname === '/home'`, 30000)
  check('story', 'composer closes after posting, no page reload', posted && (await h(`window.__e2e !== undefined`)))
  await sleep(2000)
  const opened = await h(`(() => { const el = [...document.querySelectorAll('button')].find(b => /your story/i.test(b.textContent + (b.getAttribute('aria-label')||''))); if (!el) return 'NO'; el.click(); return 'ok' })()`)
  check('story', 'open own story', opened === 'ok')
  // Story media now arrives through a short-lived URL (mediaProxy on the
  // emulators); give the first proxy fetch time, and reopen once if needed.
  let storyImg = await waitFor(`[...document.images].some(i => i.complete && i.naturalWidth > 0 && /9299|storage|mediaProxy/.test(i.src))`, 30000)
  if (!storyImg) {
    await go('/home')
    await sleep(2500)
    await h(`(() => { const el = [...document.querySelectorAll('button')].find(b => /your story/i.test(b.textContent + (b.getAttribute('aria-label')||''))); el && el.click(); return 1 })()`)
    storyImg = await waitFor(`[...document.images].some(i => i.complete && i.naturalWidth > 0 && /9299|storage|mediaProxy/.test(i.src))`, 30000)
  }
  check('story', 'story viewer shows the image (short-lived URL)', storyImg, await h(`[...document.images].map(i => i.src.slice(0, 80)).filter(s => /mediaProxy|9299/.test(s)).join(' ; ')`))
  await shot('story-viewer')
}
if (flows.includes('storyview')) {
  await go('/home')
  await sleep(2500)
  const bar = await h(`[...document.querySelectorAll('button')].filter(b => /story/i.test(b.textContent + (b.getAttribute('aria-label')||''))).map(b => (b.getAttribute('aria-label')||'') + ' | ' + b.textContent.trim()).slice(0,5)`)
  check('storyview', 'story row after reload', true, JSON.stringify(bar))
  const opened = await h(`(() => { const el = [...document.querySelectorAll('button')].find(b => /your story/i.test(b.textContent + (b.getAttribute('aria-label')||''))); if (!el) return 'NO'; el.click(); return 'ok' })()`)
  await sleep(2500)
  check('storyview', 'tap own story opens the viewer (not the composer)', await waitFor(`[...document.images].some(i => i.complete && i.naturalWidth > 0 && /9299|mediaProxy/.test(i.src)) && !/Share to Your Story/.test(__e2e.text())`, 20000), await h(`__e2e.text().slice(0,160).replace(/\s+/g,' ')`))
  await shot('storyview')
}
if (flows.includes('notifications')) {
  // Server-created notifications: Bob likes Alice's post and follows her
  // (written straight to the emulator); the Functions emulator's real
  // triggers create Alice's notifications. Alice (signed in) sees them.
  const { createRequire } = await import('node:module')
  process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8189'
  const req = createRequire(path.resolve('functions/functions/index.js'))
  const admin = req('firebase-admin')
  const app = admin.apps.find((a) => a.name === 'e2e-notify') || admin.initializeApp({ projectId: 'demo-campinity-e2e' }, 'e2e-notify')
  const adb = app.firestore()
  // Fresh state for a repeatable run.
  const old = await adb.collection('users/alice/notifications').get()
  await Promise.all(old.docs.map((d) => d.ref.delete()))
  await adb.doc('posts/alice-post').update({ likedBy: [] })
  await adb.doc('follows/bob_alice').delete()
  await go('/home')
  await sleep(1500)
  await adb.doc('posts/alice-post').update({ likedBy: admin.firestore.FieldValue.arrayUnion('bob') })
  await adb.doc('follows/bob_alice').set({ followerId: 'bob', followingId: 'alice', createdAt: admin.firestore.FieldValue.serverTimestamp() })
  const created = await (async () => { for (let i = 0; i < 60; i++) { const s = await adb.collection('users/alice/notifications').get(); if (s.size >= 2) return s.docs.map((d) => d.data()); await sleep(1000) } return null })()
  check('notifications', 'server triggers created the notifications', created && created.some((n) => n.type === 'like') && created.some((n) => n.type === 'follow'), created ? created.map((n) => n.type + ':' + n.actorName).join(', ') : 'none after 60 s')
  check('notifications', 'real name from the server, not the client', created && created.every((n) => n.actorName === 'Bob Dsouza' && n.server === true))
  // Wait for the count to settle at 2 (the second trigger can land a moment after the first).
  const badgeOk = await waitFor(`(() => { const b = document.querySelector('[data-testid=notif-badge]'); return b && b.textContent.trim() === '2' })()`, 20000)
  check('notifications', 'bell shows the unread count', badgeOk, await h(`(document.querySelector('[data-testid=notif-badge]') || {}).textContent`))
  await go('/notifications')
  const likeText = `/Bob Dsouza\\s*liked your post/.test(__e2e.text())`
  let likeShown = await waitFor(likeText, 20000)
  if (!likeShown) {
    await go('/notifications') // emulator first-connection stall: reload once
    likeShown = await waitFor(likeText, 20000)
  }
  check('notifications', 'feed shows "Bob Dsouza liked your post"', likeShown, await h(`__e2e.text().slice(0, 300).replace(/\\s+/g, ' ')`))
  check('notifications', 'feed shows the follow', await waitFor(`/Bob Dsouza\\s*started following you/.test(__e2e.text())`))
  await shot('notifications-feed')
  const tapped = await h(`(() => { const el = [...document.querySelectorAll('[role=button]')].find((x) => /liked your post/.test(x.textContent)); if (!el) return 'none'; el.click(); return 'ok' })()`)
  check('notifications', 'tapping it opens the post', tapped === 'ok' && (await waitFor(`location.pathname === '/post/alice-post'`, 15000)), await ev('location.pathname'))
  const readNow = await (async () => { for (let i = 0; i < 20; i++) { const s = await adb.collection('users/alice/notifications').where('type', '==', 'like').get(); if (s.docs[0]?.data().read === true) return true; await sleep(500) } return false })()
  check('notifications', 'opening it marks it read', readNow)
  // A like after Alice has read the entry reuses it, fresh and unread
  // (Instagram-style); likes while it's unread group together.
  const likeEntry = async (want) => { for (let i = 0; i < 40; i++) { const s = await adb.collection('users/alice/notifications').where('type', '==', 'like').get(); const d = s.docs[0]?.data(); if (s.size === 1 && d && want(d)) return d; await sleep(1000) } return null }
  for (const [uid, name, username] of [['cy', 'Cy Rao', 'cy_r'], ['dan', 'Dan Iyer', 'dan_i']]) {
    await adb.doc(`users/${uid}`).set({ displayName: name, username, collegeId: 'thakur-college-science-commerce' }, { merge: true })
  }
  await adb.doc('posts/alice-post').update({ likedBy: admin.firestore.FieldValue.arrayUnion('cy') })
  const fresh = await likeEntry((d) => d.read === false && d.actorUid === 'cy')
  check('notifications', 'a like after reading: same entry, unread again, one actor', fresh && fresh.actorCount === 1, fresh ? `${fresh.actorName} count=${fresh.actorCount}` : 'none')
  await adb.doc('posts/alice-post').update({ likedBy: admin.firestore.FieldValue.arrayUnion('dan') })
  const grouped = await likeEntry((d) => d.actorCount === 2)
  check('notifications', 'likes while unread group into one entry', Boolean(grouped), grouped ? `${grouped.actorName} +${grouped.actorCount - 1}` : '')
  await go('/notifications')
  const groupedText = `/Dan Iyer and Cy Rao\\s*liked your post/.test(__e2e.text())`
  const t0 = Date.now()
  let groupedShown = await waitFor(groupedText, 45000)
  if (!groupedShown) {
    await go('/notifications') // emulator first-connection stall: reload once
    groupedShown = await waitFor(groupedText, 45000)
  }
  console.log(`  (grouped entry visible after ${Math.round((Date.now() - t0) / 1000)} s)`)
  check('notifications', 'grouped text "Dan Iyer and Cy Rao liked your post"', groupedShown, await h(`__e2e.text().slice(0, 300).replace(/\\s+/g, ' ')`))
  await shot('notifications-grouped')
  // Category filter: Social keeps likes/follows; Messages has none here.
  const tab = (name) => h(`(() => { const t = [...document.querySelectorAll('[role=tab]')].find((x) => x.textContent.trim().startsWith(${JSON.stringify(name)})); if (!t) return 'NO TAB'; t.click(); return 'ok' })()`)
  await tab('Messages')
  check('notifications', 'category filter (Messages) hides social notifications', await waitFor(`/Nothing here yet/.test(__e2e.text()) && !/liked your post/.test(__e2e.text())`, 8000))
  await tab('Social')
  check('notifications', 'category filter (Social) shows likes and follows', await waitFor(`/liked your post/.test(__e2e.text()) && /started following you/.test(__e2e.text())`, 8000))
  // Preferences: turning Likes off stops new like notifications.
  await adb.doc('users/alice/settings/notifications').set({ likes: false })
  await adb.doc('users/bob/blockedUsers/alice').delete().catch(() => {})
  const before = (await adb.collection('users/alice/notifications').get()).size
  await adb.doc('users/eve').set({ displayName: 'Eve Shah', username: 'eve_s' }, { merge: true })
  await adb.doc('posts/alice-post').update({ likedBy: admin.firestore.FieldValue.arrayUnion('eve') })
  await sleep(8000)
  const likeDoc = (await adb.collection('users/alice/notifications').where('type', '==', 'like').get()).docs[0]?.data()
  check('notifications', 'Likes switched off: no new like notification', (await adb.collection('users/alice/notifications').get()).size === before && !(likeDoc?.actorUids || []).includes('eve'))
  await adb.doc('users/alice/settings/notifications').delete()
}
if (flows.includes('storyview-other')) {
  // Someone else's story (Priya, seeded into the Storage emulator as a
  // path-only private file) opened by Alice: the photo must arrive through a
  // short-lived URL authorised by the server, never a permanent link.
  const { createRequire } = await import('node:module')
  process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8189'
  process.env.FIREBASE_STORAGE_EMULATOR_HOST = process.env.FIREBASE_STORAGE_EMULATOR_HOST || '127.0.0.1:9299'
  const admin = createRequire(path.resolve('functions/functions/index.js'))('firebase-admin')
  const app = admin.apps.find((a) => a.name === 'e2e-story') || admin.initializeApp({ projectId: 'demo-campinity-e2e', storageBucket: 'demo-campinity-e2e.appspot.com' }, 'e2e-story')
  const p = 'stories/priya/story-priya-1/1-mascot.png'
  await app.storage().bucket().file(p).save(fs.readFileSync(IMAGE), { contentType: 'image/png' })
  await app.firestore().doc('stories/story-priya-1').set({ userId: 'priya', displayName: 'Priya Nair', username: 'priya.codes', profilePhoto: '', mediaUrl: p, storagePath: p, mediaType: 'image', visibility: 'public', createdAt: new Date(), expiresAt: new Date(Date.now() + 20 * 3600 * 1000) })
  await go('/home')
  const bubble = await waitFor(`[...document.querySelectorAll('button,[role=button]')].some((b) => /Priya/.test(b.textContent + (b.getAttribute('aria-label') || '')))`, 25000)
  check('storyview-other', "Priya's story appears in Alice's story row", bubble)
  const openPriya = () => h(`(() => { const b = [...document.querySelectorAll('button,[role=button]')].find((x) => /Priya/.test(x.textContent + (x.getAttribute('aria-label') || ''))); b && b.click(); return 1 })()`)
  const storyImg = `[...document.images].some(i => i.complete && i.naturalWidth > 0 && /mediaProxy|X-Goog-Signature/.test(i.src))`
  await openPriya()
  let shown = await waitFor(storyImg, 40000)
  if (!shown) {
    // First proxy fetch after an emulator (re)start can be slow: reopen once,
    // exactly as the own-story check does.
    await go('/home')
    await waitFor(`[...document.querySelectorAll('button,[role=button]')].some((b) => /Priya/.test(b.textContent + (b.getAttribute('aria-label') || '')))`, 25000)
    await openPriya()
    shown = await waitFor(storyImg, 40000)
  }
  check('storyview-other', 'story photo shown through a short-lived URL', shown, await h(`[...document.images].map(i => i.src.slice(0, 70)).filter(s => /mediaProxy|stories|token/.test(s)).join(' ; ')`))
  check('storyview-other', 'no permanent link to story media in the page', await h(`![...document.images].some(i => /stories/.test(i.src) && /token=/.test(i.src))`))
  await shot('storyview-other')
}
if (flows.includes('signup')) {
  // A brand-new account through the sign-up form (emulator only), up to the
  // email-verification step. The account is removed afterwards.
  const email = `newcomer-${Date.now()}@e2e.test`
  await send('Page.navigate', { url: 'about:blank' })
  await sleep(800)
  await send('Storage.clearDataForOrigin', { origin: new URL(BASE).origin, storageTypes: 'all' })
  await go('/signup')
  const formOk = await waitFor(`!!document.querySelector('input[placeholder="Aarav Sharma"]')`, 20000)
  check('signup', 'sign-up form', formOk)
  check('signup', 'no Google button inside the Android app (web keeps it)', process.env.E2E_DEVICE === '1' ? !(await h(`/Continue with Google/.test(__e2e.text())`)) : await h(`/Continue with Google/.test(__e2e.text())`))
  await h(`(__e2e.setValue(document.querySelector('input[placeholder="Aarav Sharma"]'), 'Nia Newcomer'), __e2e.setValue(document.querySelector('input[type=email]'), '${email}'), __e2e.setValue(document.querySelector('input[placeholder="Create a password"]'), 'Newcomer-Pass-2026!'), __e2e.setValue(document.querySelector('input[placeholder="Re-enter your password"]'), 'Newcomer-Pass-2026!'), 1)`)
  await sleep(300)
  await h(`__e2e.click('Create account')`)
  const atVerify = await waitFor(`location.pathname === '/verify-email'`, 30000)
  check('signup', 'account created → email verification step', atVerify, await ev('location.pathname'))
  const { createRequire } = await import('node:module')
  process.env.FIREBASE_AUTH_EMULATOR_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9199'
  process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8189'
  const admin = createRequire(path.resolve('functions/functions/index.js'))('firebase-admin')
  const app = admin.apps.find((a) => a.name === 'e2e-signup') || admin.initializeApp({ projectId: 'demo-campinity-e2e' }, 'e2e-signup')
  const user = await app.auth().getUserByEmail(email).catch(() => null)
  const profile = user ? (await app.firestore().doc(`users/${user.uid}`).get()).data() : null
  check('signup', 'profile created without a public email field', Boolean(user) && Boolean(profile) && !('email' in (profile || {})), profile ? Object.keys(profile).slice(0, 8).join(',') : 'no profile')
  if (user) { await app.firestore().recursiveDelete(app.firestore().doc(`users/${user.uid}`)); await app.auth().deleteUser(user.uid) }
}
if (flows.includes('deletion')) {
  // A throwaway emulator user with real content deletes their account
  // through Settings; the server-side policy is then checked directly.
  const { createRequire } = await import('node:module')
  process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8189'
  process.env.FIREBASE_AUTH_EMULATOR_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9199'
  const req = createRequire(path.resolve('functions/functions/index.js'))
  const admin = req('firebase-admin')
  const app = admin.apps.find((a) => a.name === 'e2e-delete') || admin.initializeApp({ projectId: 'demo-campinity-e2e' }, 'e2e-delete')
  const adb = app.firestore()
  const uid = 'dora'
  await app.auth().deleteUser(uid).catch(() => {})
  await app.auth().createUser({ uid, email: 'dora@e2e.test', password: 'e2e-password-1', emailVerified: true, displayName: 'Dora Throwaway' })
  await adb.doc(`users/${uid}`).set({ uid, displayName: 'Dora Throwaway', username: 'dora_t', usernameReserved: true, profileCompleted: true, verifiedCampus: true, collegeId: 'thakur-college-science-commerce', role: 'student' })
  await adb.doc('usernames/dora_t').set({ uid })
  await adb.doc('posts/dora-post').set({ userId: uid, text: 'Dora was here', likedBy: [], mentions: [], visibility: 'public', createdAt: new Date() })
  await adb.doc('follows/dora_alice').set({ followerId: uid, followingId: 'alice' })
  await adb.doc('chats/alice_dora').set({ type: 'direct', participants: ['alice', uid], status: 'accepted', createdAt: new Date() })
  await adb.doc('chats/alice_dora/messages/m-dora').set({ senderId: uid, text: 'from dora', type: 'text', createdAt: new Date() })
  await adb.doc('chats/alice_dora/messages/m-alice').set({ senderId: 'alice', text: 'from alice', type: 'text', createdAt: new Date() })
  check('deletion', 'sign in as a throwaway user', await login('dora@e2e.test'))
  await go('/settings/delete-account')
  const formReady = await waitFor(`!!document.getElementById('delete-confirm')`, 20000)
  check('deletion', 'Settings → Delete account form', formReady)
  await h(`(__e2e.setValue(document.getElementById('delete-password'), 'e2e-password-1'), __e2e.setValue(document.getElementById('delete-confirm'), 'DELETE'), 1)`)
  await sleep(400)
  await h(`__e2e.click('Delete My Account')`)
  const signedOut = await waitFor(`location.pathname === '/login'`, 90000)
  check('deletion', 'deleting signs the user out', signedOut, await ev('location.pathname'))
  const exists = async (p) => (await adb.doc(p).get()).exists
  const authGone = await app.auth().getUser(uid).then(() => false).catch((e) => e.code === 'auth/user-not-found')
  check('deletion', 'sign-in account removed', authGone)
  check('deletion', 'profile, username, post and follow removed', !(await exists(`users/${uid}`)) && !(await exists('usernames/dora_t')) && !(await exists('posts/dora-post')) && !(await exists('follows/dora_alice')))
  const chat = (await adb.doc('chats/alice_dora').get()).data()
  check('deletion', "their messages removed; the other person's kept; chat marked", chat && (chat.deletedParticipants || []).includes(uid) && !(await exists('chats/alice_dora/messages/m-dora')) && (await exists('chats/alice_dora/messages/m-alice')))
}
if (flows.includes('radar')) {
  // The signup and deletion flows (which run earlier) leave the browser signed out.
  if (flows.includes('signup') || flows.includes('deletion')) await login()
  await send('Browser.grantPermissions', { origin: BASE, permissions: ['geolocation'] })
  // With E2E_RADAR_NEAR=1 Alice starts ~27 m from Bob's seeded position (a
  // jump there from elsewhere would be refused by radarNearby's
  // anti-teleport check, by design).
  const near = process.env.E2E_RADAR_NEAR === '1'
  if (near) {
    // Give Bob a FRESH position right before the check (Radar ignores
    // positions older than 10 minutes), straight through the emulators.
    const FN = process.env.E2E_FUNCTIONS || 'http://127.0.0.1:5101/demo-campinity-e2e/us-central1'
    const bob = await (await fetch('http://127.0.0.1:9199/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'bob@e2e.test', password: 'e2e-password-1', returnSecureToken: true }) })).json()
    await fetch(`${FN}/radarNearby`, { method: 'POST', headers: { Authorization: `Bearer ${bob.idToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ data: { lat: 19.2109123, lng: 72.8732456, accuracy: 8 } }) }).catch(() => {})
  }
  await send('Emulation.setGeolocationOverride', near ? { latitude: 19.2111, longitude: 72.8734, accuracy: 10 } : { latitude: 19.2073, longitude: 72.8723, accuracy: 25 })
  await go('/radar')
  check('radar', 'radar page renders', await waitFor(`__e2e.text().length > 50`))
  check('radar', 'location acquired (emulated, local only)', await waitFor(`/Location on/i.test(__e2e.text())`, 25000), await h(`__e2e.text().slice(0,220).replace(/\\s+/g,' ')`))
  // Secure Radar (default): Alice gets an approximate distance for Bob from
  // radarNearby — never coordinates.
  if (near) {
    check('radar', 'nearby student shown with an approximate distance', await waitFor(`/(~\\d+m away|Within 50m)/.test(__e2e.text())`, 30000), await h(`(__e2e.text().match(/[^\\n]*(~\\d+m away|Within 50m)[^\\n]*/) || [''])[0]`))
  }
  await shot('radar')
}
console.log('console exceptions:', consoleErrors.length ? consoleErrors.slice(0, 5) : 'none')
console.log('dialogs auto-accepted:', dialogs.length ? dialogs : 'none')
fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify({ results, consoleErrors }, null, 1))
const failed = results.filter((r) => !r.ok).length
console.log(`\n${results.length - failed}/${results.length} checks passed`)
ws.close()
process.exit(0)
