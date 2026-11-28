import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { onSnapshot } from 'firebase/firestore'
import { Flame, Sparkles } from 'lucide-react'
import CampusBuddy from '../mascot/CampusBuddy.jsx'
import { progressDoc, getLevelForXP } from '../gamification/xpService.js'
import { detectCelebrations, progressSnapshot, readBaseline, writeBaseline } from './celebrations.js'
import { hapticTick, useReducedMotion } from './motionHooks.js'

const CONFETTI_COLORS = ['#1d5dfa', '#22d3ee', '#8b5cf6', '#facc15', '#f43f5e', '#34d399']
// Fixed pattern (no Math.random per render): left %, horizontal drift, delay, rotation.
const CONFETTI = Array.from({ length: 16 }, (_, i) => ({
  left: 4 + ((i * 61) % 92),
  dx: ((i % 5) - 2) * 14,
  delay: (i % 6) * 70,
  rot: 180 + ((i * 47) % 260),
  color: CONFETTI_COLORS[i % CONFETTI_COLORS.length]
}))

const XP_CHIP_MS = 1800
const CARD_MS = 6000

/**
 * Where celebrations float: ABOVE the bottom nav's floating "Create post"
 * button, never on it. Measured on a Galaxy A15 (Android 17): the nav is
 * ~75px tall incl. the gesture-area padding, and the button (52px, mb-3)
 * reaches ~139px from the bottom — the first build used 88px and the XP chip
 * sat right on top of the button. Same safe-area variable the nav uses
 * (--app-safe-bottom), so both move together.
 */
export const CELEBRATION_BOTTOM = 'calc(var(--app-safe-bottom, env(safe-area-inset-bottom, 0px)) + 152px)'

/**
 * Phase 4B — celebrates XP gains, level-ups and streak milestones.
 *
 * Reads ONLY the server-written userProgress/{uid} document (one cheap
 * listener; the server is the only writer since Phase 4A). It never awards,
 * writes progress or calls a function — see celebrations.js for the rules.
 *
 * - Snapshots served from the local cache or carrying pending writes are
 *   ignored (offline/stale data can't celebrate); the next server snapshot,
 *   however late, is compared against what was last shown, so a delayed
 *   response still celebrates exactly once.
 * - One celebration at a time (queue); duplicate ids are dropped.
 * - Non-blocking: the card floats above the bottom navigation with no
 *   backdrop; the XP chip ignores pointer events entirely. Auto-dismiss
 *   timers only run while the app is visible, so nothing is missed in a
 *   background tab.
 * - Reduced motion: no confetti/rings (CSS), no haptics; text is unchanged.
 */
