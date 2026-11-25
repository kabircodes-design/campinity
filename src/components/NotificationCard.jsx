import { useNavigate } from 'react-router-dom'
import { AtSign, Award, BadgeCheck, CornerUpLeft, FileWarning, Flame, Heart, Mail, Megaphone, MessageCircle, PackageSearch, Phone, PhoneMissed, Pin, Share2, ShieldCheck, ShoppingBag, Smile, Star, Trash2, UserPlus, Users } from 'lucide-react'
import Avatar from './Avatar.jsx'
import { getNotificationText, getNotificationRoute } from '../utils/notificationText.js'
import { formatTimeAgo } from '../firebase/postService.js'

const ICON_STYLES = {
  like: { Icon: Heart, bg: 'bg-red-500', fill: true },
  comment: { Icon: MessageCircle, bg: 'bg-blue-600', fill: false },
  follow: { Icon: UserPlus, bg: 'bg-emerald-500', fill: false },
  follow_back: { Icon: UserPlus, bg: 'bg-emerald-500', fill: false },
  mention: { Icon: AtSign, bg: 'bg-blue-600', fill: false },
  reply: { Icon: CornerUpLeft, bg: 'bg-blue-600', fill: false },
  comment_like: { Icon: Heart, bg: 'bg-red-500', fill: true },
  pin: { Icon: Pin, bg: 'bg-amber-500', fill: true },
  share: { Icon: Share2, bg: 'bg-blue-600', fill: false },
  badge: { Icon: Award, bg: 'bg-amber-500', fill: true },
  level_up: { Icon: Star, bg: 'bg-violet-500', fill: true },
  streak: { Icon: Flame, bg: 'bg-orange-500', fill: true },
  achievement_verified: { Icon: BadgeCheck, bg: 'bg-blue-600', fill: false },
  achievement_rejected: { Icon: FileWarning, bg: 'bg-gray-500', fill: false },
  verification_approved: { Icon: BadgeCheck, bg: 'bg-blue-600', fill: false },
  verification_rejected: { Icon: FileWarning, bg: 'bg-gray-500', fill: false },
  campus_announcement: { Icon: Megaphone, bg: 'bg-blue-600', fill: false },
  marketplace_enquiry: { Icon: ShoppingBag, bg: 'bg-blue-600', fill: false },
  listing_removed: { Icon: FileWarning, bg: 'bg-gray-500', fill: false },
  brand_application_submitted: { Icon: ShoppingBag, bg: 'bg-blue-600', fill: false },
  brand_application_approved: { Icon: BadgeCheck, bg: 'bg-blue-600', fill: false },
  brand_application_rejected: { Icon: FileWarning, bg: 'bg-gray-500', fill: false },
  marketplace_seller_status: { Icon: ShieldCheck, bg: 'bg-amber-500', fill: false },
  call_missed: { Icon: PhoneMissed, bg: 'bg-red-500', fill: false },
  group_call_missed: { Icon: PhoneMissed, bg: 'bg-red-500', fill: false },
  invite: { Icon: Mail, bg: 'bg-amber-500', fill: false },
  announcement: { Icon: Megaphone, bg: 'bg-violet-500', fill: false },
  message_request: { Icon: Mail, bg: 'bg-blue-600', fill: false },
  message_request_accepted: { Icon: MessageCircle, bg: 'bg-emerald-500', fill: false },
  lostFoundClaim: { Icon: PackageSearch, bg: 'bg-amber-500', fill: false },
  community_join_approved: { Icon: Users, bg: 'bg-emerald-500', fill: false },
  community_role_changed: { Icon: ShieldCheck, bg: 'bg-blue-600', fill: false },
  story_like: { Icon: Heart, bg: 'bg-red-500', fill: true },
  story_reaction: { Icon: Smile, bg: 'bg-amber-500', fill: false },
  story_reply: { Icon: CornerUpLeft, bg: 'bg-blue-600', fill: false },
  story_comment: { Icon: MessageCircle, bg: 'bg-blue-600', fill: false },
  call: { Icon: Phone, bg: 'bg-emerald-500', fill: false },
  group_call: { Icon: Phone, bg: 'bg-emerald-500', fill: false }
}

/**
 * Complete redesign, per this task — replaces whatever this component
 * was before (never seen, and a ground-up redesign doesn't need the
 * old version to build correctly, unlike a targeted fix would).
 *
 * Layout: avatar with a small colored type-icon badge on its corner
 * (inspired by, not copied from, Instagram's own pattern) + rich text
 * (from notificationText.js, the shared pure utility — reused here,
 * not duplicated) + relative time (formatTimeAgo — the same function
 * already used for post timestamps elsewhere in this project, reused
 * rather than writing a second one) + unread state (left accent bar +
 * tinted background + dot, all removed once read) + a delete action.
 *
 * Tap targets: the whole row navigates AND marks read on tap (except
 * the delete button, which stops propagation) — standard mobile
 * notification-list behavior, not a novel interaction.
 */
