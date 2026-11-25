import { useEffect, useRef } from 'react'

/**
 * A 3D "campus constellation": students as points on a slowly turning
 * sphere, campuses as brighter hubs, connections as arcs with a travelling
 * pulse. Real perspective projection on a 2D canvas (no WebGL, no 3D
 * library — ~5 KB instead of a 150 KB+ engine), so it runs smoothly on
 * phones and never fails for lack of WebGL.
 *
 * - prefers-reduced-motion: one still frame, no animation.
 * - Pauses when scrolled out of view or the tab is hidden.
 * - Device-pixel ratio capped at 2; fewer points on small screens.
 * - Pointer movement tilts the sphere slightly (desktop only).
 */
const TAU = Math.PI * 2

function fibonacciSphere(n) {
  const pts = []
  const golden = Math.PI * (3 - Math.sqrt(5))
  for (let i = 0; i < n; i++) {
    const y = 1 - (i / (n - 1)) * 2
    const r = Math.sqrt(1 - y * y)
    const t = golden * i
    pts.push([Math.cos(t) * r, y, Math.sin(t) * r])
  }
  return pts
}

// Deterministic pseudo-random so the composition is identical every load.
function rng(seed) {
  let s = seed
  return () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646
}

function slerp(a, b, t) {
  const dot = Math.min(1, Math.max(-1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]))
  const om = Math.acos(dot)
  if (om < 1e-4) return a
  const s = Math.sin(om)
  const k1 = Math.sin((1 - t) * om) / s
  const k2 = Math.sin(t * om) / s
  return [a[0] * k1 + b[0] * k2, a[1] * k1 + b[1] * k2, a[2] * k1 + b[2] * k2]
}

