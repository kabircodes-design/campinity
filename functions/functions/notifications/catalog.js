/**
 * Notification catalog — every notification type the server can create:
 * which preference category controls it, whether it appears in the in-app
 * feed and/or as a push, how it groups, which Android channel it uses, and
 * its push text. Type names match src/utils/notificationText.js (client
 * text + tap routes) so the feed and push taps stay in sync.
 */

// Preference categories (users/{uid}.notificationPreferences). All on by
// default; turning one off stops BOTH the feed entry and the push.
const PREFERENCE_DEFAULTS = {
  likes: true,
  comments: true,
  mentions: true,
  follows: true,
  messages: true,
  calls: true,
  communities: true,
  marketplace: true,
  lostFound: true,
  campus: true,
  achievements: true,
  announcements: true, // legacy key, kept in step with `campus`
  messagePreviews: true, // show message text in pushes
  sound: true,
  vibrate: true
}

// Android channels (created natively in NotificationChannels.java).
const CHANNELS = { calls: 'campinity_calls', messages: 'campinity_messages', social: 'campinity_social', campus: 'campinity_campus', quiet: 'campinity_quiet' }

const name = (n) => n.actorName || 'Someone'
const clip = (s, n = 90) => (typeof s === 'string' ? (s.length > n ? `${s.slice(0, n - 1)}…` : s) : '')
const others = (n, verb) => (n.actorCount > 1 ? `${name(n)} and ${n.actorCount - 1} other${n.actorCount > 2 ? 's' : ''} ${verb}` : `${name(n)} ${verb}`)

