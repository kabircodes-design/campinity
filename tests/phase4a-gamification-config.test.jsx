// Phase 4A: the server awards XP and badges (functions/functions/gamification.js)
// with its own copy of the rules; the app displays them from
// src/gamification/config.js. This keeps the two identical so the numbers the
// app promises are the numbers the server awards.
import { describe, expect, test } from 'vitest'
import { createRequire } from 'node:module'
import path from 'node:path'

const SRC = process.env.SRC_DIR
const require = createRequire(import.meta.url)
const server = require(path.resolve(SRC, '..', 'functions', 'functions', 'gamification.js'))
const app = await import(`${SRC}/gamification/config.js`)
const xp = await import(`${SRC}/gamification/xpService.js`).catch(() => null)

describe('server gamification config matches the app', () => {
  test('XP rewards, daily caps, points, reputation, contribution types', () => {
    expect(server.XP_REWARDS).toEqual(app.XP_REWARDS)
    expect(server.DAILY_CAPS).toEqual(app.DAILY_CAPS)
    expect(server.POINTS_REWARDS).toEqual(app.POINTS_REWARDS)
    expect(server.REPUTATION_ACTION_REWARDS).toEqual(app.REPUTATION_ACTION_REWARDS)
    expect(server.CONTRIBUTION_ACTIVITY_TYPES).toEqual(app.CONTRIBUTION_ACTIVITY_TYPES)
  })
  test('level tiers and the level curve', () => {
    expect(server.LEVEL_TIERS).toEqual(app.LEVEL_TIERS.map(({ level, xp: x }) => ({ level, xp: x })))
    if (xp?.getLevelForXP) {
      for (const n of [0, 99, 100, 499, 500, 1499, 1500, 3999, 4000, 15999, 16000, 49999, 50000, 52345]) {
        expect(server.levelForXp(n)).toBe(xp.getLevelForXP(n).level)
      }
    }
  })
  test('every automatic badge rule matches the app badge criteria (manual badges stay Admin-only)', () => {
    for (const [id, [kind, threshold]] of Object.entries(server.BADGE_RULES)) {
      const badge = app.BADGES[id]
      expect(badge, id).toBeTruthy()
      expect(badge.criteria.type).toBe(kind)
      if (kind !== 'campus_verified') expect(badge.criteria.value).toBe(threshold)
    }
    for (const [id, b] of Object.entries(app.BADGES)) {
      if (b.criteria.type === 'manual') expect(server.BADGE_RULES[id], id).toBeUndefined()
    }
  })
})
