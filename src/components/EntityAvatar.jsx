import { useEffect, useState } from 'react'
import { Users } from 'lucide-react'
import { PrivateMedia } from '../media/privateMedia.jsx'
import { getAvatarColor, getInitials } from '../firebase/postService.js'

/**
 * Profile pictures of Communities, Clubs and Groups — one place, so every
 * screen shows the same thing and never a broken image.
 *
 * - The picture is the entity's own square profile picture (community.icon /
 *   chat.groupAvatar), published only after manual Admin review. The cover
 *   image is a different thing and is never used as the avatar.
 * - No picture, or one that fails to load (deleted file, revoked access,
 *   offline): the default avatar — the community's initials on its colour,
 *   or the group icon.
 */
export function CommunityAvatar({ src, name = '', seed, className = 'w-10 h-10', rounded = 'rounded-xl', textClassName = 'text-sm', alt = '' }) {
  const [failed, setFailed] = useState(false)
  useEffect(() => setFailed(false), [src])
  const usable = typeof src === 'string' && /^(https?:|blob:|data:image\/)/.test(src) && !failed
  if (usable) {
    return <img src={src} alt={alt} loading="lazy" decoding="async" onError={() => setFailed(true)} className={`${className} ${rounded} object-cover`} data-entity-avatar="image" />
  }
  return (
    <span aria-hidden={alt ? undefined : 'true'} aria-label={alt || undefined} role={alt ? 'img' : undefined} data-entity-avatar="default" className={`${className} ${rounded} ${getAvatarColor(seed || name)} inline-flex items-center justify-center font-bold text-white select-none ${textClassName}`}>
      {getInitials(name) || '•'}
    </span>
  )
}

/** Group photo: private chat media (members get short-lived URLs). */
export function GroupAvatar({ source, className = 'w-11 h-11', iconClassName = 'w-5 h-5', alt = '' }) {
  const fallback = (
    <span data-entity-avatar="default" className={`${className} rounded-full bg-gradient-to-br from-indigo-400 to-purple-500 inline-flex items-center justify-center flex-shrink-0`}>
      <Users className={`${iconClassName} text-white`} aria-hidden="true" />
    </span>
  )
  if (!source) return fallback
  return (
    <PrivateMedia
      source={source}
      alt={alt}
      data-entity-avatar="image"
      className={`${className} rounded-full object-cover flex-shrink-0`}
      placeholder={<span className={`block ${className} rounded-full bg-gray-100 dark:bg-white/10`} />}
      fallback={fallback}
    />
  )
}