const TYPES = {
  like: { category: 'likes', channel: 'social', group: (d) => `like:${d.postId}`, push: (n) => ({ title: 'New like', body: others(n, 'liked your post') }) },
  comment_like: { category: 'likes', channel: 'social', group: (d) => `comment_like:${d.commentId}`, push: (n) => ({ title: 'New like', body: others(n, 'liked your comment') }) },
  story_like: { category: 'likes', channel: 'social', group: (d) => `story_like:${d.storyId}`, push: (n) => ({ title: 'New like', body: others(n, 'liked your story') }) },
  // Quick emoji reactions: one grouped entry per story; the same person
  // changing their emoji doesn't notify again (engine: same actor = no change).
  story_reaction: { category: 'likes', channel: 'social', group: (d) => `story_reaction:${d.storyId}`, push: (n) => ({ title: 'New reaction', body: n.actorCount > 1 ? others(n, 'reacted to your story') : (n.preview ? `${name(n)} reacted ${n.preview} to your story` : `${name(n)} reacted to your story`) }) },
  comment: { category: 'comments', channel: 'social', group: (d) => `comment:${d.postId}`, push: (n) => ({ title: name(n), body: n.actorCount > 1 ? others(n, 'commented on your post') : `commented: ${clip(n.preview)}` }) },
  reply: { category: 'comments', channel: 'social', dedupe: (d) => `reply:${d.commentId}`, push: (n) => ({ title: name(n), body: `replied: ${clip(n.preview)}` }) },
  story_comment: { category: 'comments', channel: 'social', dedupe: (d) => `story_comment:${d.commentId}`, push: (n) => ({ title: name(n), body: `replied to your story: ${clip(n.preview)}` }) },
  pin: { category: 'comments', channel: 'social', dedupe: (d) => `pin:${d.commentId}`, push: (n) => ({ title: name(n), body: 'pinned your comment' }) },
  mention: { category: 'mentions', channel: 'social', dedupe: (d) => `mention:${d.commentId || d.postId}`, push: (n) => ({ title: name(n), body: `mentioned you: ${clip(n.preview)}` }) },
  follow: { category: 'follows', channel: 'social', dedupe: (d, actorUid) => `follow:${actorUid}`, push: (n) => ({ title: 'New follower', body: `${name(n)} started following you` }) },
  follow_back: { category: 'follows', channel: 'social', dedupe: (d, actorUid) => `follow:${actorUid}`, push: (n) => ({ title: 'New follower', body: `${name(n)} followed you back` }) },
  message_request: { category: 'messages', channel: 'messages', dedupe: (d) => `message_request:${d.chatId}`, push: (n) => ({ title: name(n), body: 'wants to send you a message' }) },
  message_request_accepted: { category: 'messages', channel: 'messages', dedupe: (d) => `message_request_accepted:${d.chatId}`, push: (n) => ({ title: name(n), body: 'accepted your message request' }) },
  // Direct / group messages: push only (the Messages tab is their feed).
  message: { category: 'messages', channel: 'messages', feed: false, push: (n) => ({ title: n.groupName ? n.groupName : name(n), body: n.groupName ? `${name(n)}: ${n.preview}` : n.preview }) },
  marketplace_enquiry: { category: 'marketplace', channel: 'messages', dedupe: (d, actorUid) => `enquiry:${d.productId}:${actorUid}`, push: (n) => ({ title: 'Marketplace enquiry', body: `${name(n)} asked about ${clip(n.productName || 'your listing', 60)}` }) },
  // Something shared with you in a 1:1 chat. The message push already
  // announces it, so the feed entry has no push of its own.
  share: { category: 'messages', channel: 'messages', dedupe: (d, actorUid) => `share:${d.entityType}:${d.entityId}:${actorUid}` },
  // A private reply to your story (a 1:1 message). Feed entry only: the
  // message push already announced it as "Replied to your story: …".
  story_reply: { category: 'messages', channel: 'messages' },
  // Campus Marketplace (server-originated: actor = Campinity Marketplace).
  listing_removed: { category: 'marketplace', channel: 'social', system: true, push: (n) => ({ title: 'Listing removed', body: `“${clip(n.productName || 'Your listing', 50)}” was removed: ${clip(n.title || 'it breaks the Marketplace rules', 70)}` }) },
  brand_application_submitted: { category: 'marketplace', channel: 'social', system: true, push: (n) => ({ title: 'Brand application received', body: `We’ll review ${clip(n.title || 'your brand', 40)} and let you know.` }) },
  brand_application_approved: { category: 'marketplace', channel: 'social', system: true, push: (n) => ({ title: 'Your brand is verified', body: `${clip(n.title || 'Your brand', 40)} is now a verified brand on Campinity Marketplace.` }) },
  brand_application_rejected: { category: 'marketplace', channel: 'social', system: true, push: () => ({ title: 'Brand application', body: 'Your application needs changes — open Campinity for details.' }) },
  marketplace_seller_status: { category: 'marketplace', channel: 'social', system: true, push: (n) => ({ title: 'Campinity Marketplace', body: clip(n.title || 'Your selling access changed', 90) }) },
  lostFoundClaim: { category: 'lostFound', channel: 'social', dedupe: (d, actorUid) => `claim:${d.itemId}:${actorUid}`, push: (n) => ({ title: 'Lost & Found', body: `${name(n)} responded to “${clip(n.itemTitle || 'your listing', 60)}”` }) },
  // Calls: the ring itself is a data-only, high-priority push (see engine).
  call: { category: 'calls', channel: 'calls', feed: false },
  group_call: { category: 'calls', channel: 'calls', feed: false },
  call_missed: { category: 'calls', channel: 'messages', dedupe: (d) => `call_missed:${d.callId}`, push: (n) => ({ title: 'Missed call', body: `Missed ${n.callType === 'video' ? 'video' : 'voice'} call from ${name(n)}` }) },
  group_call_missed: { category: 'calls', channel: 'messages', dedupe: (d) => `group_call_missed:${d.callId}`, push: (n) => ({ title: 'Missed group call', body: `${name(n)} started a group call in ${clip(n.groupName || 'a group', 40)}` }) },
  community_join_approved: { category: 'communities', channel: 'social', dedupe: (d) => `join:${d.communityId}`, push: (n) => ({ title: n.communityName || 'Community', body: 'Your request to join was approved' }) },
  community_role_changed: { category: 'communities', channel: 'social', dedupe: (d) => `role:${d.communityId}:${d.newRole}`, push: (n) => ({ title: n.communityName || 'Community', body: `You're now a ${n.newRole}` }) },
  announcement: { category: 'communities', channel: 'campus', dedupe: (d) => `announcement:${d.announcementId || d.communityId}`, push: (n) => ({ title: n.communityName || 'Announcement', body: clip(n.preview, 120) }) },
  // Campus / system (server-originated, actor = Campinity).
  verification_approved: { category: 'campus', channel: 'campus', system: true, push: () => ({ title: 'Campus verified', body: 'Your campus verification was approved' }) },
  verification_rejected: { category: 'campus', channel: 'campus', system: true, push: () => ({ title: 'Campus verification', body: 'Your verification needs another look — open Campinity for details' }) },
  achievement_verified: { category: 'achievements', channel: 'campus', system: true, push: (n) => ({ title: 'Achievement verified', body: clip(n.achievementTitle || 'Your achievement was verified', 80) }) },
  achievement_rejected: { category: 'achievements', channel: 'campus', system: true, push: (n) => ({ title: 'Achievement not verified', body: clip(n.achievementTitle || 'Open Campinity for details', 80) }) },
  campus_announcement: { category: 'campus', channel: 'campus', system: true, push: (n) => ({ title: n.title || 'Campinity', body: clip(n.preview, 120) }) },
  badge: { category: 'achievements', channel: 'social', system: true, self: true, dedupe: (d) => `badge:${d.badgeId}`, push: (n) => ({ title: 'New badge', body: `You earned ${clip(n.badgeLabel || 'a badge', 40)}` }) },
  level_up: { category: 'achievements', channel: 'social', system: true, self: true, dedupe: (d) => `level:${d.newLevel}`, push: (n) => ({ title: 'Level up!', body: `You reached level ${n.newLevel}` }) },
  streak: { category: 'achievements', channel: 'social', system: true, self: true, dedupe: (d) => `streak:${d.streakDays}`, push: (n) => ({ title: 'Streak', body: `${n.streakDays}-day streak — keep it going!` }) }
}