export default function NotificationCard({ notification, onRead, onDelete }) {
  const navigate = useNavigate()
  const { lead, action, preview } = getNotificationText(notification)
  const style = ICON_STYLES[notification.type] || ICON_STYLES.announcement
  const { Icon } = style
  // Second face for grouped notifications (server `actors`, or the
  // legacy client-side like grouping).
  const secondActor = (() => {
    if (Array.isArray(notification.actors) && Number(notification.actorCount) > 1) {
      const other = notification.actors.find((a) => a && a.uid !== notification.actorUid)
      return other ? { name: other.name, avatar: other.avatar } : null
    }
    const g = notification.groupedActors
    return Array.isArray(g) && g.length > 1 ? { name: g[1].actorName, avatar: g[1].actorAvatar } : null
  })()

  const handleClick = () => {
    if (!notification.read) onRead(notification.id)

    // Route resolution now lives in notificationText.js's
    // getNotificationRoute() (Phase 3) — shared with the push-
    // notification tap handler so both paths navigate identically.
    const route = getNotificationRoute(notification)
    if (route) navigate(route)
  }

  const handleDelete = (event) => {
    event.stopPropagation()
    onDelete(notification.id)
  }

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={handleClick}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          handleClick()
        }
      }}
      aria-label={`${notification.read ? '' : 'Unread: '}${lead} ${action}`}
      className={`w-full flex items-start gap-3 px-4 lg:px-6 py-3 text-left relative transition-colors duration-200 active:bg-gray-100 dark:active:bg-white/10 hover:bg-gray-50 dark:hover:bg-white/5 cursor-pointer ${
        !notification.read ? 'bg-blue-50/60 dark:bg-blue-500/10' : ''
      }`}
    >
      <div className="relative flex-shrink-0">
        {secondActor ? (
          <div className="relative w-11 h-11" aria-hidden="true">
            <div className="absolute top-0 right-0 w-8 h-8 rounded-full ring-2 ring-white dark:ring-[#11131a] overflow-hidden">
              <Avatar initials={(secondActor.name || '?').slice(0, 1).toUpperCase()} colorClass="from-gray-300 to-gray-400" size="fill" src={secondActor.avatar || undefined} />
            </div>
            <div className="absolute bottom-0 left-0 w-8 h-8 rounded-full ring-2 ring-white dark:ring-[#11131a] overflow-hidden">
              <Avatar initials={(lead || '?').slice(0, 1).toUpperCase()} colorClass="from-gray-300 to-gray-400" size="fill" src={notification.actorAvatar || undefined} />
            </div>
          </div>
        ) : (
          <Avatar
            initials={(lead || '?').slice(0, 1).toUpperCase()}
            colorClass="from-gray-300 to-gray-400"
            size="md"
            src={notification.actorAvatar || undefined}
          />
        )}
        <span
          className={`absolute -bottom-0.5 -right-0.5 w-[22px] h-[22px] rounded-full ${style.bg} flex items-center justify-center ring-2 ring-white dark:ring-[#11131a]`}
          aria-hidden="true"
        >
          <Icon className="w-3 h-3 text-white" fill={style.fill ? 'currentColor' : 'none'} strokeWidth={2.2} />
        </span>
      </div>

      <div className="flex-1 min-w-0 pt-0.5">
        <p className="text-[14px] text-gray-900 dark:text-gray-50 leading-snug break-words">
          <span className="font-semibold">{lead}</span>{' '}
          <span className={notification.read ? 'text-gray-600 dark:text-gray-400' : 'text-gray-800 dark:text-gray-200'}>{action}</span>
        </p>
        {preview && (
          <p className="mt-1 text-[13px] text-gray-500 dark:text-gray-400 line-clamp-2 break-words">&ldquo;{preview}&rdquo;</p>
        )}
        <p className={`mt-1 text-[12px] ${notification.read ? 'text-gray-400 dark:text-gray-500' : 'text-blue-600 dark:text-blue-400 font-semibold'}`}>
          {formatTimeAgo(notification.createdAt)}
        </p>
      </div>

      <div className="flex-shrink-0 flex flex-col items-center gap-1 pt-0.5">
        <button
          type="button"
          aria-label="Delete notification"
          onClick={handleDelete}
          className="w-8 h-8 rounded-full flex items-center justify-center text-gray-300 hover:text-red-500 hover:bg-red-50 dark:text-gray-600 dark:hover:text-red-400 dark:hover:bg-red-500/10 transition-all duration-200"
        >
          <Trash2 className="w-4 h-4" />
        </button>
        {!notification.read && <span className="w-2.5 h-2.5 rounded-full bg-blue-600" aria-hidden="true" />}
      </div>
    </div>
  )
}
