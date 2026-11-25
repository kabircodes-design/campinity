/**
 * Pure text/icon/route mapping for a notification — no Firebase calls,
 * no state, just notification data in, display strings out.
 *
 * Notifications are created by the server engine
 * (functions/functions/notifications/catalog.js, which mirrors the routes
 * below). Older documents written by earlier app versions still render.
 */

export const NOTIFICATION_ICONS = {
  like: 'Heart',
  comment: 'MessageCircle',
  follow: 'UserPlus',
  follow_back: 'UserPlus',
  mention: 'AtSign',
  reply: 'CornerUpLeft',
  comment_like: 'Heart',
  pin: 'Pin',
  share: 'Share2',
  badge: 'Award',
  level_up: 'Star',
  streak: 'Flame',
  achievement_verified: 'BadgeCheck',
  achievement_rejected: 'FileWarning',
  verification_approved: 'BadgeCheck',
  verification_rejected: 'FileWarning',
  invite: 'Mail',
  announcement: 'Megaphone',
  campus_announcement: 'Megaphone',
  message_request: 'Mail',
  message_request_accepted: 'MessageCircle',
  marketplace_enquiry: 'ShoppingBag',
  listing_removed: 'FileWarning',
  brand_application_submitted: 'ShoppingBag',
  brand_application_approved: 'BadgeCheck',
  brand_application_rejected: 'FileWarning',
  marketplace_seller_status: 'ShieldCheck',
  community_join_approved: 'Users',
  community_role_changed: 'ShieldCheck',
  story_like: 'Heart',
  story_reaction: 'Smile',
  story_reply: 'CornerUpLeft',
  story_comment: 'MessageCircle',
  call: 'Phone',
  group_call: 'Phone',
  call_missed: 'PhoneMissed',
  group_call_missed: 'PhoneMissed'
}

/**
 * Notification categories — the same keys as the per-category settings
 * (users/{uid}.notificationPreferences). Server documents carry
 * `category`; older ones are mapped from their type.
 */
const TYPE_CATEGORY = {
  like: 'likes', comment_like: 'likes', story_like: 'likes', story_reaction: 'likes',
  comment: 'comments', reply: 'comments', story_comment: 'comments', pin: 'comments',
  mention: 'mentions',
  follow: 'follows', follow_back: 'follows',
  message: 'messages', story_reply: 'messages', message_request: 'messages', message_request_accepted: 'messages', share: 'messages',
  call: 'calls', group_call: 'calls', call_missed: 'calls', group_call_missed: 'calls',
  community_join_approved: 'communities', community_role_changed: 'communities', announcement: 'communities', invite: 'communities',
  marketplace_enquiry: 'marketplace',
  listing_removed: 'marketplace', brand_application_submitted: 'marketplace', brand_application_approved: 'marketplace', brand_application_rejected: 'marketplace', marketplace_seller_status: 'marketplace',
  lostFoundClaim: 'lostFound',
  verification_approved: 'campus', verification_rejected: 'campus', campus_announcement: 'campus',
  badge: 'achievements', level_up: 'achievements', streak: 'achievements', achievement_verified: 'achievements', achievement_rejected: 'achievements'
}
export function getNotificationCategory(notification) {
  return notification?.category || TYPE_CATEGORY[notification?.type] || 'campus'
}

/** "Aarav", "Aarav and Priya", "Aarav and 3 others" for grouped notifications. */
export function actorLead(notification) {
  const name = notification.actorName || 'Someone'
  const count = Number(notification.actorCount) || (Array.isArray(notification.groupedActors) ? notification.groupedActors.length : 1)
  if (count <= 1) return name
  if (count === 2) {
    const second = (notification.actors || []).find((a) => a.uid !== notification.actorUid) || (notification.groupedActors || [])[1]
    const secondName = second && (second.name || second.actorName)
    if (secondName) return `${name} and ${secondName}`
  }
  return `${name} and ${count - 1} other${count - 1 === 1 ? '' : 's'}`
}

const clip = (s, n) => (typeof s === 'string' && s.length > n ? `${s.slice(0, n - 1)}…` : s || '')

