// getPrivateMediaUrls / mediaProxy (privateMedia.js) and the download-token
// stripper — Firestore emulator for authorisation data, fake bucket for files.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { PassThrough, Readable } from 'node:stream'
import path from 'node:path'

const here = path.dirname(fileURLToPath(import.meta.url))
const FUNCTIONS = path.join(here, '..', '..', 'functions', 'functions')
const require = createRequire(path.join(FUNCTIONS, 'index.js'))
const PORT = Number(process.env.FIRESTORE_EMULATOR_PORT || 8089)
const PROJECT = 'demo-campinity-rules'
process.env.FIRESTORE_EMULATOR_HOST = `127.0.0.1:${PORT}`
const admin = require('firebase-admin')
const { Timestamp } = require('firebase-admin/firestore')
const { makePrivateMedia } = require(path.join(FUNCTIONS, 'privateMedia.js'))
const { stripDownloadToken } = require(path.join(FUNCTIONS, 'privateMediaTokens.js'))
const app = admin.initializeApp({ projectId: PROJECT }, 'private-media-test')
const db = app.firestore()

class HttpsError extends Error { constructor(code, message) { super(message); this.code = code } }
const NOW = Date.now()
const FILES = { 'chatMedia/alice_bob/alice/1-photo.jpg': Buffer.from('0123456789'), 'stories/alice/pub1/1.jpg': Buffer.from('story-bytes') }
function fakeBucket({ canSign = false } = {}) {
  return {
    file: (name) => ({
      getSignedUrl: async ({ expires }) => { if (!canSign) throw new Error('Permission iam.serviceAccounts.signBlob denied'); return [`https://storage.googleapis.com/b/${name}?X-Goog-Expires=${expires}`] },
      getMetadata: async () => { if (!FILES[name]) throw new Error('No such object'); return [{ size: FILES[name].length, contentType: 'image/jpeg' }] },
      createReadStream: ({ start, end }) => Readable.from([FILES[name].subarray(start, end + 1)])
    })
  }
}
const pm = (opts = {}) => makePrivateMedia({ db, bucket: fakeBucket(opts), HttpsError, now: () => NOW, mode: opts.mode || 'auto' })
const call = (svc, uid, paths, extra = {}) => svc.handle({ auth: uid ? { uid } : null, data: { paths, ...extra } }, { proxyBase: 'https://proxy.test/mediaProxy' })
const allowedPaths = async (uid, paths, svc = pm()) => Object.keys((await call(svc, uid, paths)).urls).sort()

const CHAT = 'chatMedia/alice_bob/alice/1-photo.jpg'
const GROUP = 'chatMedia/grp/alice/2-voice.webm'
const PUB = 'stories/alice/pub1/1.jpg'
const CF = 'stories/alice/cf1/2.jpg'
const FOL = 'stories/alice/fol1/3.jpg'
const OLD = 'stories/alice/old1/4.jpg'
const LEGACY = 'stories/alice/legacy-flat.jpg'

