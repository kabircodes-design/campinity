import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate } from 'react-router-dom'
import { useMyVerification } from '../access/useMyVerification.js'
import { useOpenDocument } from '../hooks/useOpenDocument.js'
import VerificationGate from '../access/VerificationGate.jsx'
import { FEATURES } from '../access/permissions.js'
import {
  CalendarDays,
  Clock,
  FileText,
  GraduationCap,
  Heart,
  Layers,
  MapPin,
  MessageCircle,
  MoreHorizontal,
  PackageSearch,
  Pin,
  ShoppingBag,
  Users
} from 'lucide-react'
import { getDisplayFileName } from '../utils/postFile.js'
import Avatar from './Avatar.jsx'
import PostActionButton from './post/PostActionButton.jsx'
import MentionText from './MentionText.jsx'
import PostPoll from './PostPoll.jsx'
import VerifiedBadge from './VerifiedBadge.jsx'
import ReportModal from './ReportModal.jsx'
import ShareBottomSheet from '../sharing/ShareBottomSheet.jsx'
import SaveBottomSheet from '../saved/SaveBottomSheet.jsx'
import { subscribeToIsItemSaved } from '../saved/savedService.js'
import { postTypeConfig } from '../data/dummyFeed.js'
import { auth } from '../firebase/firebase.js'
import { likePost, unlikePost, subscribeToPostShareCount, deletePost, editPost, pinPost, unpinPost } from '../firebase/engagementService.js'
import { useBackToClose } from '../navigation/overlayBackStack.js'
import { usePrivateMediaUrl } from '../media/privateMedia.jsx'
import { usePop, hapticTick } from '../motion/motionHooks.js'

/**
 * 'general' and 'study' were added for Feature 4B (Create Post) — every
 * key in postTypeConfig must also have an icon here, or the badge below
 * throws trying to render an undefined component.
 */
const typeIcons = {
  general: Layers,
  study: GraduationCap,
  notes: FileText,
  event: CalendarDays,
  club: MessageCircle,
  marketplace: ShoppingBag,
  lostfound: PackageSearch
}

/**
 * No setInterval — computed once per render from a plain millisecond
 * timestamp, matching the explicit 'avoid expensive interval timers
 * per post' instruction. A page with 100 posts costs 100 cheap Date
 * subtractions, not 100 running timers.
 */
function formatExpiryBadge(expiresAtMs) {
  if (!expiresAtMs) return null
  const diffMs = expiresAtMs - Date.now()
  if (diffMs <= 0) return null // expired posts are filtered out of feeds already; this is a defensive fallback
  const minutes = Math.round(diffMs / 60000)
  const hours = Math.round(diffMs / 3600000)
  const days = Math.round(diffMs / 86400000)
  if (minutes < 60) return `Expires in ${minutes}m`
  if (hours < 24) return `Expires in ${hours}h`
  if (days === 1) return 'Expires tomorrow'
  return `Expires in ${days}d`
}

