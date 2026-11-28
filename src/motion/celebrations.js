/**
 * Phase 4B — deciding WHAT to celebrate from server-authoritative progress.
 *
 * Pure functions (no React, no Firebase) so the rules are unit-tested:
 *  - XP, level and streak only ever come from userProgress/{uid}, which only
 *    the server writes (Phase 4A). Nothing here awards anything; it compares
 *    the newest server snapshot to the last one this device already showed.
 *  - The "last shown" baseline lives in localStorage per account
 *    (campinity:celebrated:{uid}). It is cleared with every other account
 *    key on sign-out / account switch (src/auth/utils/accountLocalData.js),
 *    so a fresh sign-in starts from a silent baseline — never a burst of old
 *    celebrations — and two open tabs share it, so they don't both celebrate.
 *  - First snapshot with no baseline: record it silently (no celebration).
 *  - Level and XP baselines only move up (a stale/cached snapshot that is
 *    lower can't re-trigger anything later); the streak baseline follows the
 *    server, because a streak can legitimately reset and be earned again.
 */
export const STREAK_MILESTONES = [3, 7, 15, 30, 50, 100, 150, 200, 365]
/** Small, frequent awards (likes = 2 XP, messages = 1 XP) don't get a chip. */
export const XP_CHIP_MIN = 5

export function baselineKey(uid) {
  return `campinity:celebrated:${uid}`
}

export function readBaseline(uid, storage = safeLocalStorage()) {
  if (!uid || !storage) return null
  try {
    const raw = storage.getItem(baselineKey(uid))
    if (!raw) return null
    const b = JSON.parse(raw)
    return b && typeof b === 'object' ? { xp: num(b.xp), level: num(b.level, 1), streak: num(b.streak) } : null
  } catch {
    return null
  }
}

export function writeBaseline(uid, baseline, storage = safeLocalStorage()) {
  if (!uid || !storage) return
  try {
    storage.setItem(baselineKey(uid), JSON.stringify(baseline))
  } catch {
    // storage full/blocked — worst case a celebration can repeat once
  }
}

/** Normalises a raw userProgress document into the fields we compare. */
export function progressSnapshot(raw) {
  if (!raw || typeof raw !== 'object') return null
  return { xp: num(raw.xp), level: num(raw.level, 1), streak: num(raw.currentStreak) }
}

/**
 * Compares the newest server progress with the baseline.
 * Returns { events, baseline } — `baseline` is what to store next.
 * Event ids are stable, so the UI can also dedupe within a session.
 */
export function detectCelebrations(baseline, next, { levelInfo } = {}) {
  if (!next) return { events: [], baseline }
  if (!baseline) return { events: [], baseline: { ...next } }

  const events = []
  if (next.level > baseline.level) {
    const info = levelInfo ? levelInfo(next.xp) : null
    events.push({ type: 'level', id: `level:${next.level}`, level: next.level, title: info?.title || '', emoji: info?.emoji || '' })
  }

  if (next.streak > baseline.streak) {
    // the highest milestone crossed in this step (a delayed snapshot can skip several)
    const crossed = STREAK_MILESTONES.filter((m) => m > baseline.streak && m <= next.streak)
    if (crossed.length) {
      const days = crossed[crossed.length - 1]
      events.push({ type: 'streak', id: `streak:${days}:${next.xp}`, days })
    }
  }

  const gained = next.xp - baseline.xp
  if (gained >= XP_CHIP_MIN && !events.some((e) => e.type === 'level')) {
    events.push({ type: 'xp', id: `xp:${next.xp}`, amount: gained })
  }

  return {
    events,
    baseline: {
      xp: Math.max(baseline.xp, next.xp),
      level: Math.max(baseline.level, next.level),
      streak: next.streak
    }
  }
}

function num(v, fallback = 0) {
  const n = Number(v)
  return Number.isFinite(n) && n >= 0 ? n : fallback
}

function safeLocalStorage() {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null
  } catch {
    return null
  }
}