beforeEach(async () => {
  await fetch(`http://127.0.0.1:${PORT}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' })
  const live = Timestamp.fromMillis(NOW + 3600_000)
  const w = [
    db.doc('chats/alice_bob').set({ type: 'direct', participants: ['alice', 'bob'] }),
    db.doc('chats/grp').set({ type: 'group', participants: ['alice', 'bob', 'cy'] }),
    db.doc('stories/pub1').set({ userId: 'alice', visibility: 'public', expiresAt: live }),
    db.doc('stories/cf1').set({ userId: 'alice', visibility: 'closeFriends', expiresAt: live }),
    db.doc('stories/fol1').set({ userId: 'alice', visibility: 'followers', expiresAt: live }),
    db.doc('stories/old1').set({ userId: 'alice', visibility: 'public', expiresAt: Timestamp.fromMillis(NOW - 1000) }),
    db.doc('stories/leg1').set({ userId: 'alice', visibility: 'public', expiresAt: live, storagePath: LEGACY }),
    db.doc('stories/mal1').set({ userId: 'mallory', visibility: 'public', expiresAt: live }),
    db.doc('users/alice/closeFriends/cy').set({ uid: 'cy' }),
    db.doc('follows/bob_alice').set({ followerId: 'bob', followingId: 'alice' })
  ]
  for (const u of ['alice', 'bob', 'cy', 'dee', 'mallory']) w.push(db.doc(`users/${u}`).set({ displayName: u }))
  await Promise.all(w)
})
afterAll(async () => { await app.delete() })

describe('chat media', () => {
  test('participants get a URL; non-participants get nothing', async () => {
    expect(await allowedPaths('bob', [CHAT])).toEqual([CHAT])
    expect(await allowedPaths('alice', [CHAT])).toEqual([CHAT])
    expect(await allowedPaths('cy', [CHAT])).toEqual([])
  })
  test('a member who left a group loses access', async () => {
    expect(await allowedPaths('cy', [GROUP])).toEqual([GROUP])
    await db.doc('chats/grp').update({ participants: ['alice', 'bob'] })
    expect(await allowedPaths('cy', [GROUP])).toEqual([])
  })
  test('signed-out callers are refused', async () => {
    await expect(call(pm(), null, [CHAT])).rejects.toMatchObject({ code: 'unauthenticated' })
  })
})

describe('story media', () => {
  test('audience rules: public / followers / close friends; owner always', async () => {
    expect(await allowedPaths('dee', [PUB, CF, FOL])).toEqual([PUB])
    expect(await allowedPaths('bob', [PUB, CF, FOL])).toEqual([FOL, PUB].sort())
    expect(await allowedPaths('cy', [PUB, CF, FOL])).toEqual([CF, PUB].sort())
    expect(await allowedPaths('alice', [PUB, CF, FOL, OLD])).toEqual([CF, FOL, OLD, PUB].sort())
  })
  test('blocked in EITHER direction: no story media at all, even public', async () => {
    await db.doc('users/alice/blockedUsers/dee').set({ blockedUid: 'dee' })
    expect(await allowedPaths('dee', [PUB])).toEqual([])
    await db.doc('users/alice/blockedUsers/dee').delete()
    await db.doc('users/bob/blockedUsers/alice').set({ blockedUid: 'alice' })
    expect(await allowedPaths('bob', [PUB, FOL])).toEqual([])
    await db.doc('users/bob/blockedUsers/alice').delete()
    expect(await allowedPaths('bob', [PUB])).toEqual([PUB]) // unblock restores
  })
  test('expired stories: owner only', async () => {
    expect(await allowedPaths('dee', [OLD])).toEqual([])
  })
  test('legacy flat story files resolve through their story document', async () => {
    expect(await allowedPaths('dee', [LEGACY])).toEqual([LEGACY])
    await db.doc('users/alice/blockedUsers/dee').set({ blockedUid: 'dee' })
    expect(await allowedPaths('dee', [LEGACY])).toEqual([])
  })
  test("forged paths: can't borrow another owner's story, traverse, or reach other prefixes", async () => {
    const forged = ['stories/mallory/pub1/x.jpg', 'stories/alice/mal1/x.jpg', 'chatMedia/alice_bob/../grp/alice/2-voice.webm', 'campusAvatars/alice/a.jpg', 'verificationDocuments/alice/r/id.jpg', 'moderationEvidence/c1/x.jpg', '/chatMedia/alice_bob/alice/1-photo.jpg']
    expect(await allowedPaths('bob', forged)).toEqual([])
  })
})

describe('suspension, limits, response shape', () => {
  test('a suspended user only gets their own files', async () => {
    await db.doc('users/bob').set({ moderationStatus: 'suspended' }, { merge: true })
    expect(await allowedPaths('bob', [CHAT, PUB, 'chatMedia/alice_bob/bob/mine.jpg'])).toEqual(['chatMedia/alice_bob/bob/mine.jpg'])
  })
  test('more than 50 paths at once is refused', async () => {
    await expect(call(pm(), 'bob', Array.from({ length: 51 }, (_, i) => `chatMedia/alice_bob/alice/${i}.jpg`))).rejects.toMatchObject({ code: 'invalid-argument' })
  })
  test('rate limit per user per minute', async () => {
    const svc = pm()
    const batch = Array.from({ length: 50 }, (_, i) => `chatMedia/alice_bob/alice/${i}.jpg`)
    for (let i = 0; i < 12; i++) await call(svc, 'bob', batch)
    await expect(call(svc, 'bob', batch)).rejects.toMatchObject({ code: 'resource-exhausted' })
  })
  test('URLs expire after 10 minutes; denied paths are absent (no reason given)', async () => {
    const res = await call(pm(), 'bob', [CHAT, CF])
    expect(Object.keys(res.urls)).toEqual([CHAT])
    expect(res.urls[CHAT].expiresAtMs).toBe(NOW + 10 * 60 * 1000)
    expect(JSON.stringify(res)).not.toMatch(/closeFriends|blocked|denied/i)
  })
})

describe('URL kinds', () => {
  test('signing unavailable (production today): proxy URL with a token', async () => {
    const res = await call(pm(), 'bob', [CHAT])
    expect(res.urls[CHAT].url).toMatch(/^https:\/\/proxy\.test\/mediaProxy\?t=/)
  })
  test('signing available (after the IAM grant): direct V4 signed URL', async () => {
    const res = await call(pm({ canSign: true }), 'bob', [CHAT])
    expect(res.urls[CHAT].url).toMatch(/^https:\/\/storage\.googleapis\.com\//)
  })
})

describe('mediaProxy', () => {
  async function serve(svc, query, headers = {}, method = 'GET') {
    const res = new PassThrough()
    const out = { status: 200, headers: {}, body: Buffer.alloc(0) }
    res.status = (c) => { out.status = c; return res }
    res.set = (k, v) => { out.headers[k.toLowerCase()] = v; return res }
    res.send = (b) => { out.body = Buffer.from(String(b)); res.end(); return res }
    res.headersSent = false
    const chunks = []
    res.on('data', (c) => chunks.push(c))
    const done = new Promise((r) => res.on('end', r))
    await svc.serveProxy({ method, query, headers }, res)
    await done
    if (chunks.length) out.body = Buffer.concat(chunks)
    return out
  }
  const tokenFor = async (svc, p, exp = NOW + 60000) => new URL((await svc.mintUrl(p, 'bob', { proxyBase: 'https://x/y', ttlMs: exp - NOW })).url).searchParams.get('t')

  test('a valid token streams the file', async () => {
    const svc = pm({ mode: 'proxy' })
    const r = await serve(svc, { t: await tokenFor(svc, CHAT) })
    expect(r.status).toBe(200)
    expect(r.body.toString()).toBe('0123456789')
    expect(r.headers['cache-control']).toMatch(/^private/)
  })
  test('HTTP Range (audio/video seeking)', async () => {
    const svc = pm({ mode: 'proxy' })
    const r = await serve(svc, { t: await tokenFor(svc, CHAT) }, { range: 'bytes=2-5' })
    expect(r.status).toBe(206)
    expect(r.body.toString()).toBe('2345')
    expect(r.headers['content-range']).toBe('bytes 2-5/10')
  })
  test('expired, tampered or foreign tokens are refused', async () => {
    const svc = pm({ mode: 'proxy' })
    const t = await tokenFor(svc, CHAT)
    const later = makePrivateMedia({ db, bucket: fakeBucket(), HttpsError, now: () => NOW + 120000, mode: 'proxy' })
    expect((await serve(later, { t })).status).toBe(403)
    const [payload, mac] = t.split('.')
    const forged = Buffer.from(JSON.stringify({ p: PUB, u: 'bob', e: NOW + 60000, v: 1 })).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_')
    expect((await serve(svc, { t: `${forged}.${mac}` })).status).toBe(403)
    expect((await serve(svc, { t: `${payload}.AAAA` })).status).toBe(403)
    expect((await serve(svc, {})).status).toBe(403)
  })
  test('rotating the server key revokes every outstanding proxy link', async () => {
    const svc = pm({ mode: 'proxy' })
    const t = await tokenFor(svc, CHAT)
    await db.doc('serverSecrets/mediaProxy').delete()
    const fresh = pm({ mode: 'proxy' })
    expect((await serve(fresh, { t })).status).toBe(403)
  })
})

describe('download-token stripping on upload', () => {
  test('private uploads lose their permanent token; public paths keep theirs', async () => {
    const calls = []
    const bucket = { file: (n) => ({ setMetadata: async (m) => calls.push([n, m]), getMetadata: async () => [{ metadata: {} }] }) }
    expect(await stripDownloadToken({ bucket, object: { name: 'chatMedia/c/u/a.jpg', metadata: { firebaseStorageDownloadTokens: 'tok' } } })).toEqual({ stripped: true })
    expect(await stripDownloadToken({ bucket, object: { name: 'stories/u/s/a.jpg', metadata: { firebaseStorageDownloadTokens: 'tok' } } })).toEqual({ stripped: true })
    expect((await stripDownloadToken({ bucket, object: { name: 'campusAvatars/u/a.jpg', metadata: { firebaseStorageDownloadTokens: 'tok' } } })).stripped).toBe(false)
    expect((await stripDownloadToken({ bucket, object: { name: 'chatMedia/c/u/b.jpg', metadata: {} } })).stripped).toBe(false)
    expect(calls).toEqual([['chatMedia/c/u/a.jpg', { metadata: { firebaseStorageDownloadTokens: null } }], ['stories/u/s/a.jpg', { metadata: { firebaseStorageDownloadTokens: null } }]])
  })
})