export default function PostCard({ post, onDeleted = () => {}, canModerate = false, onPinChanged = () => {} }) {
  const expiryBadgeText = formatExpiryBadge(post.expiresAtMs)
  const verified = useMyVerification()
  const [verificationGateOpen, setVerificationGateOpen] = useState(false)
  const { openDocument, opening: openingDocument, error: documentError, clearError: clearDocumentError } = useOpenDocument()
  const navigate = useNavigate()
  const config = postTypeConfig[post.type]
  const TypeIcon = typeIcons[post.type]

  const [liked, setLiked] = useState(post.likedByMe)
  const [likeCount, setLikeCount] = useState(post.likes)
  const [shareSheetOpen, setShareSheetOpen] = useState(false)
  const [saveSheetOpen, setSaveSheetOpen] = useState(false)
  const [isSaved, setIsSaved] = useState(false)

  useEffect(() => {
    const uid = auth.currentUser?.uid
    if (!uid) return undefined
    return subscribeToIsItemSaved(uid, 'post', post.id, setIsSaved)
  }, [post.id])

  // Phase 4B: pop the bookmark only when the USER just saved (opened the
  // save sheet and the server-confirmed saved state flipped on) — never
  // when the saved state first loads.
  const [savePop, popSave] = usePop()
  const saveIntentRef = useRef(false)
  const prevSavedRef = useRef(isSaved)
  useEffect(() => {
    if (isSaved && !prevSavedRef.current && saveIntentRef.current) {
      saveIntentRef.current = false
      popSave()
      hapticTick()
    }
    prevSavedRef.current = isSaved
  }, [isSaved, popSave])
  const isOwner = auth.currentUser?.uid && post.userId === auth.currentUser.uid
  const [shareCount, setShareCount] = useState(post.shareCount || 0)
  const [menuOpen, setMenuOpen] = useState(false)
  const [reportOpen, setReportOpen] = useState(false)
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  useBackToClose(menuOpen, () => setMenuOpen(false))
  useBackToClose(confirmingDelete, () => setConfirmingDelete(false))
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState('')
  const [isDeleted, setIsDeleted] = useState(false)
  const [isEditing, setIsEditing] = useState(false)
  const [editText, setEditText] = useState(post.text || '')
  const [editSaving, setEditSaving] = useState(false)
  const [editError, setEditError] = useState('')
  const [currentText, setCurrentText] = useState(post.text || '')
  const [isEdited, setIsEdited] = useState(Boolean(post.edited))
  const [isPinned, setIsPinned] = useState(Boolean(post.pinned))
  const [pinBusy, setPinBusy] = useState(false)
  const [pinError, setPinError] = useState('')

  const handleTogglePin = async () => {
    if (pinBusy) return
    setPinBusy(true)
    setPinError('')
    const nextPinned = !isPinned
    try {
      if (nextPinned) {
        await pinPost(post.id, auth.currentUser?.uid)
      } else {
        await unpinPost(post.id)
      }
      setIsPinned(nextPinned)
      onPinChanged(post.id, nextPinned)
    } catch (err) {
      setPinError(err?.message || 'Could not update pin.')
      window.setTimeout(() => setPinError(''), 3000)
    } finally {
      setPinBusy(false)
    }
  }

  useEffect(() => {
    if (!isOwner) return undefined
    const unsubscribe = subscribeToPostShareCount(post.id, setShareCount)
    return unsubscribe
  }, [isOwner, post.id])

  // Deleted/suspended/anonymous authors have no username: nothing to open.
  const goToProfile = () => {
    if (post.username) navigate(`/student/${post.username}`)
  }
  const goToPost = () => navigate(`/post/${post.id}`)
  const goToCommunity = (event) => {
    event.stopPropagation()
    navigate(`/community/${post.communityId}`)
  }

  const handleSaveEdit = async () => {
    if (editSaving) return
    setEditSaving(true)
    setEditError('')
    try {
      await editPost(post.id, auth.currentUser?.uid, { text: editText })
      setCurrentText(editText.trim())
      setIsEdited(true)
      setIsEditing(false)
    } catch (err) {
      setEditError(err?.message || 'Could not save your changes. Please try again.')
    } finally {
      setEditSaving(false)
    }
  }

  const handleDeletePost = async () => {
    if (deleting) return
    setDeleting(true)
    setDeleteError('')
    try {
      await deletePost(post.id, auth.currentUser?.uid)
      setIsDeleted(true)
      onDeleted(post.id)
    } catch (err) {
      setDeleteError(err?.message || 'Could not delete this post. Please try again.')
      setDeleting(false)
    }
  }

  // Phase 4B: replayable like pop + burst (see PostActionButton popKey).
  const [likePop, popLike] = usePop()

  const toggleLike = async () => {
    const nextLiked = !liked
    setLiked(nextLiked)
    setLikeCount((prev) => (nextLiked ? prev + 1 : prev - 1))
    if (nextLiked) {
      popLike()
      hapticTick()
    }

    const uid = auth.currentUser?.uid
    if (!uid) return

    try {
      if (nextLiked) {
        await likePost(post.id, uid)
      } else {
        await unlikePost(post.id, uid)
      }
    } catch {
      // Roll back the optimistic update if the write failed.
      setLiked(!nextLiked)
      setLikeCount((prev) => (nextLiked ? prev - 1 : prev + 1))
    }
  }

  // Double-tap-to-like is idempotent, never a toggle — matches the
  // reference apps' own behavior (double-tapping an already-liked post
  // just re-plays the heart pop for delight, it never unlikes). Reuses
  // the exact same likePost() + optimistic/rollback pattern as
  // toggleLike above, and reuses that same like pop, so the
  // like-button icon pops in sync too, not a second, disconnected
  // animation system.
  const handleDoubleTapLike = async () => {
    if (liked) return
    setLiked(true)
    setLikeCount((prev) => prev + 1)
    popLike()
    hapticTick()

    const uid = auth.currentUser?.uid
    if (!uid) return
    try {
      await likePost(post.id, uid)
    } catch {
      setLiked(false)
      setLikeCount((prev) => prev - 1)
    }
  }

  const handleShare = () => {
    setShareSheetOpen(true)
  }

  if (isDeleted) return null

  return (
    <>
    <article className="mx-3 mb-3 rounded-2xl border border-gray-100 dark:border-white/10 bg-white dark:bg-[#11131a] shadow-[0_1px_3px_rgba(15,23,42,0.04)] dark:shadow-none active:bg-gray-50/60 dark:active:bg-white/5 lg:mb-4 lg:hover:border-gray-200 dark:lg:hover:border-white/20 lg:hover:shadow-[0_4px_16px_rgba(15,23,42,0.06)] dark:lg:hover:shadow-none transition-all duration-300">
      {/* "Posted in X" — only when this post has a communityId (community
          posts now live in the same posts/ collection as everything
          else, distinguished only by this field). Deliberately placed
          ABOVE the author row, matching "Posted in Coding Club" appearing
          above the post per the brief, and stops click propagation so
          tapping the badge opens the community, not the post. */}
      {post.communityId && (
        <div className="flex items-center justify-between gap-2 px-4 lg:px-6 pt-3">
          <button
            type="button"
            onClick={goToCommunity}
            className="flex items-center gap-1.5 text-[12px] font-medium text-blue-600 hover:text-blue-700 dark:text-blue-400 dark:hover:text-blue-300 transition-all duration-300"
          >
            <Users className="w-3.5 h-3.5" />
            Posted in {post.communityName || 'a community'}
          </button>
          {isPinned && (
            <span className="flex-shrink-0 flex items-center gap-1 text-[11px] font-semibold text-amber-600 dark:text-amber-400">
              <Pin className="w-3 h-3" fill="currentColor" />
              Pinned
            </span>
          )}
        </div>
      )}
      {pinError && <p className="px-4 lg:px-6 pt-1.5 text-[11px] text-red-500">{pinError}</p>}

      <div className={`flex items-start gap-3 px-4 lg:px-6 ${post.communityId ? 'pt-2' : 'pt-4'}`}>
        <button type="button" onClick={goToProfile} aria-label={`Open ${post.name}'s profile`}>
          <Avatar initials={post.initials} colorClass={post.avatarColor} size="md" src={post.avatarUrl || undefined} />
        </button>

        <div className="flex-1 min-w-0">
          <div className="flex items-start justify-between gap-2">
            <button type="button" onClick={goToProfile} className="min-w-0 text-left">
              <p className="flex items-center gap-1 text-sm font-semibold text-gray-900 dark:text-gray-50">
                <span className="truncate min-w-0">{post.name}</span>
                <VerifiedBadge verified={post.verified} size="sm" />
              </p>
              {(() => {
                // Only real parts, joined — no orphan " · " when a field is missing.
                const meta = [post.username && `@${post.username}`, post.department, post.year, post.college].filter(Boolean).join(' · ')
                return meta ? <p className="text-xs text-gray-400 dark:text-gray-500 truncate">{meta}</p> : null
              })()}
            </button>
            <div className="relative flex-shrink-0">
                <button
                  type="button"
                  aria-label="Post options"
                  onClick={() => setMenuOpen((v) => !v)}
                  className="text-gray-300 hover:text-gray-500 dark:text-gray-600 dark:hover:text-gray-400 transition-all duration-300"
                >
                  <MoreHorizontal className="w-[18px] h-[18px]" />
                </button>
                {menuOpen && (
                  <div className="absolute right-0 top-6 w-44 rounded-xl border border-gray-100 dark:border-white/10 bg-white dark:bg-[#181b24] shadow-lg py-1 z-30">
                    {canModerate && post.communityId && (
                      <button
                        type="button"
                        disabled={pinBusy}
                        onClick={() => {
                          setMenuOpen(false)
                          handleTogglePin()
                        }}
                        className="w-full text-left px-3.5 py-2 text-sm text-gray-700 hover:bg-gray-50 dark:text-gray-300 dark:hover:bg-white/5 disabled:opacity-50 transition-all duration-150"
                      >
                        {isPinned ? 'Unpin from community' : 'Pin to community'}
                      </button>
                    )}
                    {isOwner && (
                      <button
                        type="button"
                        onClick={() => {
                          setMenuOpen(false)
                          setEditText(currentText)
                          setEditError('')
                          setIsEditing(true)
                        }}
                        className="w-full text-left px-3.5 py-2 text-sm text-gray-700 hover:bg-gray-50 dark:text-gray-300 dark:hover:bg-white/5 transition-all duration-150"
                      >
                        Edit post
                      </button>
                    )}
                    {(isOwner || canModerate) && (
                      <button
                        type="button"
                        onClick={() => {
                          setMenuOpen(false)
                          setConfirmingDelete(true)
                        }}
                        className="w-full text-left px-3.5 py-2 text-sm text-red-500 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-500/10 transition-all duration-150"
                      >
                        Delete post
                      </button>
                    )}
                    {!isOwner && (
                      <button
                        type="button"
                        onClick={() => {
                          setMenuOpen(false)
                          setReportOpen(true)
                        }}
                        className="w-full text-left px-3.5 py-2 text-sm text-gray-700 hover:bg-gray-50 dark:text-gray-300 dark:hover:bg-white/5 transition-all duration-150"
                      >
                        Report post
                      </button>
                    )}
                  </div>
                )}
              </div>
          </div>

          <div className="mt-1.5 flex items-center gap-2">
            <span
              className={`inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-full ${config.color}`}
            >
              <TypeIcon className="w-3 h-3" />
              {config.label}
            </span>
            <span className="text-[11px] text-gray-400 dark:text-gray-500">{post.time}</span>
          </div>
        </div>
      </div>

      {isEditing ? (
        <div className="px-4 lg:px-6 mt-3">
          <textarea
            value={editText}
            onChange={(event) => setEditText(event.target.value)}
            rows={3}
            autoFocus
            className="w-full resize-none rounded-xl border border-gray-200 dark:border-white/10 bg-gray-50 dark:bg-white/5 px-3.5 py-2.5 text-[14.5px] text-gray-900 dark:text-gray-50 outline-none focus:bg-white dark:focus:bg-white/10 focus:border-blue-500 focus:ring-4 focus:ring-blue-50 dark:focus:ring-blue-500/15 transition-all duration-300"
          />
          {editError && <p className="mt-1.5 text-xs text-red-500 dark:text-red-400">{editError}</p>}
          <div className="mt-2 flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setIsEditing(false)
                setEditText(currentText)
                setEditError('')
              }}
              disabled={editSaving}
              className="rounded-full border border-gray-200 dark:border-white/10 text-gray-700 dark:text-gray-300 text-xs font-semibold px-4 py-1.5 disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleSaveEdit}
              disabled={editSaving || !editText.trim()}
              className="rounded-full bg-blue-600 text-white text-xs font-semibold px-4 py-1.5 disabled:opacity-50"
            >
              {editSaving ? 'Saving…' : 'Save'}
            </button>
          </div>
        </div>
      ) : (
        <>
          {/* Not a <button> here (Mentions pass) — MentionText below
              renders its own nested <button> per @mention, which is
              invalid inside another <button>; a div with the same
              role/keyboard handling avoids that while MentionText's own
              stopPropagation() still keeps a mention tap from also
              triggering this row's navigate. */}
          <div
            role="button"
            tabIndex={0}
            onClick={goToPost}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault()
                goToPost()
              }
            }}
            className="block w-full text-left cursor-pointer"
          >
            <p className="px-4 lg:px-6 mt-3 text-[14.5px] text-gray-700 dark:text-gray-300 leading-relaxed">
              <MentionText text={currentText} />
              {isEdited && <span className="ml-1.5 text-xs text-gray-400 dark:text-gray-500 font-normal">· Edited</span>}
            </p>
          </div>
          {/* Image is deliberately NOT inside the tap-to-open button — it
              responds to double-tap-to-like only (matching the reference
              apps' own actual feed behavior: the photo itself isn't a
              single-tap navigation target, avoiding a click-delay hack
              that would otherwise make every single tap feel slower). */}
          {(post.imageUrl || post.imagePreviewUrl) && (
            <PostImage src={post.imageUrl || post.imagePreviewUrl} onDoubleTapLike={handleDoubleTapLike} />
          )}
          {post.poll && <PostPoll postId={post.id} poll={post.poll} />}
        </>
      )}

      {post.file && (
        <>
          <button
            type="button"
            disabled={openingDocument}
            onClick={() => {
              // UX-level pre-check only — the real authorization
              // boundary is storage.rules' campusDocuments()/
              // postDocuments() read rule (owner OR verified), enforced
              // fresh on every getDownloadURL() call inside
              // useOpenDocument. This just avoids sending an unverified
              // non-owner into a request that Storage would reject
              // anyway, showing the verification prompt immediately
              // instead.
              if (verified === false && !isOwner) {
                setVerificationGateOpen(true)
                return
              }
              clearDocumentError()
              openDocument(post)
            }}
            className="mx-4 lg:mx-6 mt-3 flex items-center gap-3 rounded-xl border border-gray-100 dark:border-white/10 bg-gray-50 dark:bg-white/5 p-3 w-[calc(100%-2rem)] lg:w-[calc(100%-3rem)] text-left hover:border-blue-100 dark:hover:border-blue-500/30 hover:bg-gray-100/70 dark:hover:bg-white/10 disabled:opacity-60 transition-all duration-300"
          >
            <div className="w-10 h-10 rounded-lg bg-blue-600 flex items-center justify-center flex-shrink-0">
              <FileText className="w-5 h-5 text-white" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-sm font-medium text-gray-900 dark:text-gray-50 truncate">{getDisplayFileName(post.file)}</p>
              <p className="text-xs text-gray-400 dark:text-gray-500">
                {openingDocument ? 'Opening…' : `PDF${post.file.size ? ` · ${post.file.size}` : ''}`}
              </p>
              {verified === false && !isOwner && (
                <p className="text-[11px] text-blue-600 dark:text-blue-400 font-medium mt-0.5">🔒 Verified members · Verify to open →</p>
              )}
            </div>
          </button>
          {/* Surfaces openDocument's async failure (Storage permission
              denied, missing object, network blip) directly under the
              attachment instead of silently reverting to normal state. */}
          {documentError && (
            <p role="alert" className="mx-4 lg:mx-6 mt-1.5 text-xs text-red-500 dark:text-red-400">
              {documentError}
            </p>
          )}
        </>
      )}

      <VerificationGate
        open={verificationGateOpen}
        onClose={() => setVerificationGateOpen(false)}
        feature={FEATURES.VIEW_CAMPUS_PDF}
      />

      {expiryBadgeText && (
        <p className="mx-4 lg:mx-6 mt-2 text-[11px] text-gray-400 dark:text-gray-500">⏳ {expiryBadgeText}</p>
      )}

      {post.type === 'event' && post.event && (
        <button
          type="button"
          onClick={goToPost}
          className="mx-4 lg:mx-6 mt-3 rounded-xl overflow-hidden border border-gray-100 dark:border-white/10 w-[calc(100%-2rem)] lg:w-[calc(100%-3rem)] text-left"
        >
          <div className="h-28 bg-gradient-to-br from-blue-600 to-indigo-700 flex items-center justify-center">
            <CalendarDays className="w-8 h-8 text-white/80" />
          </div>
          <div className="p-3 bg-white dark:bg-[#151721]">
            <p className="text-sm font-semibold text-gray-900 dark:text-gray-50">{post.event.title}</p>
            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-gray-400 dark:text-gray-500">
              <span className="flex items-center gap-1">
                <Clock className="w-3.5 h-3.5" />
                {post.event.date}
              </span>
              <span className="flex items-center gap-1">
                <MapPin className="w-3.5 h-3.5" />
                {post.event.location}
              </span>
            </div>
          </div>
        </button>
      )}

      {post.type === 'marketplace' && post.marketplace && (
        <button
          type="button"
          onClick={goToPost}
          className="mx-4 lg:mx-6 mt-3 flex items-center gap-3 rounded-xl border border-gray-100 dark:border-white/10 p-3 w-[calc(100%-2rem)] lg:w-[calc(100%-3rem)] text-left hover:border-blue-100 dark:hover:border-blue-500/30 transition-all duration-300"
        >
          <div className="w-14 h-14 rounded-lg bg-gray-100 dark:bg-white/10 flex items-center justify-center flex-shrink-0">
            <ShoppingBag className="w-6 h-6 text-gray-400 dark:text-gray-500" />
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-medium text-gray-900 dark:text-gray-50 truncate">{post.marketplace.item}</p>
            <p className="text-sm font-bold text-emerald-600 dark:text-emerald-400 mt-0.5">{post.marketplace.price}</p>
          </div>
        </button>
      )}

      {post.type === 'lostfound' && post.lostFound && (
        <div className="mx-4 lg:mx-6 mt-3 flex items-center gap-3 rounded-xl border border-pink-100 dark:border-pink-500/20 bg-pink-50/50 dark:bg-pink-500/10 p-3">
          <PackageSearch className="w-5 h-5 text-pink-500 dark:text-pink-400 flex-shrink-0" />
          <p className="text-sm font-medium text-gray-900 dark:text-gray-50 min-w-0">
            {post.lostFound.status} near {post.lostFound.location}
          </p>
        </div>
      )}

      <div className="flex items-center gap-1 px-2 lg:px-4 py-1.5 mt-1">
        <PostActionButton
          action="like"
          active={liked}
          showLabel={false}
          label={liked ? 'Unlike' : 'Like'}
          count={likeCount}
          onClick={toggleLike}
          className="px-2"
          popKey={likePop}
        />
        <PostActionButton action="comment" showLabel={false} label="Comments" count={post.comments} onClick={goToPost} className="px-2" />
        <PostActionButton action="share" label="Share" onClick={handleShare} className="px-2 ml-auto">
          {isOwner && shareCount > 0 && <span className="text-gray-400 dark:text-gray-500">· {shareCount}</span>}
        </PostActionButton>
        <PostActionButton action="save" active={isSaved} showLabel={false} label={isSaved ? 'Saved' : 'Save'} onClick={() => { saveIntentRef.current = true; setSaveSheetOpen(true) }} popKey={savePop} className="w-10" />
      </div>

      <ShareBottomSheet
        open={shareSheetOpen}
        onClose={() => setShareSheetOpen(false)}
        referenceType="post"
        referenceId={post.id}
        preview={{
          title: post.text?.slice(0, 80) || 'Shared post',
          subtitle: post.name,
          username: post.username,
          image: post.imagePreviewUrl || null
        }}
      />

      <SaveBottomSheet
        open={saveSheetOpen}
        onClose={() => setSaveSheetOpen(false)}
        entityType="post"
        entityId={post.id}
        preview={{
          title: post.text?.slice(0, 80) || 'Saved post',
          subtitle: post.name,
          username: post.username,
          image: post.imagePreviewUrl || null
        }}
      />
    </article>

    {confirmingDelete &&
      createPortal(
        <div className="fixed inset-0 z-[9999] flex items-center justify-center px-6">
          <button
            type="button"
            aria-label="Cancel"
            onClick={() => !deleting && setConfirmingDelete(false)}
            className="absolute inset-0 bg-black/40"
          />
          <div className="relative w-full max-w-[340px] rounded-2xl bg-white dark:bg-[#15171f] p-5 shadow-xl">
            <p className="text-base font-bold text-gray-900 dark:text-gray-50">Delete post?</p>
            <p className="mt-1.5 text-sm text-gray-500 dark:text-gray-400 leading-relaxed">
              This will permanently remove your post and its comments. This action cannot be undone.
            </p>
            {deleteError && <p className="mt-2 text-xs text-red-500 dark:text-red-400">{deleteError}</p>}
            <div className="mt-5 flex items-center gap-2">
              <button
                type="button"
                onClick={() => setConfirmingDelete(false)}
                disabled={deleting}
                className="flex-1 rounded-full border border-gray-200 dark:border-white/10 text-gray-700 dark:text-gray-300 text-sm font-semibold py-2.5 hover:border-gray-300 dark:hover:border-white/20 disabled:opacity-50 transition-all duration-300"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleDeletePost}
                disabled={deleting}
                className="flex-1 rounded-full bg-red-600 text-white text-sm font-semibold py-2.5 hover:bg-red-700 disabled:opacity-50 transition-all duration-300"
              >
                {deleting ? 'Deleting...' : 'Delete'}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      <ReportModal
        open={reportOpen}
        onClose={() => setReportOpen(false)}
        targetType="post"
        targetId={post.id}
        targetOwnerUid={post.userId}
      />
    </>
  )
}

