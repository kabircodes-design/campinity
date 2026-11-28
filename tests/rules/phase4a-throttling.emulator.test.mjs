// Phase 4A · WS10 server-side throttling (audit P1-9, decision D8). The group
// callables (createGroupChat / addGroupMembers, Phase 2 R-H) had no limit, so
// one account could create unlimited groups or add people in bulk. Now each
// user has an hourly budget enforced on the server (rateLimits/{key},
// transactional, server-only). Real groupChats.js + rateLimit.js against the
// Firestore emulator, with a controllable clock.
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import path from 'node:path'
import { makeHarness, FUNCTIONS, requireFn } from './phase4a-helpers.mjs'

const h = makeHarness('p4a-throttle')
const { adb, FieldValue } = h
class HttpsError extends Error { constructor(code, message) { super(message); this.code = code } }
const { makeGroupChats } = requireFn(path.join(FUNCTIONS, 'groupChats.js'))
let clock
const groups = () => {
  let limiter
  try { limiter = requireFn(path.join(FUNCTIONS, 'rateLimit.js')).makeRateLimiter({ db: adb, HttpsError, now: () => clock }) } catch { limiter = undefined }
  return makeGroupChats({ db: adb, FieldValue, HttpsError, ...(limiter ? { limiter } : {}) })
}
const create = (g, uid = 'alice') => g.createGroup({ auth: { uid }, data: { groupName: 'Study', memberUids: ['bob', 'carol'] } })

beforeEach(async () => {
  await h.reset()
  clock = Date.now()
  await h.seedUsers({ alice: {}, bob: {}, carol: {}, dave: {}, erin: {} })
})
afterAll(() => h.close())

describe('createGroupChat is throttled per user', () => {
  test('10 groups an hour; the 11th is refused with resource-exhausted', async () => {
    const g = groups()
    for (let i = 0; i < 10; i++) await create(g)
    await expect(create(g)).rejects.toMatchObject({ code: 'resource-exhausted' })
  })
  test("the budget is per user (another user isn't affected) and resets after the hour", async () => {
    const g = groups()
    for (let i = 0; i < 10; i++) await create(g)
    await expect(create(g, 'dave')).resolves.toHaveProperty('chatId')
    clock += 60 * 60 * 1000 + 1
    await expect(create(g)).resolves.toHaveProperty('chatId')
  })
  test('concurrent calls cannot slip past the limit', async () => {
    const g = groups()
    const results = await Promise.allSettled(Array.from({ length: 14 }, () => create(g)))
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(10)
    expect(results.filter((r) => r.status === 'rejected').every((r) => r.reason.code === 'resource-exhausted')).toBe(true)
  })
})

describe('addGroupMembers is throttled per person added', () => {
  test('60 people an hour; a call that would exceed it is refused and consumes nothing', async () => {
    const g = groups()
    const { chatId } = await create(g)
    const many = Array.from({ length: 58 }, (_, i) => `u${i}`)
    for (const u of many) await adb.doc(`users/${u}`).set({ displayName: u })
    await g.addMembers({ auth: { uid: 'alice' }, data: { chatId, memberUids: many } }) // 58 used
    await adb.doc('users/zed').set({ displayName: 'zed' }); await adb.doc('users/yan').set({ displayName: 'yan' }); await adb.doc('users/xia').set({ displayName: 'xia' })
    await expect(g.addMembers({ auth: { uid: 'alice' }, data: { chatId, memberUids: ['zed', 'yan', 'xia'] } })).rejects.toMatchObject({ code: 'resource-exhausted' })
    await expect(g.addMembers({ auth: { uid: 'alice' }, data: { chatId, memberUids: ['zed', 'yan'] } })).resolves.toHaveProperty('added', 2)
  })
})

describe('the counters are server-only', () => {
  test('rateLimits documents carry only the window state', async () => {
    const g = groups()
    await create(g)
    const d = (await adb.doc('rateLimits/groupCreate_alice').get()).data()
    expect(Object.keys(d).sort()).toEqual(['count', 'updatedAtMs', 'windowStartMs'])
    expect(d.count).toBe(1)
  })
})
