/**
 * Deletes a document's uploaded files when the document is deleted
 * (Firestore onDocumentDeleted triggers: messages, posts, Marketplace
 * listings, Lost & Found items).
 *
 * Before: deleting any of these removed only the document; its photo/file
 * stayed in Storage, still reachable through its download link.
 *
 * SAFETY — a file is deleted only when ALL of these hold:
 *   1. Its path is inside the deleted document OWNER's own folder for that
 *      kind of content (e.g. chatMedia/{thisChat}/{sender}/, products/{seller}/).
 *      Anything else (a shared post/story preview, another user's file, a
 *      URL to another bucket or site) is never touched.
 *   2. Nothing else still references it: the chat's current group photo, or
 *      another message/post/listing using the same file.
 *   3. The path is well formed (no "..", no empty segments).
 * Deletes ignore "not found", so retries and duplicate events are harmless.
 */

function makeMediaCleanup({ db, bucket, log = () => {} }) {
  /**
   * Storage object path from a Firebase download URL (…/o/<encoded path>?…),
   * or the value itself when it is already a bare Storage path (new private
   * uploads store paths, not links).
   */
  function pathFromUrl(url) {
    if (typeof url !== 'string') return null
    if (!/^[a-z][a-z0-9+.-]*:/i.test(url) && /^[A-Za-z][\w-]*\//.test(url)) return url
    const m = url.match(/\/v0\/b\/([^/]+)\/o\/([^?#]+)/)
    if (!m) return null
    if (bucket && bucket.name && m[1] !== bucket.name) return null // another bucket: not ours to delete
    try {
      return decodeURIComponent(m[2])
    } catch {
      return null
    }
  }

  function isSafe(path, prefix) {
    return typeof path === 'string' && path.startsWith(prefix) && path.length > prefix.length &&
      !path.includes('..') && !path.includes('//') && !path.endsWith('/')
  }

  async function referencedElsewhere(checks) {
    for (const check of checks) {
      if (await check()) return true
    }
    return false
  }

  async function remove(path, out) {
    await bucket.file(path).delete({ ignoreNotFound: true })
    out.deleted.push(path)
  }

  /** Common driver: candidates = [{ path, url? }], prefix, extra reference checks. */
  async function cleanup(candidates, prefix, checksFor) {
    const out = { deleted: [], skipped: [] }
    for (const c of candidates) {
      if (!c.path) continue
      if (!isSafe(c.path, prefix)) {
        out.skipped.push({ path: c.path, reason: 'outside-owner-folder' })
        continue
      }
      if (await referencedElsewhere(checksFor(c))) {
        out.skipped.push({ path: c.path, reason: 'still-referenced' })
        continue
      }
      await remove(c.path, out)
    }
    return out
  }

  const othersWith = (query, selfPath) => async () => (await query.limit(2).get()).docs.some((d) => d.ref.path !== selfPath)

  async function onMessageDeleted({ chatId, messageId, data }) {
    const sender = data && data.senderId
    if (!chatId || !sender) return { deleted: [], skipped: [] }
    const self = `chats/${chatId}/messages/${messageId}`
    const msgs = db.collection('chats').doc(chatId).collection('messages')
    const candidates = ['imageUrl', 'fileUrl'].filter((f) => typeof data[f] === 'string').map((f) => ({ field: f, url: data[f], path: pathFromUrl(data[f]) }))
    return cleanup(candidates, `chatMedia/${chatId}/${sender}/`, (c) => [
      async () => {
        const chat = await db.collection('chats').doc(chatId).get()
        const avatar = chat.exists ? chat.data().groupAvatar : ''
        return typeof avatar === 'string' && avatar !== '' && (avatar === c.url || pathFromUrl(avatar) === c.path)
      },
      othersWith(msgs.where('imageUrl', '==', c.url), self),
      othersWith(msgs.where('fileUrl', '==', c.url), self)
    ])
  }

  async function onPostDeleted({ postId, data }) {
    const owner = data && data.userId
    if (!owner) return { deleted: [], skipped: [] }
    const self = `posts/${postId}`
    const out = { deleted: [], skipped: [] }
    const merge = (r) => { out.deleted.push(...r.deleted); out.skipped.push(...r.skipped) }
    if (typeof data.image === 'string') {
      merge(await cleanup([{ url: data.image, path: pathFromUrl(data.image) }], `postImages/${owner}/`, (c) => [
        othersWith(db.collection('posts').where('image', '==', c.url), self)
      ]))
    }
    const file = data.file || null
    if (file && typeof file.storagePath === 'string') {
      merge(await cleanup([{ path: file.storagePath }], `campusDocuments/${owner}/`, (c) => [
        othersWith(db.collection('posts').where('file.storagePath', '==', c.path), self)
      ]))
    } else if (file && typeof file.path === 'string') {
      merge(await cleanup([{ path: file.path }], `postDocuments/${owner}/`, (c) => [
        othersWith(db.collection('posts').where('file.path', '==', c.path), self)
      ]))
    }
    return out
  }

  async function onProductDeleted({ productId, data }) {
    const owner = data && data.sellerId
    // Every photo of the listing (cover + Marketplace gallery), de-duplicated.
    const urls = [...new Set([data && data.imageUrl, ...((data && Array.isArray(data.images)) ? data.images : [])].filter((u) => typeof u === 'string' && u))]
    if (!owner || !urls.length) return { deleted: [], skipped: [] }
    return cleanup(urls.map((url) => ({ url, path: pathFromUrl(url) })), `products/${owner}/`, (c) => [
      othersWith(db.collection('products').where('imageUrl', '==', c.url), `products/${productId}`),
      othersWith(db.collection('products').where('images', 'array-contains', c.url), `products/${productId}`)
    ])
  }

  async function onLostFoundDeleted({ itemId, data }) {
    const owner = data && data.createdBy
    if (!owner) return { deleted: [], skipped: [] }
    const path = typeof data.imagePath === 'string' ? data.imagePath : pathFromUrl(data.imageUrl)
    if (!path) return { deleted: [], skipped: [] }
    return cleanup([{ path }], `lostFound/${owner}/`, (c) => [
      othersWith(db.collection('lostFound').where('imagePath', '==', c.path), `lostFound/${itemId}`)
    ])
  }

  /**
   * A story was deleted (owner, admin removal, retention): its own media file
   * (only inside stories/{owner}/) and its view/like records.
   */
  async function onStoryDeleted({ storyId, data }) {
    const owner = data && data.userId
    if (!owner) return { deleted: [], skipped: [] }
    const path = typeof data.storagePath === 'string' && data.storagePath ? data.storagePath : pathFromUrl(data.mediaUrl)
    const out = path
      ? await cleanup([{ path }], `stories/${owner}/`, (c) => [
        othersWith(db.collection('stories').where('storagePath', '==', c.path), `stories/${storyId}`)
      ])
      : { deleted: [], skipped: [] }
    for (const coll of ['storyViews', 'storyLikes', 'storyReactions']) {
      for (;;) {
        const snap = await db.collection(coll).where('storyId', '==', storyId).limit(300).get()
        if (snap.empty) break
        const batch = db.batch()
        snap.docs.forEach((d) => batch.delete(d.ref))
        await batch.commit()
        if (snap.size < 300) break
      }
    }
    return out
  }

  return { onMessageDeleted, onPostDeleted, onProductDeleted, onLostFoundDeleted, onStoryDeleted, _internal: { pathFromUrl, isSafe }, log }
}

module.exports = { makeMediaCleanup }
