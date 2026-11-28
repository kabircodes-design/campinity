// Six particles around the centre (px offsets).
const PARTICLES = [[0, -18], [16, -9], [16, 9], [0, 18], [-16, 9], [-16, -9]]

/**
 * Phase 4B — the shared confirmation effect: a springy "pop" of its children
 * plus (optionally) a one-shot particle burst in `color`.
 *
 *   const [popKey, pop] = usePop()
 *   <PopBurst popKey={popKey} color="#f43f5e"><Heart /></PopBurst>
 *
 * Bumping popKey re-keys the wrapper, which restarts the CSS animation with
 * no timers and no re-render of anything else. popKey 0 (first render) never
 * animates. Purely visual: aria-hidden particles, transform/opacity only,
 * and both effects are off under prefers-reduced-motion (motion.css).
 */
export default function PopBurst({ popKey = 0, color, burst = true, className = '', children }) {
  return (
    <span key={popKey} data-pop={popKey > 0 ? 'true' : undefined} className={`relative inline-flex ${popKey > 0 ? 'cm-pop' : ''} ${className}`}>
      {children}
      {popKey > 0 && burst && color && (
        <span className="cm-burst" aria-hidden="true" style={{ '--cm-burst-color': color }}>
          {PARTICLES.map(([dx, dy], i) => (
            <i key={i} style={{ '--dx': `${dx}px`, '--dy': `${dy}px` }} />
          ))}
        </span>
      )}
    </span>
  )
}
