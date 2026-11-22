import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  startAfter,
  updateDoc,
  where,
  writeBatch
} from 'firebase/firestore'
import { db } from './firebase.js'

/**
 * Notifications are created ONLY by the server notification engine
 * (functions/functions/notifications/): Firestore triggers on the real
 * data (a like, a follow, a message...) write users/{uid}/notifications
 * and send the push. Clients cannot write to anyone's inbox
 * (firestore.rules), so the old create* helpers below are no-ops kept so
 * existing call sites stay valid. This module reads the feed, marks
 * read/deletes, and stores the user's preferences.
 *
 * Document shape (server): { type, category, actorUid, actorName,
 * actorAvatar, actorUsername, actors[], actorCount, preview, route,
 * postId/commentId/chatId/..., read, createdAt }. Grouped types
 * (likes, comments) keep ONE document per post/comment that collects
 * actors ("Aarav and 3 others liked your post").
 */

function notificationsCollection(uid) {
  return collection(db, 'users', uid, 'notifications')
}

/**
 * Preferences (Settings > Notifications). One switch per category, plus
 * message previews, sound, vibration and quiet hours. Stored owner-only
 * in users/{uid}/settings/notifications (quiet hours and time zone aren't
 * public); older versions stored the switches on the profile, which
 * still counts until the user saves here.
 */
export const NOTIFICATION_PREFERENCE_DEFAULTS = {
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
  announcements: true,
  messagePreviews: true,
  sound: true,
  vibrate: true,
  quietHours: { enabled: false, start: '22:00', end: '07:00', allowCalls: true },
  timezone: null
}

const PREFERENCE_KEYS = Object.keys(NOTIFICATION_PREFERENCE_DEFAULTS)

function deviceTimezone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null
  } catch {
    return null
  }
}

export async function getNotificationPreferences(uid) {
  if (!uid) return { ...NOTIFICATION_PREFERENCE_DEFAULTS }
  const [profileSnap, settingsSnap] = await Promise.all([
    getDoc(doc(db, 'users', uid)),
    getDoc(doc(db, 'users', uid, 'settings', 'notifications')).catch(() => null)
  ])
  const legacy = profileSnap.exists() ? profileSnap.data().notificationPreferences || {} : {}
  const stored = settingsSnap && settingsSnap.exists() ? settingsSnap.data() : {}
  const merged = { ...NOTIFICATION_PREFERENCE_DEFAULTS, ...legacy, ...stored }
  if (legacy.comments === false && stored.mentions === undefined && legacy.mentions === undefined) merged.mentions = false
  merged.quietHours = { ...NOTIFICATION_PREFERENCE_DEFAULTS.quietHours, ...(merged.quietHours || {}) }
  return merged
}

export async function updateNotificationPreferences(uid, preferences) {
  if (!uid) throw new Error('You need to be signed in.')
  const next = {}
  PREFERENCE_KEYS.forEach((key) => {
    if (preferences[key] !== undefined) next[key] = preferences[key]
  })
  // `campus` used to be called `announcements`; keep both in step.
  if (preferences.campus !== undefined) next.announcements = preferences.campus
  next.timezone = deviceTimezone() || preferences.timezone || null
  if (!next.timezone) delete next.timezone
  next.updatedAt = serverTimestamp()
  await setDoc(doc(db, 'users', uid, 'settings', 'notifications'), next, { merge: true })
}

// --- Server-created now: these are intentionally no-ops. -------------
const serverCreated = async () => null
export const createLikeNotification = serverCreated
export const createLostFoundClaimNotification = serverCreated
export const createCommentNotification = serverCreated
export const createReplyNotification = serverCreated
export const createCommentLikeNotification = serverCreated
export const createMentionNotification = serverCreated
export const createPinNotification = serverCreated
export const createBadgeNotification = serverCreated
export const createLevelUpNotification = serverCreated
export const createStreakNotification = serverCreated
export const createShareNotification = serverCreated
export const createFollowNotification = serverCreated
export const createMessageRequestNotification = serverCreated
export const createMessageRequestAcceptedNotification = serverCreated
export const createStoryLikeNotification = serverCreated
export const createStoryCommentNotification = serverCreated
export const createJoinRequestApprovedNotification = serverCreated
export const createCommunityRoleChangedNotification = serverCreated

/**
 * A community announcement: the owner/admin writes ONE document; the
 * server (notifyOnCommunityAnnouncement) delivers it to every member,
 * respecting blocks, muted communities and preferences. Rules allow only
 * the owner/admins to post.
 */
