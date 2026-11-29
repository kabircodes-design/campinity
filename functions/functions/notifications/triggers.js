/**
 * Event → notification mapping. Each handler receives plain data (the
 * Firestore trigger's before/after snapshots as objects, plus path params
 * and the event id), so they're unit-testable without the Functions
 * runtime; index.js wires them to Firestore triggers.
 *
 * Everything that matters is re-derived from the database here — the
 * recipient (post owner, comment author, item owner...), the item names
 * shown in the text — never taken from what the acting client wrote.
 */
const { BADGE_LABELS, STREAK_MILESTONES, levelTitleFor } = require('./gamificationLabels.js')

const MAX_FANOUT_PER_EVENT = 25 // likes/mentions handled per single write
const clip = (s, n = 100) => (typeof s === 'string' ? (s.length > n ? `${s.slice(0, n - 1)}…` : s) : '')
const added = (before, after) => {
  const b = new Set(Array.isArray(before) ? before : [])
  return (Array.isArray(after) ? after : []).filter((x) => typeof x === 'string' && !b.has(x))
}
const isUrl = (s) => typeof s === 'string' && /^https:\/\//.test(s)

function messagePreview(msg) {
  switch (msg.type) {
    case 'text':
      return clip(msg.text || '', 120)
    case 'image':
      return msg.text ? `📷 ${clip(msg.text, 100)}` : '📷 Photo'
    case 'voice':
      return '🎤 Voice message'
    case 'file':
      return `📎 ${clip(msg.fileName || 'File', 60)}`
    default:
      if (msg.sharedPayload && msg.sharedPayload.preview && msg.sharedPayload.preview.title) return `Shared: ${clip(msg.sharedPayload.preview.title, 80)}`
      return msg.text ? clip(msg.text, 120) : 'Sent a message'
  }
}

// A "Missed call" notification is only news shortly after the call. A call
// found still "ringing" much later (e.g. by the stale-ring backstop's first
// run in production, which also sees calls stuck since before this release)
// is closed silently instead (Phase 2D, F10).
const MISSED_CALL_NOTIFY_MAX_AGE_MS = 60 * 60 * 1000

