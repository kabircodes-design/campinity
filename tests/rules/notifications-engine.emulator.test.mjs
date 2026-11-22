// Server-authoritative notifications: engine + triggers + rules.
// Local Firestore emulator only; FCM is a recording fake.
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { initializeApp, deleteApp } from 'firebase/app'
import { connectFirestoreEmulator, deleteDoc, doc, getDoc, getFirestore, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore'

const here = path.dirname(fileURLToPath(import.meta.url))
const FUNCTIONS = path.join(here, '..', '..', 'functions', 'functions')
const require = createRequire(path.join(FUNCTIONS, 'index.js'))
const PORT = Number(process.env.FIRESTORE_EMULATOR_PORT || 8089)
const PROJECT = 'demo-campinity-rules'
process.env.FIRESTORE_EMULATOR_HOST = `127.0.0.1:${PORT}`
const admin = require('firebase-admin')
const { FieldValue } = require('firebase-admin/firestore')
const { makeNotificationEngine, inQuietHours } = require(path.join(FUNCTIONS, 'notifications', 'engine.js'))
const { makeNotificationTriggers, messagePreview } = require(path.join(FUNCTIONS, 'notifications', 'triggers.js'))
const adminApp = admin.initializeApp({ projectId: PROJECT }, 'notif-engine-test')
const adb = adminApp.firestore()

// 2026-01-01 12:00 UTC = 17:30 in India (Asia/Kolkata).
let NOW = Date.UTC(2026, 0, 1, 12, 0)
const sent = []
const messaging = {
  async sendEachForMulticast(msg) {
    sent.push(msg)
    return {
      successCount: msg.tokens.filter((t) => !t.startsWith('dead')).length,
      failureCount: msg.tokens.filter((t) => t.startsWith('dead')).length,
      responses: msg.tokens.map((t) => (t.startsWith('dead') ? { success: false, error: { code: 'messaging/registration-token-not-registered' } } : { success: true }))
    }
  }
}
const engine = makeNotificationEngine({ db: adb, messaging, FieldValue, now: () => NOW, callActionUrl: 'https://example.test/callAction' })
const T = makeNotificationTriggers({ db: adb, engine })

const apps = []
const clients = {}
function as(uid) {
  if (clients[uid]) return clients[uid]
  const a = initializeApp({ projectId: PROJECT, apiKey: 'k' }, `ne-${uid}-${apps.length}`)
  apps.push(a)
  const c = getFirestore(a)
  connectFirestoreEmulator(c, '127.0.0.1', PORT, { mockUserToken: { user_id: uid, sub: uid } })
  return (clients[uid] = c)
}
const denied = (p) => expect(p).rejects.toMatchObject({ code: 'permission-denied' })
const ok = (p) => expect(p).resolves.toBeUndefined()

async function inbox(uid) {
  const snap = await adb.collection(`users/${uid}/notifications`).get()
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }))
}
const pushesTo = (uid) => sent.filter((m) => m.tokens.includes(`tok-${uid}`))
const user = (uid, extra = {}) => adb.doc(`users/${uid}`).set({ displayName: uid[0].toUpperCase() + uid.slice(1) + ' Real', username: uid, avatar: `https://img.test/${uid}.png`, ...extra })