export async function postCommunityAnnouncement({ communityId, actorUid, message }) {
  const text = (message || '').trim().slice(0, 280)
  if (!communityId || !actorUid) throw new Error('You need to be signed in.')
  if (!text) throw new Error('Write something to announce.')
  try {
    await addDoc(collection(db, 'communities', communityId, 'announcements'), { authorUid: actorUid, text, createdAt: serverTimestamp() })
  } catch (err) {
    if (err?.code === 'permission-denied') throw new Error('Only the owner and admins can post announcements.')
    throw err
  }
}
/** Old name, same behaviour. */
export const createCommunityAnnouncementNotifications = postCommunityAnnouncement

// Unread badge: counted from a capped live query (the UI shows "99+").
export const UNREAD_BADGE_CAP = 100

export async function getUnreadNotificationCount(uid) {
  if (!uid) return 0
  const snap = await getDocs(query(notificationsCollection(uid), where('read', '==', false), limit(UNREAD_BADGE_CAP)))
  return snap.size
}

/**
 * Live unread count for the bell badge. Capped at UNREAD_BADGE_CAP reads
 * (shown as "99+"), so a huge backlog never costs thousands of reads.
 * Grouped notifications count once ("3 people liked your post" = 1).
 */
export function subscribeToUnreadCount(uid, callback) {
  if (!uid) {
    callback(0)
    return () => {}
  }
  const unreadQuery = query(notificationsCollection(uid), where('read', '==', false), limit(UNREAD_BADGE_CAP))
  return onSnapshot(unreadQuery, (snap) => callback(snap.size), () => callback(0))
}

export async function getNotifications(uid, { pageSize = 20, cursor = null } = {}) {
  const constraints = [orderBy('createdAt', 'desc'), limit(pageSize)]
  if (cursor) constraints.push(startAfter(cursor))
  const snap = await getDocs(query(notificationsCollection(uid), ...constraints))
  return {
    notifications: snap.docs.map((d) => ({ id: d.id, ...d.data() })),
    nextCursor: snap.docs.length === pageSize ? snap.docs[snap.docs.length - 1] : null
  }
}

/** Real-time feed for the actual Notifications page (NotificationsPage.jsx — I don't have this file; see this feature's chat summary for what to wire in). */
export function subscribeToNotifications(uid, { pageSize = 30 } = {}, callback, onError) {
  if (!uid) {
    callback([])
    return () => {}
  }
  const feedQuery = query(notificationsCollection(uid), orderBy('createdAt', 'desc'), limit(pageSize))
  return onSnapshot(
    feedQuery,
    (snap) => {
      callback(snap.docs.map((d) => ({ id: d.id, ...d.data() })))
    },
    // Optional — without it a failed listener (offline at start,
    // permission error) left callers waiting forever.
    (err) => onError?.(err)
  )
}

export async function markNotificationRead(uid, notificationId) {
  const notifRef = doc(db, 'users', uid, 'notifications', notificationId)
  const snap = await getDoc(notifRef)
  if (!snap.exists() || snap.data().read) return
  await updateDoc(notifRef, { read: true })
}

/**
 * Was missing — NotificationsPage.jsx imports this (reported runtime
 * error: "does not provide an export named 'deleteNotification'").
 * Same (uid, notificationId) signature as markNotificationRead right
 * above, for consistency. Security rule already permits this
 * (`allow delete: if isOwner(uid)` on users/{uid}/notifications/{id}),
 * no rules change needed — this was purely a missing service function.
 */
export async function deleteNotification(uid, notificationId) {
  await deleteDoc(doc(db, 'users', uid, 'notifications', notificationId))
}

export async function markAllNotificationsRead(uid) {
  const snap = await getDocs(query(notificationsCollection(uid), where('read', '==', false)))
  for (let i = 0; i < snap.docs.length; i += 450) {
    const batch = writeBatch(db)
    snap.docs.slice(i, i + 450).forEach((d) => batch.update(d.ref, { read: true }))
    await batch.commit()
  }
}

/** One notification of the signed-in user's own (owner-only by rules), or null if it no longer exists. */
export async function getNotificationById(uid, notificationId) {
  if (!uid || !notificationId) return null
  const snap = await getDoc(doc(db, 'users', uid, 'notifications', notificationId))
  return snap.exists() ? { id: snap.id, ...snap.data() } : null
}
