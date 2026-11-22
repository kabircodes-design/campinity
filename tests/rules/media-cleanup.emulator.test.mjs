// Media cleanup on delete (mediaCleanup.js) — Firestore emulator for the
// "still referenced" checks; Storage is a fake that records deletions.
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const here = path.dirname(fileURLToPath(import.meta.url))
const FUNCTIONS = path.join(here, '..', '..', 'functions', 'functions')
const require = createRequire(path.join(FUNCTIONS, 'index.js'))
const PORT = Number(process.env.FIRESTORE_EMULATOR_PORT || 8089)
const PROJECT = 'demo-campinity-rules'
process.env.FIRESTORE_EMULATOR_HOST = `127.0.0.1:${PORT}`
const admin = require('firebase-admin')
const { makeMediaCleanup } = require(path.join(FUNCTIONS, 'mediaCleanup.js'))
const app = admin.initializeApp({ projectId: PROJECT }, 'media-cleanup-test')
const db = app.firestore()

const BUCKET = 'demo-bucket'
const url = (p, bucket = BUCKET) => `https://firebasestorage.googleapis.com/v0/b/${bucket}/o/${encodeURIComponent(p)}?alt=media&token=t`
function fakeBucket(names, { failFirstDelete = false } = {}) {
  const files = new Set(names)
  let failed = false
  return {
    name: BUCKET, files,
    file: (name) => ({ delete: async () => { if (failFirstDelete && !failed) { failed = true; throw new Error('storage unavailable') } files.delete(name) } })
  }
}
const ALL = [
  'chatMedia/c1/alice/photo.jpg', 'chatMedia/c1/alice/doc.pdf', 'chatMedia/c1/bob/bob.jpg', 'chatMedia/c2/alice/other-chat.jpg',
  'chatMedia/grp/alice/group-avatar.png', 'chatMedia/c1/alice/shared.jpg',
  'postImages/alice/p.jpg', 'postImages/alice/shared-post.jpg', 'campusDocuments/alice/d1/notes.pdf', 'postDocuments/alice/old.pdf', 'postImages/bob/bobs.jpg',
  'products/alice/item.jpg', 'products/bob/bobitem.jpg', 'lostFound/alice/keys.jpg', 'lostFound/alice/wallet.jpg', 'stories/alice/s1/x.jpg'
]
let bucket, mc
beforeEach(async () => {
  await fetch(`http://127.0.0.1:${PORT}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' })
  bucket = fakeBucket(ALL)
  mc = makeMediaCleanup({ db, bucket })
  await db.doc('chats/c1').set({ participants: ['alice', 'bob'] })
  await db.doc('chats/grp').set({ type: 'group', participants: ['alice', 'bob', 'cy'], groupAvatar: url('chatMedia/grp/alice/group-avatar.png') })
})
afterAll(async () => { await app.delete() })

describe('messages', () => {
  test("deleting a message deletes the sender's own attachments", async () => {
    const r = await mc.onMessageDeleted({ chatId: 'c1', messageId: 'm1', data: { senderId: 'alice', imageUrl: url('chatMedia/c1/alice/photo.jpg'), fileUrl: url('chatMedia/c1/alice/doc.pdf') } })
    expect(r.deleted.sort()).toEqual(['chatMedia/c1/alice/doc.pdf', 'chatMedia/c1/alice/photo.jpg'])
    expect(bucket.files.has('chatMedia/c1/alice/photo.jpg')).toBe(false)
  })
  test("never deletes a file in someone else's folder or another chat (forged message data)", async () => {
    const r = await mc.onMessageDeleted({ chatId: 'c1', messageId: 'm2', data: { senderId: 'alice', imageUrl: url('chatMedia/c1/bob/bob.jpg'), fileUrl: url('chatMedia/c2/alice/other-chat.jpg') } })
    expect(r.deleted).toEqual([])
    expect(bucket.files.has('chatMedia/c1/bob/bob.jpg')).toBe(true)
    expect(bucket.files.has('chatMedia/c2/alice/other-chat.jpg')).toBe(true)
  })
  test("keeps a group's current photo", async () => {
    await db.doc('chats/grp/messages/sys').set({ senderId: 'alice', text: 'x' })
    const r = await mc.onMessageDeleted({ chatId: 'grp', messageId: 'm3', data: { senderId: 'alice', imageUrl: url('chatMedia/grp/alice/group-avatar.png') } })
    expect(r.skipped).toEqual([{ path: 'chatMedia/grp/alice/group-avatar.png', reason: 'still-referenced' }])
    expect(bucket.files.has('chatMedia/grp/alice/group-avatar.png')).toBe(true)
  })
  test('keeps a file still used by another message; deletes it when the last one goes', async () => {
    const shared = url('chatMedia/c1/alice/shared.jpg')
    await db.doc('chats/c1/messages/keep').set({ senderId: 'alice', imageUrl: shared })
    let r = await mc.onMessageDeleted({ chatId: 'c1', messageId: 'gone', data: { senderId: 'alice', imageUrl: shared } })
    expect(r.deleted).toEqual([])
    await db.doc('chats/c1/messages/keep').delete()
    r = await mc.onMessageDeleted({ chatId: 'c1', messageId: 'keep', data: { senderId: 'alice', imageUrl: shared } })
    expect(r.deleted).toEqual(['chatMedia/c1/alice/shared.jpg'])
  })
  test('ignores links to another bucket or another website, and story previews', async () => {
    const r = await mc.onMessageDeleted({ chatId: 'c1', messageId: 'm4', data: { senderId: 'alice', imageUrl: url('chatMedia/c1/alice/photo.jpg', 'someone-elses-bucket'), fileUrl: 'https://example.com/chatMedia/c1/alice/photo.jpg', sharedContent: { preview: { image: url('stories/alice/s1/x.jpg') } } } })
    expect(r.deleted).toEqual([])
    expect(bucket.files.size).toBe(ALL.length)
  })
  test("path tricks ('..') are refused", async () => {
    const r = await mc.onMessageDeleted({ chatId: 'c1', messageId: 'm5', data: { senderId: 'alice', imageUrl: url('chatMedia/c1/alice/../bob/bob.jpg') } })
    expect(r.deleted).toEqual([])
    expect(bucket.files.has('chatMedia/c1/bob/bob.jpg')).toBe(true)
  })
  test('new messages store a bare Storage path: cleaned up the same way, same safety checks', async () => {
    const r = await mc.onMessageDeleted({ chatId: 'c1', messageId: 'p1', data: { senderId: 'alice', imageUrl: 'chatMedia/c1/alice/photo.jpg', fileUrl: 'chatMedia/c1/bob/bob.jpg' } })
    expect(r.deleted).toEqual(['chatMedia/c1/alice/photo.jpg'])
    expect(bucket.files.has('chatMedia/c1/bob/bob.jpg')).toBe(true)
    await db.doc('chats/grp').update({ groupAvatar: 'chatMedia/grp/alice/group-avatar.png' })
    const r2 = await mc.onMessageDeleted({ chatId: 'grp', messageId: 'p2', data: { senderId: 'alice', imageUrl: 'chatMedia/grp/alice/group-avatar.png' } })
    expect(r2.deleted).toEqual([])
  })
  test('text messages have nothing to delete', async () => {
    expect(await mc.onMessageDeleted({ chatId: 'c1', messageId: 'm6', data: { senderId: 'alice', text: 'hi' } })).toEqual({ deleted: [], skipped: [] })
  })
})

describe('posts, listings, Lost & Found', () => {
  test('a post: its photo and document (current and legacy paths)', async () => {
    let r = await mc.onPostDeleted({ postId: 'p1', data: { userId: 'alice', image: url('postImages/alice/p.jpg'), file: { storagePath: 'campusDocuments/alice/d1/notes.pdf' } } })
    expect(r.deleted.sort()).toEqual(['campusDocuments/alice/d1/notes.pdf', 'postImages/alice/p.jpg'])
    r = await mc.onPostDeleted({ postId: 'p2', data: { userId: 'alice', file: { path: 'postDocuments/alice/old.pdf' } } })
    expect(r.deleted).toEqual(['postDocuments/alice/old.pdf'])
  })
  test("a post never deletes another user's image or one still used by another post", async () => {
    await db.doc('posts/other').set({ userId: 'alice', image: url('postImages/alice/shared-post.jpg') })
    const r = await mc.onPostDeleted({ postId: 'p3', data: { userId: 'alice', image: url('postImages/alice/shared-post.jpg') } })
    expect(r.deleted).toEqual([])
    const r2 = await mc.onPostDeleted({ postId: 'p4', data: { userId: 'alice', image: url('postImages/bob/bobs.jpg') } })
    expect(r2.deleted).toEqual([])
    expect(bucket.files.has('postImages/bob/bobs.jpg')).toBe(true)
  })
  test("a listing: its own photo only", async () => {
    expect((await mc.onProductDeleted({ productId: 'x1', data: { sellerId: 'alice', imageUrl: url('products/alice/item.jpg') } })).deleted).toEqual(['products/alice/item.jpg'])
    expect((await mc.onProductDeleted({ productId: 'x2', data: { sellerId: 'alice', imageUrl: url('products/bob/bobitem.jpg') } })).deleted).toEqual([])
  })
  test('a Lost & Found item: by stored path, or by URL for older items', async () => {
    expect((await mc.onLostFoundDeleted({ itemId: 'l1', data: { createdBy: 'alice', imagePath: 'lostFound/alice/keys.jpg' } })).deleted).toEqual(['lostFound/alice/keys.jpg'])
    expect((await mc.onLostFoundDeleted({ itemId: 'l2', data: { createdBy: 'alice', imageUrl: url('lostFound/alice/wallet.jpg') } })).deleted).toEqual(['lostFound/alice/wallet.jpg'])
  })
})

describe('stories', () => {
  test("a deleted story's media (own folder only), views and likes are removed", async () => {
    await db.doc('storyViews/s1_bob').set({ storyId: 's1', viewerUid: 'bob' })
    await db.doc('storyLikes/s1_bob').set({ storyId: 's1', uid: 'bob' })
    await db.doc('storyViews/other_bob').set({ storyId: 'other', viewerUid: 'bob' })
    const r = await mc.onStoryDeleted({ storyId: 's1', data: { userId: 'alice', storagePath: 'stories/alice/s1/x.jpg' } })
    expect(r.deleted).toEqual(['stories/alice/s1/x.jpg'])
    expect((await db.doc('storyViews/s1_bob').get()).exists).toBe(false)
    expect((await db.doc('storyLikes/s1_bob').get()).exists).toBe(false)
    expect((await db.doc('storyViews/other_bob').get()).exists).toBe(true)
    const r2 = await mc.onStoryDeleted({ storyId: 's2', data: { userId: 'mallory', storagePath: 'stories/alice/s1/x.jpg' } })
    expect(r2.deleted).toEqual([])
  })
})

describe('idempotency and retries', () => {
  test('a duplicate event for an already-cleaned item is harmless', async () => {
    const ev = { chatId: 'c1', messageId: 'm1', data: { senderId: 'alice', imageUrl: url('chatMedia/c1/alice/photo.jpg') } }
    await mc.onMessageDeleted(ev)
    await expect(mc.onMessageDeleted(ev)).resolves.toBeTruthy()
    expect(bucket.files.has('chatMedia/c1/alice/photo.jpg')).toBe(false)
  })
  test('a transient Storage failure throws (so the trigger retries) and the retry succeeds', async () => {
    bucket = fakeBucket(ALL, { failFirstDelete: true })
    mc = makeMediaCleanup({ db, bucket })
    const ev = { productId: 'x1', data: { sellerId: 'alice', imageUrl: url('products/alice/item.jpg') } }
    await expect(mc.onProductDeleted(ev)).rejects.toThrow(/storage unavailable/)
    expect(bucket.files.has('products/alice/item.jpg')).toBe(true)
    expect((await mc.onProductDeleted(ev)).deleted).toEqual(['products/alice/item.jpg'])
  })
})
