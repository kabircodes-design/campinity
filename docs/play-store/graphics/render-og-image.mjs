// Renders public/og-image.jpg (1200x630) for link previews, from the brand
// assets and a real app screen. Headless Chrome on CDP port 9340.
// Usage (repo root): node docs/play-store/graphics/render-og-image.mjs
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const asset = (f) => pathToFileURL(path.resolve('public', f)).href
const targets = await (await fetch('http://127.0.0.1:9340/json')).json()
const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl)
await new Promise((r) => (ws.onopen = r))
let id = 0
const pending = new Map()
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id) } }
const send = (method, params = {}) => new Promise((res) => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })) })
await send('Page.enable')
const html = `<!doctype html><html><head><style>
*{margin:0;padding:0;box-sizing:border-box}html,body{width:1200px;height:630px;overflow:hidden;font-family:'Segoe UI',Inter,system-ui,sans-serif}
body{background:radial-gradient(70% 90% at 82% 30%,rgba(37,99,235,.35),rgba(37,99,235,0) 70%),radial-gradient(50% 60% at 0% 100%,rgba(34,211,238,.14),rgba(34,211,238,0) 70%),#05070d;color:#fff;position:relative}
.grid{position:absolute;inset:0;opacity:.4;background-image:linear-gradient(rgba(255,255,255,.035) 1px,transparent 1px),linear-gradient(90deg,rgba(255,255,255,.035) 1px,transparent 1px);background-size:56px 56px;-webkit-mask-image:radial-gradient(70% 70% at 70% 40%,#000 30%,transparent 80%)}
.text{position:absolute;left:80px;top:150px;width:640px}
.brand{display:flex;align-items:center;gap:14px}.brand img:first-child{width:46px}.brand img:last-child{height:26px}
h1{margin-top:44px;font-size:70px;font-weight:800;letter-spacing:-.045em;line-height:.98}
h1 span{display:block}.a{background:linear-gradient(180deg,#fff 30%,#9fb4d6);-webkit-background-clip:text;color:transparent}.b{background:linear-gradient(100deg,#7cb7ff,#5fe3f5);-webkit-background-clip:text;color:transparent;padding-bottom:6px}
p{margin-top:26px;font-size:24px;color:#a9b3c7}
.stage{position:absolute;right:70px;top:60px;width:300px;perspective:1600px}
.phone{border-radius:40px;padding:11px;background:linear-gradient(145deg,#2a3142,#10141f 38%,#0a0d16 62%,#222a3a);box-shadow:inset 0 0 0 1px rgba(255,255,255,.1),0 50px 100px -30px rgba(0,0,0,.85),0 30px 60px -30px rgba(37,99,235,.5);transform:rotateY(-14deg) rotateX(6deg)}
.phone img{display:block;width:100%;border-radius:30px}
</style></head><body><div class="grid"></div>
<div class="text"><div class="brand"><img src="${asset('logo-light.png')}"><img src="${asset('wordmark-dark.png')}"></div>
<h1><span class="a">Find Your Campus.</span><span class="b">Find Your People.</span></h1>
<p>The social space for verified college students.</p></div>
<div class="stage"><div class="phone"><img src="${asset('marketing/screens/home-dark.webp')}"></div></div>
</body></html>`
const file = path.resolve('docs/play-store/graphics/og.tmp.html')
fs.writeFileSync(file, html)
await send('Emulation.setDeviceMetricsOverride', { width: 1200, height: 630, deviceScaleFactor: 1, mobile: false })
await send('Page.navigate', { url: pathToFileURL(file).href })
await new Promise((r) => setTimeout(r, 2500))
const r = await send('Page.captureScreenshot', { format: 'jpeg', quality: 88, clip: { x: 0, y: 0, width: 1200, height: 630, scale: 1 } })
fs.writeFileSync(path.resolve('public/og-image.jpg'), Buffer.from(r.result.data, 'base64'))
fs.unlinkSync(file)
console.log('saved public/og-image.jpg')
ws.close()