export default function CelebrationCenter({ uid }) {
  const navigate = useNavigate()
  const reduced = useReducedMotion()
  const [queue, setQueue] = useState([])
  const shownIds = useRef(new Set())

  useEffect(() => {
    setQueue([])
    shownIds.current = new Set()
    if (!uid) return undefined
    let unsub = () => {}
    try {
      unsub = onSnapshot(
        progressDoc(uid),
        (snap) => {
          if (!snap.exists() || snap.metadata?.fromCache || snap.metadata?.hasPendingWrites) return
          const next = progressSnapshot(snap.data())
          const { events, baseline } = detectCelebrations(readBaseline(uid), next, { levelInfo: getLevelForXP })
          writeBaseline(uid, baseline)
          const fresh = events.filter((e) => !shownIds.current.has(e.id))
          if (!fresh.length) return
          fresh.forEach((e) => shownIds.current.add(e.id))
          setQueue((q) => {
            // merge consecutive XP chips into one instead of stacking them
            const out = [...q]
            for (const e of fresh) {
              const last = out[out.length - 1]
              // (never the chip already on screen at index 0)
              if (e.type === 'xp' && last?.type === 'xp' && out.length > 1) out[out.length - 1] = { ...last, amount: last.amount + e.amount }
              else out.push(e)
            }
            return out
          })
        },
        () => {} // permission/network errors: simply no celebrations
      )
    } catch {
      // Firestore unavailable (tests, misconfiguration) — celebrations are optional
    }
    return () => unsub()
  }, [uid])

  const current = queue[0]
  const dismiss = useCallback(() => setQueue((q) => q.slice(1)), [])

  useEffect(() => {
    if (!current) return undefined
    if (current.type !== 'xp') hapticTick(14) // no-op under reduced motion
    let timer = null
    const ms = current.type === 'xp' ? XP_CHIP_MS : CARD_MS
    const start = () => {
      if (timer || (typeof document !== 'undefined' && document.visibilityState === 'hidden')) return
      timer = setTimeout(dismiss, ms)
    }
    start()
    document.addEventListener?.('visibilitychange', start)
    return () => {
      clearTimeout(timer)
      document.removeEventListener?.('visibilitychange', start)
    }
  }, [current, dismiss])

  if (!current) return null

  const bottom = { bottom: CELEBRATION_BOTTOM }

  if (current.type === 'xp') {
    return (
      <div className="fixed left-1/2 -translate-x-1/2 z-[9997] pointer-events-none" style={bottom} role="status" aria-live="polite">
        <span key={current.id} data-testid="xp-chip" className="cm-drop-in relative inline-flex items-center gap-1.5 rounded-full bg-gray-900/90 dark:bg-white/95 px-3.5 py-1.5 text-[13px] font-bold text-white dark:text-gray-900 shadow-lg shadow-black/20">
          <Sparkles className="w-3.5 h-3.5 text-amber-300 dark:text-amber-500" aria-hidden="true" />+{current.amount} XP
        </span>
      </div>
    )
  }

  const isLevel = current.type === 'level'
  return (
    <div className="fixed inset-x-0 z-[9997] flex justify-center px-4 pointer-events-none" style={bottom}>
      <div
        key={current.id}
        role="status"
        aria-live="polite"
        data-testid={`celebration-${current.type}`}
        className="cm-drop-in pointer-events-auto relative w-full max-w-[360px] overflow-hidden rounded-3xl bg-white dark:bg-[#151823] border border-black/5 dark:border-white/10 p-4 shadow-2xl shadow-black/20"
      >
        {!reduced && (
          <div className="cm-confetti" aria-hidden="true">
            {CONFETTI.map((c, i) => (
              <i key={i} style={{ left: `${c.left}%`, background: c.color, animationDelay: `${c.delay}ms`, '--dx': `${c.dx}px`, '--rot': `${c.rot}deg` }} />
            ))}
          </div>
        )}
        <div className="relative flex items-center gap-3">
          <CampusBuddy mood={isLevel ? 'celebrate' : 'encourage'} size={64} />
          <div className="min-w-0 flex-1">
            <p className="text-[10px] font-bold uppercase tracking-wide text-violet-600 dark:text-violet-300">
              {isLevel ? 'Level up' : 'Streak milestone'}
            </p>
            {isLevel ? (
              <>
                <p className="text-lg font-extrabold text-gray-900 dark:text-white leading-tight">Level {current.level}</p>
                {current.title && (
                  <p className="text-xs text-gray-500 dark:text-gray-400">
                    {current.emoji} {current.title}
                  </p>
                )}
              </>
            ) : (
              <>
                <p className="flex items-center gap-1 text-lg font-extrabold text-gray-900 dark:text-white leading-tight">
                  <Flame className="w-5 h-5 text-orange-500" aria-hidden="true" />
                  {current.days}-day streak
                </p>
                <p className="text-xs text-gray-500 dark:text-gray-400">You showed up {current.days} days in a row. Keep it going!</p>
              </>
            )}
          </div>
        </div>
        <div className="relative mt-3 flex gap-2">
          <button type="button" onClick={dismiss} className="cm-press flex-1 rounded-full bg-gray-100 dark:bg-white/10 py-2 text-xs font-semibold text-gray-700 dark:text-gray-200">
            Continue
          </button>
          <button
            type="button"
            onClick={() => {
              dismiss()
              navigate('/progress')
            }}
            className="cm-press flex-1 rounded-full bg-blue-600 py-2 text-xs font-semibold text-white"
          >
            See progress
          </button>
        </div>
      </div>
    </div>
  )
}