// Fields copied from the event into the notification (and push data).
const DATA_FIELDS = ['postId', 'commentId', 'storyId', 'chatId', 'callId', 'callType', 'communityId', 'communityName', 'newRole', 'itemId', 'itemTitle', 'productId', 'productName', 'badgeId', 'badgeLabel', 'badgeEmoji', 'newLevel', 'levelTitle', 'streakDays', 'achievementId', 'achievementTitle', 'announcementId', 'groupName', 'title', 'rejectionReason', 'entityType', 'entityId', 'message']

/**
 * In-app / push tap route. Must match getNotificationRoute in
 * src/utils/notificationText.js (tests/notifications-catalog.test.jsx
 * checks every type); '/notifications' where the client has no route.
 */
function routeFor(n) {
  switch (n.type) {
    case 'badge':
    case 'achievement_verified':
    case 'achievement_rejected':
      return '/badges'
    case 'level_up':
    case 'streak':
      return '/progress'
    case 'verification_approved':
    case 'verification_rejected':
      return '/settings/account'
    case 'campus_announcement': {
      const id = n.notificationId || n.id
      return id ? `/notifications/${id}` : '/notifications'
    }
    case 'message_request':
      return n.chatId ? '/messages/requests' : '/notifications'
    case 'message_request_accepted':
    case 'message':
    case 'call':
    case 'group_call':
    case 'call_missed':
    case 'group_call_missed':
      return n.chatId ? `/messages/${n.chatId}` : '/notifications'
    case 'marketplace_enquiry':
      if (n.chatId) return `/messages/${n.chatId}`
      return n.productId ? `/marketplace/${n.productId}` : '/marketplace'
    case 'follow':
    case 'follow_back':
      return n.actorUsername ? `/student/${n.actorUsername}` : '/notifications'
    case 'listing_removed':
    case 'brand_application_approved':
    case 'marketplace_seller_status':
      return '/marketplace/selling'
    case 'brand_application_submitted':
    case 'brand_application_rejected':
      return '/marketplace/brand/apply'
    case 'lostFoundClaim':
      return n.itemId ? `/lost-found?item=${n.itemId}` : '/lost-found'
    case 'story_like':
    case 'story_comment':
    case 'story_reaction':
      return '/home'
    case 'story_reply':
      return n.chatId ? `/messages/${n.chatId}` : '/messages'
    case 'share':
      if (n.entityType === 'post' && n.entityId) return `/post/${n.entityId}`
      return n.chatId ? `/messages/${n.chatId}` : '/notifications'
    default:
      break
  }
  if (n.postId && n.commentId) return `/post/${n.postId}#comment-${n.commentId}`
  if (n.postId) return `/post/${n.postId}`
  if (n.communityId) return `/community/${n.communityId}`
  return '/notifications'
}

module.exports = { PREFERENCE_DEFAULTS, CHANNELS, TYPES, DATA_FIELDS, routeFor }