function makeNotificationTriggers({ db, engine, log = () => {}, onEnquiry = null, now = () => Date.now() }) {
  const get = async (path) => {
    const snap = await db.doc(path).get()
    return snap.exists ? snap.data() : null
  }
  const exists = async (path) => (await db.doc(path).get()).exists

  // Phase 4A (D3): a members-only post (private community) — and its comments —
  // may only notify people who can read it (approved members and staff), so a
  // mention never sends a private post's text to an outsider.
  async function canReadPost(post, uid) {
    if (!post) return false
    if (post.visibility !== 'members') return true
    if (typeof post.communityId !== 'string' || !post.communityId) return false
    if (await exists(`communityMembers/${post.communityId}_${uid}`)) return true
    const c = await get(`communities/${post.communityId}`)
    return Boolean(c) && (c.ownerId === uid || (c.admins || []).includes(uid) || (c.moderators || []).includes(uid))
  }
  const readersOnly = async (post, uids) => {
    const keep = await Promise.all(uids.map((u) => canReadPost(post, u)))
    return uids.filter((_, i) => keep[i])
  }

  // ------------------------------------------------------------ posts
  async function onPostWritten({ before, after, params, eventId }) {
    if (!after || !after.userId) return
    const { postId } = params
    const owner = after.userId
    const tasks = []
    // New likes (likedBy is the source of truth for post likes).
    added(before && before.likedBy, after.likedBy).slice(0, MAX_FANOUT_PER_EVENT).forEach((uid) => {
      tasks.push(engine.notify({ recipientUid: owner, type: 'like', actorUid: uid, data: { postId } }))
    })
    // @mentions in the post itself, once, when it's created or edited to add them.
    ;(await readersOnly(after, added(before ? before.mentions : [], after.mentions).filter((uid) => uid !== owner).slice(0, MAX_FANOUT_PER_EVENT))).forEach((uid) => {
      tasks.push(engine.notify({ recipientUid: uid, type: 'mention', actorUid: owner, data: { postId }, preview: clip(after.text || '', 100), idempotencyKey: `${eventId}:${uid}` }))
    })
    await Promise.all(tasks)
  }

  // ------------------------------------------------------------ comments
  async function onCommentWritten({ before, after, params }) {
    if (!after || !after.userId) return
    const { postId, commentId } = params
    const actor = after.userId
    const tasks = []
    if (!before) {
      const post = await get(`posts/${postId}`)
      if (!post) return
      const notified = new Set([actor])
      if (after.parentCommentId) {
        const parent = await get(`posts/${postId}/comments/${after.parentCommentId}`)
        if (parent && parent.userId && !notified.has(parent.userId)) {
          notified.add(parent.userId)
          tasks.push(engine.notify({ recipientUid: parent.userId, type: 'reply', actorUid: actor, data: { postId, commentId }, preview: clip(after.text, 100) }))
        }
      } else if (post.userId && !notified.has(post.userId)) {
        notified.add(post.userId)
        tasks.push(engine.notify({ recipientUid: post.userId, type: 'comment', actorUid: actor, data: { postId, commentId }, preview: clip(after.text, 100) }))
      }
      // Mentions (never twice for someone who just got the comment/reply notice).
      ;(await readersOnly(post, (Array.isArray(after.mentions) ? after.mentions : []).filter((uid) => typeof uid === 'string' && !notified.has(uid)).slice(0, MAX_FANOUT_PER_EVENT))).forEach((uid) => {
        notified.add(uid)
        tasks.push(engine.notify({ recipientUid: uid, type: 'mention', actorUid: actor, data: { postId, commentId }, preview: clip(after.text, 100) }))
      })
    } else {
      added(before.likedBy, after.likedBy).slice(0, MAX_FANOUT_PER_EVENT).forEach((uid) => {
        tasks.push(engine.notify({ recipientUid: after.userId, type: 'comment_like', actorUid: uid, data: { postId, commentId } }))
      })
      if (!before.pinned && after.pinned) {
        const post = await get(`posts/${postId}`)
        if (post && post.userId) tasks.push(engine.notify({ recipientUid: after.userId, type: 'pin', actorUid: post.userId, data: { postId, commentId } }))
      }
      const editedMentions = added(before.mentions, after.mentions).filter((uid) => uid !== actor).slice(0, MAX_FANOUT_PER_EVENT)
      const postForEdit = editedMentions.length ? await get(`posts/${postId}`) : null
      ;(await readersOnly(postForEdit, editedMentions)).forEach((uid) => {
        tasks.push(engine.notify({ recipientUid: uid, type: 'mention', actorUid: actor, data: { postId, commentId }, preview: clip(after.text, 100) }))
      })
    }
    await Promise.all(tasks)
  }

  // ------------------------------------------------------------ follows
  async function onFollowCreated({ data }) {
    const { followerId, followingId } = data || {}
    if (!followerId || !followingId || followerId === followingId) return
    const followsBack = await exists(`follows/${followingId}_${followerId}`)
    await engine.notify({ recipientUid: followingId, type: followsBack ? 'follow_back' : 'follow', actorUid: followerId, data: {} })
  }

  // ------------------------------------------------------------ chats
  async function onChatWritten({ before, after, params }) {
    if (!after || after.type === 'group') return
    const { chatId } = params
    const participants = Array.isArray(after.participants) ? after.participants : []
    if (!before && after.status === 'pending' && after.requestedBy) {
      const target = participants.find((u) => u !== after.requestedBy)
      if (target) await engine.notify({ recipientUid: target, type: 'message_request', actorUid: after.requestedBy, data: { chatId } })
    } else if (before && before.status === 'pending' && after.status === 'accepted' && before.requestedBy) {
      const accepter = participants.find((u) => u !== before.requestedBy)
      if (accepter) await engine.notify({ recipientUid: before.requestedBy, type: 'message_request_accepted', actorUid: accepter, data: { chatId } })
    }
  }

  async function onMessageCreated({ data: msg, params }) {
    if (!msg || !msg.senderId || msg.type === 'call') return // call logs: the call itself notified
    const { chatId, messageId } = params
    const chat = await get(`chats/${chatId}`)
    if (!chat) return
    const participants = Array.isArray(chat.participants) ? chat.participants : []
    if (!participants.includes(msg.senderId)) return
    const isGroup = chat.type === 'group'
    const recipients = participants.filter((u) => u !== msg.senderId && !(chat.deletedParticipants || []).includes(u))
    const muted = new Set(Array.isArray(chat.mutedBy) ? chat.mutedBy : [])
    let preview = messagePreview(msg)
    let storyReplyTo = null // the story, when this message is a verified reply to the recipient's story
    // A reply to someone's story (StoryViewer): say so in their notification
    // — only if the story really is the recipient's (context is client-written).
    const replyCtx = msg.context && typeof msg.context === 'object' && msg.context.kind === 'storyReply' && typeof msg.context.storyId === 'string' ? msg.context : null
    if (replyCtx && !isGroup && recipients.length === 1) {
      const story = await get(`stories/${replyCtx.storyId}`)
      if (story && story.userId === recipients[0]) {
        storyReplyTo = replyCtx.storyId
        preview = msg.text ? `Replied to your story: ${clip(msg.text, 100)}` : 'Replied to your story'
      }
    }
    // A buyer asking about a Marketplace listing: only if the listing really
    // is the recipient's (context is client-written).
    let enquiryProduct = null
    const enqCtx = msg.context && typeof msg.context === 'object' && msg.context.kind === 'marketplaceEnquiry' && typeof msg.context.productId === 'string' ? msg.context : null
    if (enqCtx && !isGroup && recipients.length === 1) {
      const product = await get(`products/${enqCtx.productId}`)
      if (product && product.sellerId === recipients[0]) {
        enquiryProduct = { id: enqCtx.productId, name: clip(product.name || '', 80) }
        if (msg.text) preview = `About “${clip(product.name || 'your listing', 40)}”: ${clip(msg.text, 90)}`
      }
    }
    const tasks = []
    // The message push (WhatsApp-style). A pending request already
    // produced a "message request" notification, so no second push.
    if (chat.status !== 'pending') {
      recipients.filter((u) => !muted.has(u)).forEach((uid) => {
        tasks.push(engine.notify({ recipientUid: uid, type: 'message', actorUid: msg.senderId, data: { chatId, ...(isGroup ? { groupName: chat.groupName || 'Group' } : {}) }, preview }))
      })
    }
    if (!isGroup && recipients.length === 1) {
      const to = recipients[0]
      const ctx = msg.context && typeof msg.context === 'object' ? msg.context : null
      if (ctx && ctx.kind === 'lostFoundClaim' && typeof ctx.itemId === 'string') {
        const item = await get(`lostFound/${ctx.itemId}`)
        if (item && item.createdBy === to && !item.removed) {
          tasks.push(engine.notify({ recipientUid: to, type: 'lostFoundClaim', actorUid: msg.senderId, data: { itemId: ctx.itemId, itemTitle: clip(item.title || '', 80), chatId } }))
        }
      } else if (enquiryProduct) {
        tasks.push(engine.notify({ recipientUid: to, type: 'marketplace_enquiry', actorUid: msg.senderId, data: { productId: enquiryProduct.id, productName: enquiryProduct.name, chatId } }))
        // Seller's enquiry activity (marketplaceEnquiries + enquiryCount).
        if (onEnquiry) tasks.push(Promise.resolve(onEnquiry({ productId: enquiryProduct.id, sellerId: to, buyerUid: msg.senderId, chatId, productName: enquiryProduct.name })).catch((err) => log('enquiry record failed', { productId: enquiryProduct.id, message: err && err.message })))
      }
      if (storyReplyTo) {
        // A reply to their story, not a share: its own feed entry (the message push already alerted them).
        tasks.push(engine.notify({ recipientUid: to, type: 'story_reply', actorUid: msg.senderId, data: { storyId: storyReplyTo, chatId }, preview: clip(msg.text || '', 100), idempotencyKey: `story_reply:${chatId}:${messageId}` }))
      } else if (!enquiryProduct && msg.sharedPayload && msg.sharedPayload.referenceId && msg.sharedPayload.referenceType) {
        // (A listing card on an enquiry is not a separate "share": the enquiry notification covers it.)
        tasks.push(engine.notify({ recipientUid: to, type: 'share', actorUid: msg.senderId, data: { entityType: String(msg.sharedPayload.referenceType), entityId: String(msg.sharedPayload.referenceId), chatId }, idempotencyKey: `share:${chatId}:${messageId}` }))
      }
    }
    await Promise.all(tasks)
  }

  // ------------------------------------------------------------ stories
  async function onStoryLikeCreated({ data }) {
    if (!data || !data.storyId || !data.uid) return
    const story = await get(`stories/${data.storyId}`)
    if (!story || !story.userId) return
    await engine.notify({ recipientUid: story.userId, type: 'story_like', actorUid: data.uid, data: { storyId: data.storyId } })
  }

  // A new quick reaction, or a changed emoji. The reaction document is
  // client-written, so the story and its real owner are re-read here; the
  // emoji is checked against the offered set (rules enforce it too).
  const STORY_REACTIONS = ['❤️', '😂', '🔥', '😍', '👏']
  async function onStoryReactionWritten({ before, after, params }) {
    if (!after || !after.uid || !after.storyId || !STORY_REACTIONS.includes(after.emoji)) return
    if (before && before.emoji === after.emoji) return
    if (params && params.reactionId && params.reactionId !== `${after.storyId}_${after.uid}`) return
    const story = await get(`stories/${after.storyId}`)
    if (!story || !story.userId || story.userId === after.uid) return
    await engine.notify({ recipientUid: story.userId, type: 'story_reaction', actorUid: after.uid, data: { storyId: after.storyId }, preview: after.emoji })
  }

  async function onStoryCommentCreated({ data, params }) {
    if (!data || !data.uid) return
    const story = await get(`stories/${params.storyId}`)
    if (!story || !story.userId) return
    await engine.notify({ recipientUid: story.userId, type: 'story_comment', actorUid: data.uid, data: { storyId: params.storyId, commentId: params.commentId }, preview: clip(data.text, 100) })
  }

  // ------------------------------------------------------------ calls (1:1)
  async function onCallCreated({ data: call, params }) {
    if (!call || call.status !== 'ringing' || !call.callerUid || !call.calleeUid || call.callerUid === call.calleeUid) return
    await engine.ringCall({ recipientUid: call.calleeUid, callerUid: call.callerUid, callId: params.callId, callType: call.type === 'video' ? 'video' : 'voice', chatId: call.chatId || '' })
  }

  async function onCallUpdated({ before, after, params }) {
    if (!before || !after || before.status !== 'ringing' || after.status === 'ringing') return
    const { callId } = params
    await engine.cancelRing({ recipientUid: after.calleeUid, callId }).catch((err) => log('cancelRing failed', { callId, message: err.message }))
    // Never answered: missed (timed out), cancelled by the caller (ended
    // while ringing) or the callee was busy on another call.
    if (['missed', 'ended', 'busy'].includes(after.status)) {
      const createdMs = after.createdAt && typeof after.createdAt.toMillis === 'function' ? after.createdAt.toMillis() : after.createdAt instanceof Date ? after.createdAt.getTime() : 0
      if (createdMs && now() - createdMs > MISSED_CALL_NOTIFY_MAX_AGE_MS) return
      await engine.notify({ recipientUid: after.calleeUid, type: 'call_missed', actorUid: after.callerUid, data: { callId, chatId: after.chatId || '', callType: after.type === 'video' ? 'video' : 'voice' } })
    }
  }

  // ------------------------------------------------------------ group calls
  async function onGroupCallCreated({ data: call, params }) {
    if (!call || call.status !== 'ringing' || !call.hostUid || !Array.isArray(call.participantUids)) return
    const chat = call.chatId ? await get(`chats/${call.chatId}`) : null
    // Ring only people who are really in the group (participantUids is client-written).
    const members = new Set(chat && Array.isArray(chat.participants) ? chat.participants : [])
    if (!members.has(call.hostUid)) return
    const muted = new Set(chat && Array.isArray(chat.mutedBy) ? chat.mutedBy : [])
    const targets = [...new Set(call.participantUids)].filter((u) => u !== call.hostUid && members.has(u) && !muted.has(u)).slice(0, 50)
    await Promise.all(targets.map((uid) => engine.ringCall({ recipientUid: uid, callerUid: call.hostUid, callId: params.callId, callType: call.type === 'video' ? 'video' : 'voice', chatId: call.chatId || '', isGroup: true, groupName: (chat && chat.groupName) || call.groupName || 'Group' }).catch((err) => log('group ring failed', { uid, message: err.message }))))
  }

  async function onGroupCallParticipantWritten({ after, params }) {
    if (!after) return
    // Joined or declined on one device: stop ringing on the others.
    await engine.cancelRing({ recipientUid: params.uid, callId: params.callId })
  }

  async function onGroupCallUpdated({ before, after, params }) {
    if (!before || !after || before.status === 'ended' || after.status !== 'ended') return
    const { callId } = params
    const responded = await db.collection(`groupCalls/${callId}/participants`).get()
    const answered = new Set(responded.docs.map((d) => d.id))
    const chat = after.chatId ? await get(`chats/${after.chatId}`) : null
    const members = new Set(chat && Array.isArray(chat.participants) ? chat.participants : [])
    const missed = [...new Set(after.participantUids || [])].filter((u) => u !== after.hostUid && !answered.has(u) && members.has(u)).slice(0, 50)
    await Promise.all(missed.map(async (uid) => {
      await engine.cancelRing({ recipientUid: uid, callId }).catch(() => {})
      await engine.notify({ recipientUid: uid, type: 'group_call_missed', actorUid: after.hostUid, data: { callId, chatId: after.chatId || '', callType: after.type === 'video' ? 'video' : 'voice', groupName: (chat && chat.groupName) || 'Group' } })
    }))
  }

  /** Backstop: a call left "ringing" (caller's app died) becomes missed. */
  async function expireStaleRings({ nowMs, maxAgeMs = 2 * 60 * 1000 }) {
    // Single-field query (no composite index); ringing calls are few.
    const snap = await db.collection('calls').where('status', '==', 'ringing').limit(500).get()
    const ms = (t) => (t && typeof t.toMillis === 'function' ? t.toMillis() : t instanceof Date ? t.getTime() : 0)
    const stale = snap.docs.filter((d) => nowMs - ms(d.data().createdAt) > maxAgeMs)
    await Promise.all(stale.map((d) => d.ref.update({ status: 'missed', endedAt: new Date(nowMs), updatedAt: new Date(nowMs) })))
    return stale.length
  }

  // ------------------------------------------------------------ communities
  async function communityDisplay(communityId) {
    const c = await get(`communities/${communityId}`)
    if (!c) return null
    return { community: c, display: { name: c.name || 'Community', avatar: isUrl(c.icon) ? c.icon : isUrl(c.coverImage) ? c.coverImage : '' } }
  }

  async function onCommunityRequestDeleted({ data, params }) {
    if (!data || data.status !== 'pending') return
    const [cidFromId, uidFromId] = String(params.requestId).split('_')
    const communityId = data.communityId || cidFromId
    const uid = data.uid || uidFromId
    if (!communityId || !uid) return
    if (!(await exists(`communityMembers/${communityId}_${uid}`))) return // rejected or withdrawn
    const cd = await communityDisplay(communityId)
    if (!cd) return
    await engine.notify({ recipientUid: uid, type: 'community_join_approved', data: { communityId, communityName: cd.display.name }, display: cd.display })
  }

  async function onCommunityMemberUpdated({ before, after }) {
    if (!before || !after || before.role === after.role || !after.uid || !after.communityId) return
    if (!['admin', 'moderator', 'member'].includes(after.role)) return
    const cd = await communityDisplay(after.communityId)
    if (!cd) return
    await engine.notify({ recipientUid: after.uid, type: 'community_role_changed', data: { communityId: after.communityId, communityName: cd.display.name, newRole: after.role }, display: cd.display })
  }

  async function onCommunityAnnouncementCreated({ data, params }) {
    if (!data || !data.authorUid || typeof data.text !== 'string') return
    const { communityId, announcementId } = params
    const cd = await communityDisplay(communityId)
    if (!cd) return
    const c = cd.community
    if (c.ownerId !== data.authorUid && !(c.admins || []).includes(data.authorUid)) return // rules enforce this too
    let cursor = null
    let total = 0
    for (;;) {
      let q = db.collection('communityMembers').where('communityId', '==', communityId).orderBy('__name__').limit(500)
      if (cursor) q = q.startAfter(cursor)
      const page = await q.get()
      if (page.empty) break
      const uids = page.docs.map((d) => d.data().uid).filter((u) => u && u !== data.authorUid)
      const mutedChecks = await Promise.all(uids.map((u) => exists(`users/${u}/mutedCommunities/${communityId}`)))
      const recipients = uids.filter((u, i) => !mutedChecks[i])
      await engine.notifyMany(recipients, { type: 'announcement', actorUid: data.authorUid, data: { communityId, communityName: cd.display.name, announcementId, message: clip(data.text, 280) }, preview: clip(data.text, 140) })
      total += recipients.length
      cursor = page.docs[page.docs.length - 1]
      if (page.size < 500) break
    }
    return total
  }

  // ------------------------------------------------------------ gamification (self)
  async function onBadgeEarned({ params }) {
    const b = BADGE_LABELS[params.badgeId]
    if (!b) return
    await engine.notify({ recipientUid: params.uid, type: 'badge', data: { badgeId: params.badgeId, badgeLabel: b.label, badgeEmoji: b.emoji } })
  }

  async function onProgressUpdated({ before, after, params }) {
    if (!before || !after) return
    const tasks = []
    if (Number(after.level) > Number(before.level || 1)) {
      tasks.push(engine.notify({ recipientUid: params.uid, type: 'level_up', data: { newLevel: Number(after.level), levelTitle: levelTitleFor(Number(after.level)) } }))
    }
    const s = Number(after.currentStreak || 0)
    if (s > Number(before.currentStreak || 0) && STREAK_MILESTONES.includes(s)) {
      tasks.push(engine.notify({ recipientUid: params.uid, type: 'streak', data: { streakDays: s } }))
    }
    await Promise.all(tasks)
  }

  return {
    onPostWritten, onCommentWritten, onFollowCreated, onChatWritten, onMessageCreated,
    onStoryLikeCreated, onStoryCommentCreated, onStoryReactionWritten,
    onCallCreated, onCallUpdated, onGroupCallCreated, onGroupCallParticipantWritten, onGroupCallUpdated, expireStaleRings,
    onCommunityRequestDeleted, onCommunityMemberUpdated, onCommunityAnnouncementCreated,
    onBadgeEarned, onProgressUpdated
  }
}

module.exports = { makeNotificationTriggers, messagePreview, MISSED_CALL_NOTIFY_MAX_AGE_MS }
