// Renders the Play Store icon (512x512) and feature graphic (1024x500)
// from the brand assets in public/, using headless Chrome on CDP port 9340.
// Usage (repo root, Chrome running): node docs/play-store/graphics/render-graphics.mjs
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const OUT = path.resolve('docs/play-store/graphics')
const asset = (f) => pathToFileURL(path.resolve('public', f)).href
const targets = await (await fetch('http://127.0.0.1:9340/json')).json()
const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl)
await new Promise((r) => (ws.onopen = r))
let id = 0
const pending = new Map()
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id) } }
const send = (method, params = {}) => new Promise((res) => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })) })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
await send('Page.enable')

async function render(name, width, height, html) {
  const file = path.join(OUT, `${name}.html`)
  fs.writeFileSync(file, html)
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
  await send('Page.navigate', { url: pathToFileURL(file).href })
  await sleep(2500)
  const r = await send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width, height, scale: 1 } })
  fs.writeFileSync(path.join(OUT, `${name}.png`), Buffer.from(r.result.data, 'base64'))
  fs.unlinkSync(file)
  console.log('saved', name, `${width}x${height}`)
}

const base = `*{margin:0;padding:0;box-sizing:border-box}html,body{width:100%;height:100%;overflow:hidden}body{font-family:'Segoe UI',Inter,system-ui,sans-serif}`

// App icon: the launcher icon's design (white tile, Campinity mark), full
// bleed — Google Play applies its own rounded mask.
await render('play-icon-512', 512, 512, `<!doctype html><html><head><style>${base}
body{background:#fff;display:flex;align-items:center;justify-content:center}
img{width:64%;height:auto}</style></head><body><img src="${asset('logo-light.png')}" alt=""></body></html>`)

// Feature graphic: brand blue, mark + wordmark, tagline. No device mock-ups
// or invented features. Key content kept away from the edges (Play may crop).
await render('feature-graphic-1024x500', 1024, 500, `<!doctype html><html><head><style>${base}
body{background:radial-gradient(1100px 520px at 85% 15%,#3b82f6 0%,rgba(59,130,246,0) 60%),radial-gradient(900px 500px at 0% 100%,#06b6d4 0%,rgba(6,182,212,0) 55%),linear-gradient(135deg,#1e3a8a 0%,#1d4ed8 55%,#2563eb 100%);color:#fff;position:relative}
.wrap{position:absolute;inset:0;display:flex;align-items:center;padding:0 88px;gap:44px}
.tile{flex:0 0 auto;width:188px;height:188px;border-radius:44px;background:#fff;display:flex;align-items:center;justify-content:center;box-shadow:0 24px 60px rgba(3,7,30,.35)}
.tile img{width:76%}
.text{display:flex;flex-direction:column;gap:22px}
.word{width:470px;height:auto}
.tag{font-size:40px;font-weight:700;letter-spacing:-.5px;line-height:1.15}
.tag span{display:block}
.sub{font-size:20px;font-weight:500;opacity:.85;letter-spacing:.2px}
.ring{position:absolute;border:2px solid rgba(255,255,255,.12);border-radius:50%}
</style></head><body>
<div class="ring" style="width:520px;height:520px;right:-140px;top:-180px"></div>
<div class="ring" style="width:360px;height:360px;right:-60px;top:-100px"></div>
<div class="wrap">
  <div class="tile"><img src="${asset('logo-light.png')}" alt=""></div>
  <div class="text">
    <img class="word" src="${asset('wordmark-dark.png')}" alt="Campinity">
    <div class="tag"><span>Find Your Campus.</span><span>Find Your People.</span></div>
    <div class="sub">The social space for verified college students</div>
  </div>
</div></body></html>`)
ws.close()