export function getNotificationText(notification) {
  const name = notification.actorName || 'Someone'
  const lead = actorLead(notification)
  const preview = notification.preview || notification.commentPreview || null

  switch (notification.type) {
    case 'like':
      return { lead, action: 'liked your post', preview: null }
    case 'comment':
      return { lead, action: Number(notification.actorCount) > 1 ? 'commented on your post' : 'commented', preview }
    case 'follow':
      return { lead: name, action: 'started following you', preview: null }
    case 'follow_back':
      return { lead: name, action: 'followed you back', preview: null }
    case 'mention':
      return { lead: name, action: 'mentioned you', preview }
    case 'reply':
      return { lead: name, action: 'replied to your comment', preview }
    case 'comment_like':
      return { lead, action: 'liked your comment', preview: null }
    case 'pin':
      return { lead: name, action: 'pinned your comment', preview: null }
    case 'share': {
      const entityLabel = { post: 'a post', profile: 'a profile', event: 'an event', community: 'a community', club: 'a club', product: 'a listing' }[notification.entityType] || 'something'
      return { lead: name, action: `shared ${entityLabel} with you`, preview: null }
    }
    case 'badge':
      return { lead: `${notification.badgeEmoji || '🏆'} Badge Unlocked`, action: notification.badgeLabel || 'New badge', preview: null }
    case 'level_up':
      return { lead: `⭐ Level ${notification.newLevel}`, action: notification.levelTitle ? `You're now ${notification.levelTitle}` : 'Level up!', preview: null }
    case 'streak':
      return { lead: `🔥 ${notification.streakDays}-Day Streak`, action: "You're on a roll — keep it going", preview: null }
    case 'achievement_verified':
      return { lead: '🎉 Achievement Verified', action: `${notification.achievementTitle || 'Your achievement'} is now part of your Campinity profile.`, preview: null }
    case 'achievement_rejected':
      return { lead: 'Achievement Submission', action: 'needs attention', preview: notification.rejectionReason || null }
    case 'verification_approved':
      return { lead: '✅ Campus verified', action: 'Your campus verification was approved.', preview: null }
    case 'verification_rejected':
      return { lead: 'Campus verification', action: 'needs another look', preview: notification.rejectionReason || null }
    case 'invite':
      return { lead: notification.communityName || 'A club', action: 'invited you to join', preview: null }
    case 'announcement':
      return { lead: notification.communityName || 'A community', action: 'posted an update', preview: notification.message || preview }
    case 'campus_announcement':
      return { lead: notification.title || 'Campinity', action: 'shared an announcement', preview: notification.message || preview }
    case 'message_request':
      return { lead: name, action: 'sent you a message request', preview: null }
    case 'message_request_accepted':
      return { lead: name, action: 'accepted your message request', preview: null }
    case 'marketplace_enquiry':
      return { lead: name, action: notification.productName ? `asked about “${clip(notification.productName, 60)}”` : 'asked about your listing', preview: null }
    case 'listing_removed':
      return { lead: 'Listing removed', action: notification.productName ? `“${clip(notification.productName, 60)}” was taken down` : 'One of your listings was taken down', preview: notification.title ? `Reason: ${notification.title}` : null }
    case 'brand_application_submitted':
      return { lead: 'Brand application received', action: `We’ll review ${notification.title ? clip(notification.title, 40) : 'your brand'} and let you know.`, preview: null }
    case 'brand_application_approved':
      return { lead: '✅ Brand verified', action: `${notification.title ? clip(notification.title, 40) : 'Your brand'} is now a verified brand store.`, preview: null }
    case 'brand_application_rejected':
      return { lead: 'Brand application', action: 'needs changes', preview: notification.rejectionReason || null }
    case 'marketplace_seller_status':
      return { lead: 'Campinity Marketplace', action: notification.title || 'Your selling access changed', preview: notification.message || null }
    case 'lostFoundClaim':
      return { lead: name, action: notification.itemTitle ? `responded to “${clip(notification.itemTitle, 60)}”` : 'thinks they found your lost item', preview: null }
    case 'community_join_approved':
      return { lead: notification.communityName || 'A community', action: 'approved your request to join', preview: null }
    case 'community_role_changed':
      return {
        lead: notification.communityName || 'A community',
        action: notification.newRole ? `made you ${notification.newRole === 'admin' ? 'an' : 'a'} ${notification.newRole}` : 'updated your role',
        preview: null
      }
    case 'story_like':
      return { lead, action: 'liked your story', preview: null }
    case 'story_reaction':
      return { lead, action: 'reacted to your story', preview: notification.preview || null }
    case 'story_reply':
      return { lead: name, action: 'replied to your story', preview }
    case 'story_comment':
      return { lead: name, action: 'replied to your story', preview }
    case 'call':
      return { lead: name, action: notification.callType === 'video' ? 'is video calling you' : 'is calling you', preview: null }
    case 'group_call':
      return { lead: name, action: `started a group ${notification.callType === 'video' ? 'video' : 'voice'} call`, preview: null }
    case 'call_missed':
      return { lead: name, action: `Missed ${notification.callType === 'video' ? 'video' : 'voice'} call`, preview: null }
    case 'group_call_missed':
      return { lead: name, action: `started a group call${notification.groupName ? ` in ${clip(notification.groupName, 40)}` : ''} you missed`, preview: null }
    default:
      return { lead: name, action: 'sent you a notification', preview: null }
  }
}

/**
 * Where a notification opens — shared by the in-app list and push taps,
 * so both always navigate identically. Computed locally from the type
 * and ids (never from a stored link). Returns null when there is nowhere
 * sensible to go.
 */
export function getNotificationRoute(notification) {
  if (!notification) return null
  const n = notification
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
    case 'listing_removed':
    case 'brand_application_approved':
    case 'marketplace_seller_status':
      return '/marketplace/selling'
    case 'brand_application_submitted':
    case 'brand_application_rejected':
      return '/marketplace/brand/apply'
    case 'campus_announcement': {
      const id = n.notificationId || n.id
      return id ? `/notifications/${id}` : '/notifications'
    }
    case 'message_request':
      return n.chatId ? '/messages/requests' : null
    case 'message_request_accepted':
    case 'call':
    case 'group_call':
    case 'call_missed':
    case 'group_call_missed':
      return n.chatId ? `/messages/${n.chatId}` : null
    case 'marketplace_enquiry':
      if (n.chatId) return `/messages/${n.chatId}`
      return n.productId ? `/marketplace/${n.productId}` : '/marketplace'
    case 'follow':
    case 'follow_back':
      return n.actorUsername ? `/student/${n.actorUsername}` : null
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
      return n.chatId ? `/messages/${n.chatId}` : null
    default:
      break
  }
  if (n.postId && n.commentId) return `/post/${n.postId}#comment-${n.commentId}`
  if (n.postId) return `/post/${n.postId}`
  if (n.communityId) return `/community/${n.communityId}`
  return null
}