beforeEach(async () => {
  await fetch(`http://127.0.0.1:${PORT}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' })
  sent.length = 0
  NOW = Date.UTC(2026, 0, 1, 12, 0)
  for (const u of ['alice', 'bob', 'cy', 'dan']) {
    await user(u)
    await adb.doc(`users/${u}/devices/d1`).set({ enabled: true, fcmToken: `tok-${u}` })
  }
  await adb.doc('posts/p1').set({ userId: 'alice', text: 'Hello campus', likedBy: [], mentions: [] })
})
afterAll(async () => { await Promise.all(apps.map((a) => deleteApp(a))); await adminApp.delete() })

describe('rules: inboxes are server-written', () => {
  test('nobody can create a notification, in anyone’s inbox', async () => {
    const forged = { type: 'like', actorUid: 'bob', actorName: 'Campinity Admin', actorAvatar: 'https://evil.test/a.png', postId: 'p1', read: false, createdAt: serverTimestamp() }
    await denied(setDoc(doc(as('bob'), 'users/alice/notifications/x'), forged))
    await denied(setDoc(doc(as('alice'), 'users/alice/notifications/x'), { ...forged, actorUid: 'alice', type: 'badge' }))
  })
  test('the owner reads, marks read and deletes; nothing else', async () => {
    await engine.notify({ recipientUid: 'alice', type: 'follow', actorUid: 'bob' })
    const [n] = await inbox('alice')
    const ref = (c) => doc(c, `users/alice/notifications/${n.id}`)
    await denied(getDoc(ref(as('bob'))))
    await expect(getDoc(ref(as('alice')))).resolves.toBeTruthy()
    await denied(updateDoc(ref(as('alice')), { actorName: 'Someone else' }))
    await denied(updateDoc(ref(as('alice')), { read: 'yes' }))
    await denied(updateDoc(ref(as('bob')), { read: true }))
    await ok(updateDoc(ref(as('alice')), { read: true }))
    await denied(deleteDoc(ref(as('bob'))))
    await ok(deleteDoc(ref(as('alice'))))
  })
})

describe('rules: community announcements', () => {
  beforeEach(async () => {
    await adb.doc('communities/c1').set({ name: 'Robotics Club', ownerId: 'alice', admins: ['bob'], moderators: [] })
  })
  const post = (uid, data) => setDoc(doc(as(uid), 'communities/c1/announcements', `a-${uid}`), { authorUid: uid, text: 'Meetup at 5', createdAt: serverTimestamp(), ...data })
  test('owner and admins can post one', async () => {
    await ok(post('alice'))
    await ok(post('bob'))
  })
  test('members cannot, and posts are validated', async () => {
    await denied(post('cy'))
    await denied(post('alice', { authorUid: 'bob' }))
    await denied(post('alice', { text: 'x'.repeat(281) }))
    await denied(post('alice', { text: '' }))
    await denied(post('alice', { pinned: true }))
  })
  test('announcements are immutable', async () => {
    await ok(post('alice'))
    await denied(updateDoc(doc(as('alice'), 'communities/c1/announcements/a-alice'), { text: 'changed' }))
  })
})

describe('engine: identity, grouping, idempotency', () => {
  test('names and pictures come from the server, not from the client', async () => {
    await T.onPostWritten({ before: { userId: 'alice', likedBy: [] }, after: { userId: 'alice', likedBy: ['bob'] }, params: { postId: 'p1' }, eventId: 'e1' })
    const [n] = await inbox('alice')
    expect(n).toMatchObject({ type: 'like', actorUid: 'bob', actorName: 'Bob Real', actorAvatar: 'https://img.test/bob.png', postId: 'p1', read: false, route: '/post/p1', server: true })
    expect(pushesTo('alice')).toHaveLength(1)
    expect(pushesTo('alice')[0]).toMatchObject({ notification: { title: 'New like', body: 'Bob Real liked your post' }, android: { notification: { channelId: 'campinity_social', icon: 'ic_stat_notify' } } })
  })
  test('likes group into one entry ("Cy Real and 1 other"), retries change nothing', async () => {
    const like = (before, after) => T.onPostWritten({ before: { userId: 'alice', likedBy: before }, after: { userId: 'alice', likedBy: after }, params: { postId: 'p1' }, eventId: 'e' })
    await like([], ['bob'])
    await like(['bob'], ['bob', 'cy'])
    await like([], ['bob']) // redelivered event
    const list = await inbox('alice')
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({ actorCount: 2, actorName: 'Cy Real', actorUids: ['cy', 'bob'] })
    expect(pushesTo('alice').map((m) => m.notification.body)).toEqual(['Bob Real liked your post', 'Cy Real and 1 other liked your post'])
    expect(new Set(pushesTo('alice').map((m) => m.android.notification.tag)).size).toBe(1) // replaces, doesn't stack
  })
  test('after the user reads a group, a new like starts it fresh and unread', async () => {
    await engine.notify({ recipientUid: 'alice', type: 'like', actorUid: 'bob', data: { postId: 'p1' } })
    const [n] = await inbox('alice')
    await adb.doc(`users/alice/notifications/${n.id}`).update({ read: true })
    await engine.notify({ recipientUid: 'alice', type: 'like', actorUid: 'cy', data: { postId: 'p1' } })
    const [m] = await inbox('alice')
    expect(m).toMatchObject({ read: false, actorCount: 1, actorUids: ['cy'] })
  })
  test('no notification for your own action', async () => {
    await T.onPostWritten({ before: { userId: 'alice', likedBy: [] }, after: { userId: 'alice', likedBy: ['alice'] }, params: { postId: 'p1' }, eventId: 'e' })
    expect(await inbox('alice')).toHaveLength(0)
  })
  test('a follow is deduplicated (unfollow + refollow does not spam)', async () => {
    await T.onFollowCreated({ data: { followerId: 'bob', followingId: 'alice' } })
    await T.onFollowCreated({ data: { followerId: 'bob', followingId: 'alice' } })
    expect(await inbox('alice')).toHaveLength(1)
    expect(pushesTo('alice')).toHaveLength(1)
  })
  test('follow back is recognised', async () => {
    await adb.doc('follows/alice_bob').set({ followerId: 'alice', followingId: 'bob' })
    await T.onFollowCreated({ data: { followerId: 'bob', followingId: 'alice' } })
    const [n] = await inbox('alice')
    expect(n).toMatchObject({ type: 'follow_back', route: '/student/bob' })
  })
})

describe('engine: privacy', () => {
  test('blocks work in both directions', async () => {
    await adb.doc('users/alice/blockedUsers/bob').set({ uid: 'bob' })
    await engine.notify({ recipientUid: 'alice', type: 'follow', actorUid: 'bob' })
    await adb.doc('users/alice/blockedUsers/bob').delete()
    await adb.doc('users/bob/blockedUsers/alice').set({ uid: 'alice' })
    await engine.notify({ recipientUid: 'alice', type: 'follow', actorUid: 'bob' })
    expect(await inbox('alice')).toHaveLength(0)
    expect(sent).toHaveLength(0)
  })
  test('a category turned off stops both the feed entry and the push', async () => {
    await adb.doc('users/alice').update({ notificationPreferences: { likes: false } })
    expect(await engine.notify({ recipientUid: 'alice', type: 'like', actorUid: 'bob', data: { postId: 'p1' } })).toMatchObject({ skipped: 'preference-off' })
    expect(await inbox('alice')).toHaveLength(0)
    expect(sent).toHaveLength(0)
  })
  test('deleted accounts: nothing to a deleted recipient, nothing from a deleted actor', async () => {
    await adb.doc('users/dan').delete()
    expect(await engine.notify({ recipientUid: 'dan', type: 'follow', actorUid: 'bob' })).toMatchObject({ skipped: 'recipient-missing' })
    expect(await engine.notify({ recipientUid: 'alice', type: 'follow', actorUid: 'dan' })).toMatchObject({ skipped: 'actor-missing' })
  })
  test('suspended accounts cannot notify others', async () => {
    await adb.doc('users/bob').update({ moderationStatus: 'suspended' })
    expect(await engine.notify({ recipientUid: 'alice', type: 'follow', actorUid: 'bob' })).toMatchObject({ skipped: 'actor-suspended' })
  })
  test('preferences live in an owner-only settings doc and override the legacy profile field', async () => {
    await adb.doc('users/alice').update({ notificationPreferences: { follows: false } })
    expect(await engine.notify({ recipientUid: 'alice', type: 'follow', actorUid: 'bob' })).toMatchObject({ skipped: 'preference-off' })
    await ok(setDoc(doc(as('alice'), 'users/alice/settings/notifications'), { follows: true, quietHours: { enabled: true, start: '22:00', end: '07:00' }, timezone: 'Asia/Kolkata' }))
    expect((await engine.notify({ recipientUid: 'alice', type: 'follow', actorUid: 'bob' })).id).toBeTruthy()
    await denied(getDoc(doc(as('bob'), 'users/alice/settings/notifications')))
    await denied(setDoc(doc(as('bob'), 'users/alice/settings/notifications'), { follows: false }))
    await denied(setDoc(doc(as('alice'), 'users/alice/settings/other'), { follows: false }))
    await denied(setDoc(doc(as('alice'), 'users/alice/settings/notifications'), { follows: true, isAdmin: true }))
    await denied(setDoc(doc(as('alice'), 'users/alice/settings/notifications'), { quietHours: { enabled: true, start: '25:00', end: '07:00' } }))
  })
  test('message previews can be hidden from pushes', async () => {
    await adb.doc('chats/ab').set({ participants: ['alice', 'bob'], status: 'accepted' })
    await adb.doc('users/alice/settings/notifications').set({ messagePreviews: false })
    await T.onMessageCreated({ data: { senderId: 'bob', type: 'text', text: 'my secret' }, params: { chatId: 'ab', messageId: 'm1' } })
    expect(pushesTo('alice')[0].notification).toEqual({ title: 'Bob Real', body: 'New message' })
    expect(JSON.stringify(pushesTo('alice')[0])).not.toContain('my secret')
  })
  test('quiet hours: silent channel, calls still ring', async () => {
    await adb.doc('users/alice/settings/notifications').set({ quietHours: { enabled: true, start: '17:00', end: '07:00' }, timezone: 'Asia/Kolkata' })
    await engine.notify({ recipientUid: 'alice', type: 'follow', actorUid: 'bob' })
    expect(pushesTo('alice')[0].android.notification).toMatchObject({ channelId: 'campinity_quiet', vibrateTimings: ['0s'] })
    expect(pushesTo('alice')[0].android.notification.sound).toBeUndefined()
    const ring = await engine.ringCall({ recipientUid: 'alice', callerUid: 'bob', callId: 'c1' })
    expect(ring.sent).toBe(1)
  })
  test('quiet-hours maths across midnight and in other time zones', () => {
    const q = { quietHours: { enabled: true, start: '22:00', end: '07:00' }, timezone: 'Asia/Kolkata' }
    expect(inQuietHours(q, Date.UTC(2026, 0, 1, 17, 0))).toBe(true) // 22:30 IST
    expect(inQuietHours(q, Date.UTC(2026, 0, 1, 1, 0))).toBe(true) // 06:30 IST
    expect(inQuietHours(q, Date.UTC(2026, 0, 1, 2, 0))).toBe(false) // 07:30 IST
    expect(inQuietHours({ ...q, timezone: 'Europe/London' }, Date.UTC(2026, 0, 1, 17, 0))).toBe(false)
    expect(inQuietHours({ ...q, timezone: 'Not/AZone' }, Date.UTC(2026, 0, 1, 17, 0))).toBe(true) // falls back to IST
  })
  test('dead device tokens are disabled', async () => {
    await adb.doc('users/alice/devices/d2').set({ enabled: true, fcmToken: 'dead-1' })
    await engine.notify({ recipientUid: 'alice', type: 'follow', actorUid: 'bob' })
    expect((await adb.doc('users/alice/devices/d2').get()).data()).toMatchObject({ enabled: false, disabledReason: 'token-invalid' })
    expect((await adb.doc('users/alice/devices/d1').get()).data().enabled).toBe(true)
  })
})

describe('triggers: comments, replies, mentions', () => {
  test('a comment notifies the post owner; a mention notifies the mentioned user once', async () => {
    await T.onCommentWritten({ before: null, after: { userId: 'bob', text: 'Nice! @cy', mentions: ['cy', 'alice'], parentCommentId: null }, params: { postId: 'p1', commentId: 'c1' } })
    expect((await inbox('alice')).map((n) => n.type)).toEqual(['comment'])
    expect(await inbox('cy')).toMatchObject([{ type: 'mention', postId: 'p1', commentId: 'c1', commentPreview: 'Nice! @cy', route: '/post/p1#comment-c1' }])
  })
  test('a reply notifies the parent comment author, not the post owner', async () => {
    await adb.doc('posts/p1/comments/c0').set({ userId: 'cy', text: 'first' })
    await T.onCommentWritten({ before: null, after: { userId: 'bob', text: 'agreed', mentions: [], parentCommentId: 'c0' }, params: { postId: 'p1', commentId: 'c2' } })
    expect(await inbox('cy')).toMatchObject([{ type: 'reply', preview: 'agreed' }])
    expect(await inbox('alice')).toHaveLength(0)
  })
  test('comment likes and pins', async () => {
    const before = { userId: 'cy', text: 't', likedBy: [], pinned: false }
    await T.onCommentWritten({ before, after: { ...before, likedBy: ['bob'], pinned: true }, params: { postId: 'p1', commentId: 'c0' } })
    expect((await inbox('cy')).map((n) => n.type).sort()).toEqual(['comment_like', 'pin'])
    expect((await inbox('cy')).find((n) => n.type === 'pin').actorUid).toBe('alice') // the post owner, from the post
  })
  test('mentions in a new post', async () => {
    await T.onPostWritten({ before: null, after: { userId: 'alice', text: 'Hi @bob', mentions: ['bob', 'alice'], likedBy: [] }, params: { postId: 'p2' }, eventId: 'ev-p2' })
    await T.onPostWritten({ before: null, after: { userId: 'alice', text: 'Hi @bob', mentions: ['bob', 'alice'], likedBy: [] }, params: { postId: 'p2' }, eventId: 'ev-p2' })
    expect(await inbox('bob')).toMatchObject([{ type: 'mention', postId: 'p2' }])
    expect(await inbox('alice')).toHaveLength(0)
  })
})

describe('triggers: messages and requests', () => {
  test('a direct message pushes on the messages channel with the text, no feed entry', async () => {
    await adb.doc('chats/ab').set({ participants: ['alice', 'bob'], status: 'accepted' })
    await T.onMessageCreated({ data: { senderId: 'bob', type: 'text', text: 'see you at 5' }, params: { chatId: 'ab', messageId: 'm1' } })
    expect(await inbox('alice')).toHaveLength(0)
    expect(pushesTo('alice')[0]).toMatchObject({ notification: { title: 'Bob Real', body: 'see you at 5' }, data: { type: 'message', chatId: 'ab', route: '/messages/ab' }, android: { priority: 'high', collapseKey: 'chat_ab', notification: { channelId: 'campinity_messages', tag: 'chat:ab' } } })
    expect(pushesTo('bob')).toHaveLength(0)
  })
  test('group messages show the group; muted chats stay silent', async () => {
    await adb.doc('chats/g1').set({ type: 'group', groupName: 'Hostel B', participants: ['alice', 'bob', 'cy'], mutedBy: ['cy'], status: 'accepted' })
    await T.onMessageCreated({ data: { senderId: 'bob', type: 'image', text: '' }, params: { chatId: 'g1', messageId: 'm1' } })
    expect(pushesTo('alice')[0].notification).toEqual({ title: 'Hostel B', body: 'Bob Real: 📷 Photo' })
    expect(pushesTo('cy')).toHaveLength(0)
  })
  test('message requests and acceptance', async () => {
    const pending = { participants: ['bob', 'alice'], status: 'pending', requestedBy: 'bob' }
    await T.onChatWritten({ before: null, after: pending, params: { chatId: 'ab' } })
    await adb.doc('chats/ab').set(pending)
    await T.onMessageCreated({ data: { senderId: 'bob', type: 'text', text: 'hi' }, params: { chatId: 'ab', messageId: 'm1' } })
    expect(await inbox('alice')).toMatchObject([{ type: 'message_request', route: '/messages/requests' }])
    expect(pushesTo('alice')).toHaveLength(1) // the request, not a second message push
    await T.onChatWritten({ before: pending, after: { ...pending, status: 'accepted' }, params: { chatId: 'ab' } })
    expect(await inbox('bob')).toMatchObject([{ type: 'message_request_accepted', actorUid: 'alice', route: '/messages/ab' }])
  })
  test('call-log messages do not push', async () => {
    await adb.doc('chats/ab').set({ participants: ['alice', 'bob'], status: 'accepted' })
    await T.onMessageCreated({ data: { senderId: 'bob', type: 'call', callOutcome: 'missed' }, params: { chatId: 'ab', messageId: 'm1' } })
    expect(sent).toHaveLength(0)
  })
  test('Lost & Found claims are verified against the item owner', async () => {
    await adb.doc('chats/ab').set({ participants: ['alice', 'bob'], status: 'accepted' })
    await adb.doc('lostFound/i1').set({ createdBy: 'alice', title: 'Blue water bottle' })
    await adb.doc('lostFound/i2').set({ createdBy: 'cy', title: 'Not Alice’s' })
    await T.onMessageCreated({ data: { senderId: 'bob', type: 'text', text: 'mine!', context: { kind: 'lostFoundClaim', itemId: 'i1' } }, params: { chatId: 'ab', messageId: 'm1' } })
    await T.onMessageCreated({ data: { senderId: 'bob', type: 'text', text: 'x', context: { kind: 'lostFoundClaim', itemId: 'i2' } }, params: { chatId: 'ab', messageId: 'm2' } })
    expect(await inbox('alice')).toMatchObject([{ type: 'lostFoundClaim', itemId: 'i1', itemTitle: 'Blue water bottle', route: '/lost-found?item=i1' }])
  })
  test('Marketplace enquiries name the real listing', async () => {
    await adb.doc('chats/ab').set({ participants: ['alice', 'bob'], status: 'accepted' })
    await adb.doc('products/pr1').set({ sellerId: 'alice', name: 'Calculator fx-991' })
    await T.onMessageCreated({ data: { senderId: 'bob', type: 'text', text: 'available?', context: { kind: 'marketplaceEnquiry', productId: 'pr1' } }, params: { chatId: 'ab', messageId: 'm1' } })
    const [n] = await inbox('alice')
    expect(n).toMatchObject({ type: 'marketplace_enquiry', productName: 'Calculator fx-991', route: '/messages/ab', category: 'marketplace' })
  })
  test('shares in a 1:1 chat get a feed entry (the message push covers the alert)', async () => {
    await adb.doc('chats/ab').set({ participants: ['alice', 'bob'], status: 'accepted' })
    await T.onMessageCreated({ data: { senderId: 'bob', type: 'post_share', text: '', sharedPayload: { referenceId: 'p9', referenceType: 'post', preview: { title: 'Fest' } } }, params: { chatId: 'ab', messageId: 'm1' } })
    expect(await inbox('alice')).toMatchObject([{ type: 'share', entityType: 'post', entityId: 'p9', route: '/post/p9' }])
    expect(pushesTo('alice')).toHaveLength(1)
    expect(pushesTo('alice')[0].notification.body).toBe('Shared: Fest')
  })
  test('message preview text', () => {
    expect(messagePreview({ type: 'voice' })).toBe('🎤 Voice message')
    expect(messagePreview({ type: 'file', fileName: 'notes.pdf' })).toBe('📎 notes.pdf')
  })
})

describe('triggers: stories', () => {
  test('story likes and replies go to the real story owner', async () => {
    await adb.doc('stories/s1').set({ userId: 'alice' })
    await T.onStoryLikeCreated({ data: { storyId: 's1', uid: 'bob', storyOwnerUid: 'cy' } }) // owner field is ignored
    await T.onStoryCommentCreated({ data: { uid: 'cy', text: 'so cool' }, params: { storyId: 's1', commentId: 'k1' } })
    expect((await inbox('alice')).map((n) => n.type).sort()).toEqual(['story_comment', 'story_like'])
    expect(await inbox('cy')).toHaveLength(0)
  })
})

describe('calls', () => {
  test('an incoming call rings with a data-only, high-priority push and a decline token', async () => {
    await T.onCallCreated({ data: { callerUid: 'bob', calleeUid: 'alice', chatId: 'ab', type: 'video', status: 'ringing' }, params: { callId: 'call1' } })
    const [m] = pushesTo('alice')
    expect(m.notification).toBeUndefined()
    expect(m.android).toMatchObject({ priority: 'high', ttl: 45000 })
    expect(m.data).toMatchObject({ type: 'call_incoming', callId: 'call1', callType: 'video', callerName: 'Bob Real', callerAvatar: 'https://img.test/bob.png', declineUrl: 'https://example.test/callAction', route: '/messages/ab' })
    expect(await engine.verifyCallActionToken(m.data.declineToken)).toMatchObject({ callId: 'call1', uid: 'alice', action: 'decline', collection: 'calls' })
  })
  test('decline tokens cannot be forged, reused for another call, or used late', async () => {
    const token = await engine.issueCallActionToken({ callId: 'call1', uid: 'alice' })
    const [payload, mac] = token.split('.')
    const other = Buffer.from(JSON.stringify({ c: 'call2', u: 'alice', a: 'decline', k: 'calls', e: NOW + 60000 })).toString('base64url')
    expect(await engine.verifyCallActionToken(`${other}.${mac}`)).toBeNull()
    expect(await engine.verifyCallActionToken(`${payload}.${mac.slice(0, -2)}xx`)).toBeNull()
    expect(await engine.verifyCallActionToken('garbage')).toBeNull()
    NOW += 3 * 60 * 1000
    expect(await engine.verifyCallActionToken(token)).toBeNull()
  })
  test('blocked callers never ring', async () => {
    await adb.doc('users/alice/blockedUsers/bob').set({ uid: 'bob' })
    await T.onCallCreated({ data: { callerUid: 'bob', calleeUid: 'alice', chatId: 'ab', type: 'voice', status: 'ringing' }, params: { callId: 'call1' } })
    expect(sent).toHaveLength(0)
  })
  test('answered: ringing stops; unanswered: ringing stops and a missed call is recorded', async () => {
    const ringing = { callerUid: 'bob', calleeUid: 'alice', chatId: 'ab', type: 'voice', status: 'ringing' }
    await T.onCallUpdated({ before: ringing, after: { ...ringing, status: 'active' }, params: { callId: 'c1' } })
    expect(pushesTo('alice').map((m) => m.data.type)).toEqual(['call_cancel'])
    expect(await inbox('alice')).toHaveLength(0)
    await T.onCallUpdated({ before: ringing, after: { ...ringing, status: 'missed' }, params: { callId: 'c2' } })
    await T.onCallUpdated({ before: ringing, after: { ...ringing, status: 'missed' }, params: { callId: 'c2' } }) // retry
    expect(await inbox('alice')).toMatchObject([{ type: 'call_missed', callId: 'c2', route: '/messages/ab' }])
    expect(pushesTo('alice').filter((m) => m.notification).map((m) => m.notification.body)).toEqual(['Missed voice call from Bob Real'])
  })
  test('a call left ringing becomes missed (backstop)', async () => {
    await adb.doc('calls/old').set({ callerUid: 'bob', calleeUid: 'alice', status: 'ringing', createdAt: new Date(NOW - 5 * 60 * 1000) })
    await adb.doc('calls/new').set({ callerUid: 'bob', calleeUid: 'alice', status: 'ringing', createdAt: new Date(NOW - 10 * 1000) })
    expect(await T.expireStaleRings({ nowMs: NOW })).toBe(1)
    expect((await adb.doc('calls/old').get()).data().status).toBe('missed')
    expect((await adb.doc('calls/new').get()).data().status).toBe('ringing')
  })
  test('group calls ring real members only, and record missed calls for people who never answered', async () => {
    await adb.doc('chats/g1').set({ type: 'group', groupName: 'Hostel B', participants: ['alice', 'bob', 'cy'], status: 'accepted' })
    await T.onGroupCallCreated({ data: { hostUid: 'bob', chatId: 'g1', type: 'voice', status: 'ringing', participantUids: ['bob', 'alice', 'cy', 'dan'] }, params: { callId: 'gc1' } })
    expect(sent.filter((m) => m.data.type === 'group_call_incoming').map((m) => m.tokens[0]).sort()).toEqual(['tok-alice', 'tok-cy'])
    await adb.doc('groupCalls/gc1/participants/cy').set({ uid: 'cy', state: 'joined' })
    const call = { hostUid: 'bob', chatId: 'g1', type: 'voice', participantUids: ['bob', 'alice', 'cy', 'dan'] }
    await T.onGroupCallUpdated({ before: { ...call, status: 'active' }, after: { ...call, status: 'ended' }, params: { callId: 'gc1' } })
    expect(await inbox('alice')).toMatchObject([{ type: 'group_call_missed', groupName: 'Hostel B' }])
    expect(await inbox('cy')).toHaveLength(0)
    expect(await inbox('dan')).toHaveLength(0)
  })
})

describe('communities', () => {
  beforeEach(async () => {
    await adb.doc('communities/c1').set({ name: 'Robotics Club', ownerId: 'alice', admins: [], icon: 'https://img.test/robo.png' })
    for (const u of ['alice', 'bob', 'cy', 'dan']) await adb.doc(`communityMembers/c1_${u}`).set({ uid: u, communityId: 'c1', role: u === 'alice' ? 'owner' : 'member' })
  })
  test('join approval (request deleted + membership exists) shows the community, not a person', async () => {
    await T.onCommunityRequestDeleted({ data: { status: 'pending', uid: 'bob', communityId: 'c1' }, params: { requestId: 'c1_bob' } })
    await T.onCommunityRequestDeleted({ data: { status: 'pending', uid: 'zed', communityId: 'c1' }, params: { requestId: 'c1_zed' } }) // rejected: no membership
    expect(await inbox('bob')).toMatchObject([{ type: 'community_join_approved', actorName: 'Robotics Club', actorAvatar: 'https://img.test/robo.png', actorUid: null, route: '/community/c1' }])
  })
  test('role changes', async () => {
    await T.onCommunityMemberUpdated({ before: { uid: 'bob', communityId: 'c1', role: 'member' }, after: { uid: 'bob', communityId: 'c1', role: 'moderator' } })
    expect(await inbox('bob')).toMatchObject([{ type: 'community_role_changed', newRole: 'moderator' }])
  })
  test('announcements fan out to members, skipping the author, muted and blocked members', async () => {
    await adb.doc('users/cy/mutedCommunities/c1').set({ communityId: 'c1' })
    await adb.doc('users/dan/blockedUsers/alice').set({ uid: 'alice' })
    await T.onCommunityAnnouncementCreated({ data: { authorUid: 'alice', text: 'Meetup at 5 in Lab 2' }, params: { communityId: 'c1', announcementId: 'a1' } })
    expect(await inbox('bob')).toMatchObject([{ type: 'announcement', communityName: 'Robotics Club', message: 'Meetup at 5 in Lab 2', actorName: 'Alice Real' }])
    expect(await inbox('alice')).toHaveLength(0)
    expect(await inbox('cy')).toHaveLength(0)
    expect(await inbox('dan')).toHaveLength(0)
    expect(pushesTo('bob')[0].android.notification.channelId).toBe('campinity_campus')
  })
  test('a non-admin announcement is ignored even if it got written', async () => {
    await T.onCommunityAnnouncementCreated({ data: { authorUid: 'bob', text: 'fake' }, params: { communityId: 'c1', announcementId: 'a2' } })
    expect(await inbox('cy')).toHaveLength(0)
  })
})

describe('system and achievements', () => {
  test('badges, level-ups and streak milestones (once each)', async () => {
    await T.onBadgeEarned({ params: { uid: 'alice', badgeId: 'week_streak' } })
    await T.onBadgeEarned({ params: { uid: 'alice', badgeId: 'week_streak' } })
    await T.onProgressUpdated({ before: { level: 4, currentStreak: 6 }, after: { level: 5, currentStreak: 7 }, params: { uid: 'alice' } })
    await T.onProgressUpdated({ before: { level: 5, currentStreak: 7 }, after: { level: 5, currentStreak: 8 }, params: { uid: 'alice' } })
    const list = await inbox('alice')
    expect(list.map((n) => n.type).sort()).toEqual(['badge', 'level_up', 'streak'])
    expect(list.find((n) => n.type === 'badge')).toMatchObject({ badgeLabel: '7-Day Streak', actorName: 'Campinity', route: '/badges' })
    expect(list.find((n) => n.type === 'level_up')).toMatchObject({ newLevel: 5, levelTitle: 'Explorer', route: '/progress' })
  })
  test('campus announcements respect the Campus preference', async () => {
    await adb.doc('users/bob').update({ notificationPreferences: { campus: false } })
    await engine.notifyMany(['alice', 'bob'], { type: 'campus_announcement', data: { title: 'Holiday', message: 'Campus closed Friday' }, preview: 'Campus closed Friday' })
    const [n] = await inbox('alice')
    expect(n).toMatchObject({ type: 'campus_announcement', message: 'Campus closed Friday', route: `/notifications/${n.id}` })
    expect(await inbox('bob')).toHaveLength(0)
  })
  test('verification results', async () => {
    await engine.notify({ recipientUid: 'alice', type: 'verification_approved' })
    expect(await inbox('alice')).toMatchObject([{ type: 'verification_approved', route: '/settings/account', category: 'campus' }])
  })
})