export default function CampusConstellation({ className = '' }) {
  const canvasRef = useRef(null)

  useEffect(() => {
    const canvas = canvasRef.current
    const ctx = canvas && canvas.getContext && canvas.getContext('2d')
    if (!ctx) return undefined

    const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const small = window.innerWidth < 640
    const rand = rng(7)
    const points = fibonacciSphere(small ? 240 : 420).map((p) => ({ p, size: 0.6 + rand() * 0.9 }))
    const hubs = Array.from({ length: small ? 7 : 10 }, () => points[Math.floor(rand() * points.length)].p)
    const arcs = []
    for (let i = 0; i < hubs.length; i++) {
      for (let j = i + 1; j < hubs.length; j++) {
        if (rand() < 0.32) arcs.push({ a: hubs[i], b: hubs[j], phase: rand(), speed: 0.08 + rand() * 0.1 })
      }
    }

    let width = 0
    let height = 0
    let dpr = 1
    const resize = () => {
      const rect = canvas.getBoundingClientRect()
      dpr = Math.min(window.devicePixelRatio || 1, 2)
      width = rect.width
      height = rect.height
      canvas.width = Math.max(1, Math.round(width * dpr))
      canvas.height = Math.max(1, Math.round(height * dpr))
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }
    resize()

    let rotY = 0.6
    let tiltX = -0.32
    let targetTilt = -0.32
    let targetYawOffset = 0
    let yawOffset = 0

    const project = (v, radius) => {
      // rotate around Y (spin) then X (tilt)
      const cy = Math.cos(rotY + yawOffset)
      const sy = Math.sin(rotY + yawOffset)
      const x1 = v[0] * cy - v[2] * sy
      const z1 = v[0] * sy + v[2] * cy
      const cx = Math.cos(tiltX)
      const sx = Math.sin(tiltX)
      const y2 = v[1] * cx - z1 * sx
      const z2 = v[1] * sx + z1 * cx
      const persp = 2.6 / (2.6 - z2) // camera at z = 2.6
      return { x: width / 2 + x1 * radius * persp, y: height / 2 + y2 * radius * persp, z: z2, s: persp }
    }

    const draw = (time) => {
      ctx.clearRect(0, 0, width, height)
      const radius = Math.min(width, height) * 0.36

      // Soft atmosphere behind the sphere (one quiet glow, not neon).
      const glow = ctx.createRadialGradient(width / 2, height / 2, radius * 0.2, width / 2, height / 2, radius * 1.45)
      glow.addColorStop(0, 'rgba(37, 99, 235, 0.16)')
      glow.addColorStop(0.6, 'rgba(14, 116, 144, 0.06)')
      glow.addColorStop(1, 'rgba(5, 7, 13, 0)')
      ctx.fillStyle = glow
      ctx.fillRect(0, 0, width, height)

      // Equator + meridian rings for structure.
      ctx.lineWidth = 1
      for (const ring of [0, 1]) {
        ctx.beginPath()
        for (let k = 0; k <= 96; k++) {
          const a = (k / 96) * TAU
          const v = ring === 0 ? [Math.cos(a), 0, Math.sin(a)] : [0, Math.cos(a), Math.sin(a)]
          const q = project(v, radius)
          if (k === 0) ctx.moveTo(q.x, q.y)
          else ctx.lineTo(q.x, q.y)
        }
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.10)'
        ctx.stroke()
      }

      // Points, back to front.
      const projected = points.map(({ p, size }) => ({ q: project(p, radius), size }))
      projected.sort((m, n) => m.q.z - n.q.z)
      for (const { q, size } of projected) {
        const front = (q.z + 1) / 2 // 0 back .. 1 front
        const alpha = 0.12 + front * 0.7
        ctx.fillStyle = `rgba(${Math.round(150 + front * 80)}, ${Math.round(190 + front * 50)}, 255, ${alpha})`
        ctx.beginPath()
        ctx.arc(q.x, q.y, size * q.s * (small ? 1.1 : 1.25), 0, TAU)
        ctx.fill()
      }

      // Arcs between campuses (lifted off the surface), with a pulse.
      for (const arc of arcs) {
        const steps = 40
        let prev = null
        for (let k = 0; k <= steps; k++) {
          const t = k / steps
          const v = slerp(arc.a, arc.b, t)
          const lift = 1 + Math.sin(t * Math.PI) * 0.22
          const q = project([v[0] * lift, v[1] * lift, v[2] * lift], radius)
          if (prev) {
            const front = ((q.z + prev.z) / 2 + 1) / 2
            ctx.strokeStyle = `rgba(56, 189, 248, ${0.05 + front * 0.28})`
            ctx.lineWidth = 1
            ctx.beginPath()
            ctx.moveTo(prev.x, prev.y)
            ctx.lineTo(q.x, q.y)
            ctx.stroke()
          }
          prev = q
        }
        const t = (arc.phase + (time / 1000) * arc.speed) % 1
        const v = slerp(arc.a, arc.b, t)
        const lift = 1 + Math.sin(t * Math.PI) * 0.22
        const q = project([v[0] * lift, v[1] * lift, v[2] * lift], radius)
        const front = (q.z + 1) / 2
        ctx.fillStyle = `rgba(165, 243, 252, ${0.25 + front * 0.75})`
        ctx.beginPath()
        ctx.arc(q.x, q.y, 1.8 * q.s, 0, TAU)
        ctx.fill()
      }

      // Campus hubs.
      for (const h of hubs) {
        const q = project(h, radius)
        const front = (q.z + 1) / 2
        const r = (small ? 3 : 3.6) * q.s
        const halo = ctx.createRadialGradient(q.x, q.y, 0, q.x, q.y, r * 5)
        halo.addColorStop(0, `rgba(96, 165, 250, ${0.18 + front * 0.32})`)
        halo.addColorStop(1, 'rgba(96, 165, 250, 0)')
        ctx.fillStyle = halo
        ctx.beginPath()
        ctx.arc(q.x, q.y, r * 5, 0, TAU)
        ctx.fill()
        ctx.fillStyle = `rgba(255, 255, 255, ${0.35 + front * 0.65})`
        ctx.beginPath()
        ctx.arc(q.x, q.y, r, 0, TAU)
        ctx.fill()
      }
    }

    let raf = 0
    let last = performance.now()
    let visible = true
    const loop = (now) => {
      const dt = Math.min(64, now - last) / 1000
      last = now
      rotY += dt * 0.07
      tiltX += (targetTilt - tiltX) * Math.min(1, dt * 3)
      yawOffset += (targetYawOffset - yawOffset) * Math.min(1, dt * 3)
      draw(now)
      raf = requestAnimationFrame(loop)
    }
    const start = () => {
      if (reduced || raf || !visible || document.hidden) return
      last = performance.now()
      raf = requestAnimationFrame(loop)
    }
    const stop = () => {
      cancelAnimationFrame(raf)
      raf = 0
    }

    draw(0)
    if (reduced) {
      const ro = new ResizeObserver(() => { resize(); draw(0) })
      ro.observe(canvas)
      return () => ro.disconnect()
    }

    const io = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting
      if (visible) start()
      else stop()
    })
    io.observe(canvas)
    const onVisibility = () => (document.hidden ? stop() : start())
    document.addEventListener('visibilitychange', onVisibility)
    const ro = new ResizeObserver(() => resize())
    ro.observe(canvas)
    const finePointer = window.matchMedia && window.matchMedia('(pointer: fine)').matches
    const onPointer = (e) => {
      const nx = e.clientX / window.innerWidth - 0.5
      const ny = e.clientY / window.innerHeight - 0.5
      targetYawOffset = nx * 0.5
      targetTilt = -0.32 + ny * 0.3
    }
    if (finePointer) window.addEventListener('pointermove', onPointer, { passive: true })
    start()

    return () => {
      stop()
      io.disconnect()
      ro.disconnect()
      document.removeEventListener('visibilitychange', onVisibility)
      if (finePointer) window.removeEventListener('pointermove', onPointer)
    }
  }, [])

  return <canvas ref={canvasRef} className={className} aria-hidden="true" />
}
