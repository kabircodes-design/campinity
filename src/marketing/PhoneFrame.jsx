import { useEffect, useRef } from 'react'

/**
 * A phone in 3D space showing a REAL app screenshot. Static rotation comes
 * from props; on devices with a fine pointer it also leans gently toward
 * the cursor. No tilt for prefers-reduced-motion. width/height attributes
 * reserve space, so images never cause layout shift.
 */
export default function PhoneFrame({ src, alt, rotateY = -14, rotateX = 6, className = '', eager = false, interactive = true }) {
  const ref = useRef(null)

  useEffect(() => {
    const el = ref.current
    if (!el || !interactive) return undefined
    const media = window.matchMedia
    if (!media || !media('(pointer: fine)').matches || media('(prefers-reduced-motion: reduce)').matches) return undefined
    let raf = 0
    const onMove = (e) => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(() => {
        const r = el.getBoundingClientRect()
        const dx = (e.clientX - (r.left + r.width / 2)) / window.innerWidth
        const dy = (e.clientY - (r.top + r.height / 2)) / window.innerHeight
        el.style.setProperty('--mk-ry', `${rotateY + dx * 10}deg`)
        el.style.setProperty('--mk-rx', `${rotateX - dy * 8}deg`)
      })
    }
    window.addEventListener('pointermove', onMove, { passive: true })
    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('pointermove', onMove)
    }
  }, [rotateX, rotateY, interactive])

  return (
    <div className={`mk-phone-stage ${className}`}>
      <div ref={ref} className="mk-phone" style={{ '--mk-ry': `${rotateY}deg`, '--mk-rx': `${rotateX}deg` }}>
        <div className="mk-phone__screen">
          <img src={src} alt={alt} width="390" height="844" loading={eager ? 'eager' : 'lazy'} decoding="async" fetchpriority={eager ? 'high' : 'auto'} draggable="false" />
          <span className="mk-phone__glare" aria-hidden="true" />
        </div>
      </div>
      <span className="mk-phone__shadow" aria-hidden="true" />
    </div>
  )
}
