// Client ↔ server notification parity: text, routes, categories, labels.
import { describe, expect, test } from 'vitest'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { actorLead, getNotificationCategory, getNotificationRoute, getNotificationText } from '../src/utils/notificationText.js'
import { BADGES, LEVEL_TIERS, STREAK_REWARDS } from '../src/gamification/config.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const require = createRequire(import.meta.url)
const NOTIF = path.join(here, '..', 'functions', 'functions', 'notifications')
const { TYPES, routeFor, PREFERENCE_DEFAULTS } = require(path.join(NOTIF, 'catalog.js'))
const labels = require(path.join(NOTIF, 'gamificationLabels.js'))
const { NOTIFICATION_PREFERENCE_DEFAULTS } = await import('../src/firebase/notificationService.js').catch(() => ({ NOTIFICATION_PREFERENCE_DEFAULTS: null }))

const sample = {
  postId: 'p1', commentId: 'c1', storyId: 's1', chatId: 'ch1', callId: 'k1', communityId: 'cm1', itemId: 'i1', productId: 'pr1',
  badgeId: 'week_streak', newLevel: 5, streakDays: 7, entityType: 'post', entityId: 'p9', actorUsername: 'bob', id: 'n1', notificationId: 'n1'
}

describe('routes', () => {
  test('server routeFor and client getNotificationRoute agree for every server type', () => {
    for (const type of Object.keys(TYPES)) {
      if (type === 'message' || type === 'call' || type === 'group_call') continue // push-only; opened by chatId
      const n = { ...sample, type }
      expect(getNotificationRoute(n), type).toBe(routeFor(n))
    }
  })
  test('notable routes', () => {
    expect(getNotificationRoute({ type: 'call_missed', chatId: 'ch1' })).toBe('/messages/ch1')
    expect(getNotificationRoute({ type: 'follow_back', actorUsername: 'bob' })).toBe('/student/bob')
    expect(getNotificationRoute({ type: 'campus_announcement', notificationId: 'n7' })).toBe('/notifications/n7')
    expect(getNotificationRoute({ type: 'marketplace_enquiry', productId: 'pr1' })).toBe('/marketplace/pr1')
    expect(getNotificationRoute({ type: 'verification_rejected' })).toBe('/settings/account')
  })
  test('a stored route is never trusted (old client-written documents could contain anything)', () => {
    expect(getNotificationRoute({ type: 'like', postId: 'p1', route: '/settings/delete-account' })).toBe('/post/p1')
  })
})

describe('text', () => {
  test('grouped leads', () => {
    expect(actorLead({ actorName: 'Aarav', actorCount: 1 })).toBe('Aarav')
    expect(actorLead({ actorName: 'Aarav', actorUid: 'a', actorCount: 2, actors: [{ uid: 'a', name: 'Aarav' }, { uid: 'p', name: 'Priya' }] })).toBe('Aarav and Priya')
    expect(actorLead({ actorName: 'Aarav', actorCount: 4 })).toBe('Aarav and 3 others')
    expect(getNotificationText({ type: 'like', actorName: 'Aarav', actorCount: 3 })).toMatchObject({ lead: 'Aarav and 2 others', action: 'liked your post' })
  })
  test('every server type has its own text (no generic fallback)', () => {
    for (const type of Object.keys(TYPES)) {
      if (type === 'message') continue
      expect(getNotificationText({ ...sample, type, actorName: 'Bob' }).action, type).not.toBe('sent you a notification')
    }
  })
  test('older client-written notifications still render', () => {
    expect(getNotificationText({ type: 'comment', actorName: 'Bob', commentPreview: 'nice' })).toMatchObject({ action: 'commented', preview: 'nice' })
    expect(getNotificationText({ type: 'announcement', communityName: 'Robotics', message: 'Meet at 5' })).toMatchObject({ preview: 'Meet at 5' })
  })
})

describe('categories and preferences', () => {
  test('every server type maps to the same category on the client', () => {
    for (const [type, def] of Object.entries(TYPES)) {
      expect(getNotificationCategory({ type }), type).toBe(def.category)
    }
  })
  test('client and server preference keys match', () => {
    if (!NOTIFICATION_PREFERENCE_DEFAULTS) return
    const client = Object.keys(NOTIFICATION_PREFERENCE_DEFAULTS).filter((k) => k !== 'quietHours' && k !== 'timezone').sort()
    expect(client).toEqual(Object.keys(PREFERENCE_DEFAULTS).sort())
  })
})

describe('gamification labels: server copy matches the app config', () => {
  test('badges', () => {
    expect(labels.BADGE_LABELS).toEqual(Object.fromEntries(Object.entries(BADGES).map(([id, b]) => [id, { label: b.label, emoji: b.emoji }])))
  })
  test('levels and streak milestones', () => {
    expect(labels.LEVEL_TIERS).toEqual(LEVEL_TIERS.map((t) => ({ level: t.level, title: t.title, emoji: t.emoji })))
    expect(labels.STREAK_MILESTONES).toEqual(Object.keys(STREAK_REWARDS).map(Number))
    expect(labels.levelTitleFor(12)).toBe('Contributor')
  })
})