/**
 * Real fix for a confirmed, previously-missing feature: PostCard.jsx
 * never rendered an <img> tag at all, even though posts have carried
 * a real image field since post creation existed. Small, local, and
 * single-use — not extracted to its own file since it's only ever
 * used here. Loading skeleton and error fallback match the same
 * pattern already established in MessageBubble.jsx/StoryViewer.jsx.
 * max-h keeps a very tall or wide image from breaking the desktop
 * application-shell's scroll container (see HomePage.jsx's lg:h-screen
 * lg:overflow-y-auto center column) — an unbounded image here would
 * otherwise force that column taller than intended.
 */
function PostImage({ src: source, onDoubleTapLike }) {
  const [status, setStatus] = useState('loading') // 'loading' | 'ready' | 'error'
  const [heartPop, setHeartPop] = useState(false)
  // Phase 4A (D3): a private community's photo is a storage PATH resolved to a
  // short-lived, membership-checked URL; public photos pass through (https only).
  const { url: src, failed } = usePrivateMediaUrl(source)

  if (status === 'error' || failed) {
    return (
      <div className="mx-4 lg:mx-6 mt-3 rounded-2xl bg-gray-100 dark:bg-white/10 h-40 flex items-center justify-center">
        <span className="text-xs text-gray-400 dark:text-gray-500">Couldn't load image</span>
      </div>
    )
  }

  const handleDoubleClick = () => {
    onDoubleTapLike?.()
    setHeartPop(true)
    window.setTimeout(() => setHeartPop(false), 700)
  }

  return (
    <div
      onDoubleClick={handleDoubleClick}
      className="mx-4 lg:mx-6 mt-3 rounded-2xl overflow-hidden bg-gray-100 dark:bg-white/10 relative select-none"
    >
      {status === 'loading' && <div className="absolute inset-0 cm-skeleton" />}
      <img
        src={src}
        alt=""
        onLoad={() => setStatus('ready')}
        onError={() => setStatus('error')}
        draggable={false}
        className={`w-full max-h-[420px] lg:max-h-[520px] object-cover transition-opacity duration-300 ${
          status === 'ready' ? 'opacity-100' : 'opacity-0'
        }`}
      />
      {heartPop && (
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
          <Heart
            className="w-20 h-20 text-white drop-shadow-lg [animation:heartPop_700ms_cubic-bezier(0.16,1,0.3,1)]"
            fill="currentColor"
          />
        </div>
      )}
    </div>
  )
}
