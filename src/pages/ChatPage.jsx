import { useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { useArrivals } from '../motion/motionHooks.js'
import { MessageCircleOff,
  ArrowLeft,
  Bell,
  BellOff,
  ChevronDown,
  ChevronUp,
  Clock,
  Flag,
  Image as ImageIcon,
  Info,
  LogOut,
  MoreVertical,
  Phone,
  Search,
  UserX,
  Users,
  Video,
  X
} from 'lucide-react'
import Avatar from '../components/Avatar.jsx'
import BottomNav from '../components/BottomNav.jsx'
import DesktopSidebar from '../components/DesktopSidebar.jsx'
import ChatListPanel from '../components/ChatListPanel.jsx'
import MessageBubble from '../components/MessageBubble.jsx'
import MessageInput from '../components/MessageInput.jsx'
import TypingIndicator from '../components/TypingIndicator.jsx'
import GroupSenderLabel from '../components/GroupSenderLabel.jsx'
import ReportModal from '../components/ReportModal.jsx'
import ChatMediaModal from '../components/ChatMediaModal.jsx'
import Loader from '../auth/components/Loader.jsx'
import { auth } from '../firebase/firebase.js'
import {
  markChatRead,
  subscribeToUserChats,
  subscribeToSentPendingChats,
  toggleMessageReaction,
  editMessage,
  deleteMessageForMe,
  deleteMessageForEveryone,
  toggleMuteChat,
  leaveGroup
} from '../firebase/chatService.js'
import { getProfileIdentityImage } from '../avatar/profileIdentity.js'
import { getAvatarColor, getInitials } from '../firebase/postService.js'
import { getUserProfile } from '../firebase/profileService.js'
import { subscribeToUnreadCount } from '../firebase/notificationService.js'
import { usePresence } from '../hooks/usePresence.js'
import { blockUser } from '../firebase/blockService.js'
import { useChat } from '../hooks/useChat.js'
import { useMessages } from '../hooks/useMessages.js'
import { useCallActions } from '../context/CallContext.jsx'
import { useAuth } from '../context/AuthContext.jsx'
import { displayNameOf } from '../identity/identity.js'
import { PrivateMedia } from '../media/privateMedia.jsx'

function dayLabelFor(timestamp) {
  if (!timestamp?.toDate) return ''
  const date = timestamp.toDate()
  const today = new Date()
  const yesterday = new Date()
  yesterday.setDate(today.getDate() - 1)

  const isSameDay = (a, b) =>
    a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()

  if (isSameDay(date, today)) return 'Today'
  if (isSameDay(date, yesterday)) return 'Yesterday'
  return date.toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' })
}

/**
 * Redesigned to match the finished Home page's design system, PLUS a
 * real fix for the reported scroll/composer bug: the previous version
 * only applied `overflow-y-auto` to the messages region (and
 * `overflow-hidden`/`h-screen` on its ancestor) at the `lg:` breakpoint
 * — on mobile there was no such constraint, so the whole PAGE scrolled
 * as one long document instead of just the message list, which is
 * exactly what made the composer "move away" while scrolling and
 * required manually scrolling down to reach the latest message. Fixed
 * by applying `h-screen overflow-hidden` on the conversation column and
 * `overflow-y-auto` on the message list at every breakpoint, not just
 * lg:. The actual scroll-to-bottom / "near bottom vs. show new-messages
 * button" / composer-stays-fixed LOGIC below was already correct
 * (confirmed by reading it) — only this CSS constraint was missing.
 */
export default function ChatPage() {
  const { chatId } = useParams()
  const navigate = useNavigate()
  const bottomRef = useRef(null)

  const { chat, otherProfile, otherUid, loading: chatLoading, error: chatError } = useChat(chatId)
  const { messages, loading: messagesLoading, error: messagesError, sending, sendMessage, retryMessage } = useMessages(
    chatId,
    otherUid
  )
  const { startCall, startGroupCall, isBusy } = useCallActions()

  const [listChats, setListChats] = useState([])
  const [listSentPending, setListSentPending] = useState([])
  const [listProfiles, setListProfiles] = useState({})
  const [listSearchTerm, setListSearchTerm] = useState('')
  const [unreadNotifCount, setUnreadNotifCount] = useState(0)
  const [reportOpen, setReportOpen] = useState(false)
  const [chatMenuOpen, setChatMenuOpen] = useState(false)
  const chatMenuRef = useRef(null)
  const fetchedUidsRef = useRef(new Set())
  const [mediaModalOpen, setMediaModalOpen] = useState(false)
  const [confirmLeaveOpen, setConfirmLeaveOpen] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchTerm, setSearchTerm] = useState('')
  const [searchMatchIndex, setSearchMatchIndex] = useState(0)

  useEffect(() => {
    const uid = auth.currentUser?.uid
    if (!uid) return undefined
    const unsubscribe = subscribeToUserChats(uid, (data) => {
      const safe = Array.isArray(data) ? data.filter(Boolean) : []
      setListChats(safe)
      safe.forEach((c) => {
        if (!c?.otherUid || fetchedUidsRef.current.has(c.otherUid)) return
        fetchedUidsRef.current.add(c.otherUid)
        getUserProfile(c.otherUid).then((p) => {
          if (p) setListProfiles((prev) => ({ ...prev, [c.otherUid]: p }))
        }).catch(() => {})
      })
    })
    const unsubscribeSent = subscribeToSentPendingChats(uid, (data) => {
      const safe = Array.isArray(data) ? data.filter(Boolean) : []
      setListSentPending(safe)
      safe.forEach((c) => {
        if (!c?.otherUid || fetchedUidsRef.current.has(c.otherUid)) return
        fetchedUidsRef.current.add(c.otherUid)
        getUserProfile(c.otherUid).then((p) => {
          if (p) setListProfiles((prev) => ({ ...prev, [c.otherUid]: p }))
        }).catch(() => {})
      })
    })
    return () => {
      unsubscribe()
      unsubscribeSent()
    }
  }, [])

  const listAllChats = [
    ...listChats,
    ...listSentPending.map((c) => ({ ...c, isPendingSent: true }))
  ].sort((a, b) => {
    const aMs = a.lastMessageAt?.toMillis ? a.lastMessageAt.toMillis() : 0
    const bMs = b.lastMessageAt?.toMillis ? b.lastMessageAt.toMillis() : 0
    return bMs - aMs
  })
  const normalizedListSearch = listSearchTerm.trim().toLowerCase()
  const listVisibleChats = normalizedListSearch
    ? listAllChats.filter((c) => {
        if (c.type === 'group') return (c.groupName || '').toLowerCase().includes(normalizedListSearch)
        const p = listProfiles[c.otherUid]
        return (
          (p?.displayName || '').toLowerCase().includes(normalizedListSearch) ||
          (p?.username || '').toLowerCase().includes(normalizedListSearch) ||
          (c.lastMessage || '').toLowerCase().includes(normalizedListSearch)
        )
      })
    : listAllChats

  const { profile } = useAuth()

  useEffect(() => {
    const uid = auth.currentUser?.uid
    const unsubscribe = subscribeToUnreadCount(uid, setUnreadNotifCount)
    return () => unsubscribe()
  }, [])

  const messagesContainerRef = useRef(null)
  const [showNewMessagesButton, setShowNewMessagesButton] = useState(false)
  const isNearBottomRef = useRef(true)
  // Tracks whether THIS conversation has already done its first
  // bottom-positioning — reset per chatId below. Opening a chat should
  // land on the latest message instantly (no visible scroll animation,
  // per the explicit "do not make the user watch the conversation
  // scroll" requirement); a message arriving later, while already
  // viewing the chat, is the one case that should still animate.
  const hasScrolledInitiallyRef = useRef(false)
  const [replyingTo, setReplyingTo] = useState(null)
  // Arrived from a Marketplace listing ("Message seller"): the next
  // message is tagged with that listing, so the seller gets a verified
  // "asked about <listing>" notification.
  const location = useLocation()
  const [enquiry, setEnquiry] = useState(() => location.state?.enquiry || null)
  useEffect(() => {
    setEnquiry(location.state?.enquiry || null)
  }, [chatId]) // eslint-disable-line react-hooks/exhaustive-deps
  const sendWithEnquiry = (text, options = {}) => {
    if (!enquiry?.productId) return sendMessage(text, options)
    const isText = !options.type || options.type === 'text'
    const tagged = {
      ...options,
      context: { kind: 'marketplaceEnquiry', productId: enquiry.productId },
      // The listing travels with the first message as a card (photo, title,
      // price) so the seller sees exactly which item it's about.
      ...(isText
        ? { type: 'shared_product', sharedPayload: { referenceId: enquiry.productId, referenceType: 'product', preview: { title: String(enquiry.productName || 'Listing').slice(0, 100), image: enquiry.imageUrl || null } } }
        : {})
    }
    setEnquiry(null)
    return sendMessage(text, tagged)
  }
  const ENQUIRY_QUICK_REPLIES = ['Is this still available?', 'What’s your best price?', 'Where can we meet?']
  const [highlightedMessageId, setHighlightedMessageId] = useState(null)
  const highlightTimeoutRef = useRef(null)

  // Clears the reply draft on chat switch — otherwise replying in chat A
  // then navigating to chat B without sending would silently carry the
  // reply-to reference into the wrong conversation.
  useEffect(() => {
    setReplyingTo(null)
  }, [chatId])

  useEffect(() => {
    return () => {
      if (highlightTimeoutRef.current) clearTimeout(highlightTimeoutRef.current)
    }
  }, [])

  // "Jump to original" only works for messages already loaded in this
  // page's real-time subscription (subscribeToMessages' own pageSize) —
  // reaching further back would need fetching older pages until found,
  // deliberately out of scope here. If it's not in the DOM, this is a
  // safe, silent no-op rather than a broken jump.
  const handleJumpToMessage = (messageId) => {
    const el = document.getElementById(`msg-${messageId}`)
    if (!el) return
    el.scrollIntoView({ behavior: 'smooth', block: 'center' })
    if (highlightTimeoutRef.current) clearTimeout(highlightTimeoutRef.current)
    setHighlightedMessageId(messageId)
    highlightTimeoutRef.current = setTimeout(() => setHighlightedMessageId(null), 1500)
  }

  // "Search in conversation" (group/chat menu) — searches messages
  // already loaded in this page's real-time subscription, the same
  // real limitation handleJumpToMessage above already documents and
  // accepts for this app's paginated message history; an honest, real
  // search over what's actually in memory, not a fake full-history
  // search this architecture has no backend for.
  const searchMatches = useMemo(() => {
    const term = searchTerm.trim().toLowerCase()
    if (!term) return []
    return messages.filter((m) => m.type === 'text' && (m.text || '').toLowerCase().includes(term))
  }, [messages, searchTerm])

  useEffect(() => {
    setSearchMatchIndex(0)
  }, [searchTerm])

  useEffect(() => {
    if (searchMatches.length === 0) return
    const clamped = Math.min(searchMatchIndex, searchMatches.length - 1)
    handleJumpToMessage(searchMatches[clamped].id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchMatchIndex, searchMatches])

  const handleReact = (messageId, emoji) => {
    if (!currentUid) return
    toggleMessageReaction(chatId, messageId, currentUid, emoji).catch(() => {})
  }

  const handleEdit = (messageId, newText) => {
    if (!currentUid) return
    editMessage(chatId, messageId, currentUid, newText).catch(() => {})
  }

  const handleDeleteForMe = (messageId) => {
    if (!currentUid) return
    deleteMessageForMe(chatId, messageId, currentUid).catch(() => {})
  }

  const handleDeleteForEveryone = (messageId) => {
    if (!currentUid) return
    deleteMessageForEveryone(chatId, messageId, currentUid).catch(() => {})
  }

  const handleMessagesScroll = () => {
    const el = messagesContainerRef.current
    if (!el) return
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight
    const nearBottom = distanceFromBottom < 120
    isNearBottomRef.current = nearBottom
    if (nearBottom) setShowNewMessagesButton(false)
  }

  const scrollToBottom = (behavior = 'smooth') => {
    bottomRef.current?.scrollIntoView({ behavior })
    setShowNewMessagesButton(false)
  }

  // Opening a conversation (or switching to a new one) always starts at
  // the latest message — isNearBottomRef defaults to true and this
  // effect fires the first time `messages` populates, same mechanism
  // that also handles new incoming messages while already at the
  // bottom. Only skips the jump if the user has manually scrolled up.
  //
  // ROOT CAUSE of "opening a chat visibly scrolls down": this always
  // used behavior: 'smooth', including for the very first positioning
  // after a conversation's messages load — a real, visible animated
  // scroll from wherever the container defaulted to (the top) down to
  // the bottom, exactly the "watch the conversation scroll" bug
  // reported. The fix: the FIRST time a given chatId reaches the
  // bottom, jump instantly ('auto', no animation); every subsequent
  // arrival — a new message landing while already at the bottom —
  // still animates smoothly, matching WhatsApp/Instagram's own actual
  // behavior (open = instant, live new message = smooth).
  useEffect(() => {
    if (isNearBottomRef.current) {
      const behavior = hasScrolledInitiallyRef.current ? 'smooth' : 'auto'
      bottomRef.current?.scrollIntoView({ behavior })
      hasScrolledInitiallyRef.current = true
    } else {
      setShowNewMessagesButton(true)
    }
  }, [messages])

  // Reset scroll tracking when switching conversations, so opening chat
  // B right after chat A doesn't inherit "user had scrolled up" from A,
  // and B gets its own instant (not animated) first positioning too.
  useEffect(() => {
    isNearBottomRef.current = true
    hasScrolledInitiallyRef.current = false
    setShowNewMessagesButton(false)
  }, [chatId])

  useEffect(() => {
    const uid = auth.currentUser?.uid
    if (!uid || !chatId) return
    markChatRead(chatId, uid).catch(() => {})
  }, [chatId, messages.length])

  const groupedMessages = useMemo(() => {
    const groups = []
    let lastLabel = null

    messages.forEach((message) => {
      const label = message.pending ? 'Today' : dayLabelFor(message.createdAt) || lastLabel || 'Today'
      if (label !== lastLabel) {
        groups.push({ type: 'separator', id: `sep-${message.id}`, label })
        lastLabel = label
      }
      groups.push({ type: 'message', id: message.id, message })
    })

    return groups
  }, [messages])

  // A known chat error (missing / no access / offline) wins over the
  // messages spinner — for a chat you can't read, the messages listener never
  // settles, which used to leave this page spinning forever.
  const loading = !chatError && (chatLoading || (messagesLoading && messages.length === 0))
  const displayName = displayNameOf(otherProfile)
  const isGroup = chat?.type === 'group'
  const currentUid = auth.currentUser?.uid
  // Phase 4B: new messages "rise" in (never the initial load or older
  // history). Only optimistic sends and incoming messages are eligible —
  // the server copy that replaces an optimistic send has a new id, and
  // animating it too would make the same bubble rise twice.
  const risingIds = useMemo(
    () => groupedMessages.filter((g) => g.type === 'message' && (g.message.pending || g.message.senderId !== currentUid)).map((g) => g.id),
    [groupedMessages, currentUid]
  )
  const arrivedIds = useArrivals(risingIds, chatId, { ready: !messagesLoading })
  const initials = getInitials(profile?.displayName || '')
  const myColorClass = getAvatarColor(currentUid || profile?.displayName)

  const isPending = chat?.status === 'pending'
  const isMyRequest = isPending && chat?.requestedBy === currentUid
  const pendingLimitReached = isMyRequest && (chat?.pendingMessageCount || 0) >= 1
  // The other person deleted their account (deleteMyAccount marks it); the
  // rules refuse new messages, so say so instead of offering a composer.
  const otherAccountDeleted = !isGroup && (chat?.deletedParticipants || []).some((uid) => uid !== currentUid)
  // Live presence (listener + 30s re-check). otherProfile itself is a
  // one-time fetch, so reading lastActiveAt from it froze the header on
  // whatever status the person had when the chat was opened.
  const otherPresence = usePresence(otherUid, { enabled: !isGroup && Boolean(otherUid) })
  const otherOnline = otherPresence.online

  // Same "unread" definition as ChatCard.jsx/subscribeToUnreadChatsCount
  // — derived from listAllChats (this page's own existing
  // subscribeToUserChats call for its desktop list column), not a
  // second Firestore listener just for this badge.
  const desktopUnreadChatsCount = listAllChats.filter(
    (c) => c.lastMessage && c.lastSenderId !== currentUid && !(c.readBy || []).includes(currentUid)
  ).length

  const handleCall = (type) => {
    // isBusy also guards against rapid double-clicks starting two
    // overlapping calls — startCall() itself no-ops once already
    // mid-call, but disabling the button is what stops the SPAM case
    // (many rapid clicks before the first click's state update lands).
    if (isGroup || !otherUid || isBusy) return
    startCall(otherUid, chatId, type)
  }

  const handleGroupCall = (type) => {
    if (!isGroup || isBusy || !chat?.participants?.length) return
    startGroupCall(chatId, type, chat.participants, chat.groupName, chat.groupAvatar)
  }

  // Chat header "..." menu (Report/Block) — replaces the removed
  // right-side info rail's own Safety section. Same real
  // handleBlock/setReportOpen this page already had; only where they're
  // triggered from changed.
  useEffect(() => {
    if (!chatMenuOpen) return undefined
    const handleOutside = (event) => {
      if (chatMenuRef.current && !chatMenuRef.current.contains(event.target)) setChatMenuOpen(false)
    }
    document.addEventListener('mousedown', handleOutside)
    return () => document.removeEventListener('mousedown', handleOutside)
  }, [chatMenuOpen])

  // Instagram/Facebook-style: tap the header identity to open that
  // person's real profile — the existing /student/:username route,
  // nothing new. React Router push, not a reload, so the browser Back
  // button returns straight to this exact conversation (chatId in the
  // URL is untouched by this navigation, and useChat/useMessages
  // re-subscribe correctly on remount the same way opening the chat
  // fresh already does).
  const handleOpenOtherProfile = () => {
    if (isGroup || !otherProfile?.username) return
    navigate(`/student/${otherProfile.username}`)
  }

  const handleBlock = async () => {
    if (!currentUid || !otherUid) return
    await blockUser(currentUid, otherUid).catch(() => {})
    navigate('/messages')
  }

  const isMuted = (chat?.mutedBy || []).includes(currentUid)
  const handleToggleMute = () => {
    setChatMenuOpen(false)
    if (!currentUid) return
    toggleMuteChat(chatId, currentUid).catch(() => {})
  }

  const handleLeaveGroup = async () => {
    if (!currentUid || leaving) return
    setLeaving(true)
    try {
      await leaveGroup(chatId, currentUid)
      navigate('/messages')
    } catch {
      setLeaving(false)
    }
  }

  if (loading) {
    return (
      <div className="min-h-screen w-full max-w-[100vw] overflow-x-hidden bg-gray-50 flex items-center justify-center">
        <Loader size="lg" tone="dark" />
      </div>
    )
  }

  if (chatError) {
    return (
      <div className="min-h-screen w-full max-w-[100vw] overflow-x-hidden bg-gray-50 dark:bg-[#09090f]">
        <div className="mx-auto max-w-[480px] lg:max-w-[520px] bg-white dark:bg-[#11131a] min-h-screen lg:shadow-sm flex items-center justify-center px-8 text-center">
          <div role="alert" className="animate-[fadeIn_220ms_ease]">
            <span className="mx-auto w-14 h-14 rounded-2xl bg-blue-50 dark:bg-blue-500/10 text-blue-600 dark:text-blue-400 flex items-center justify-center">
              <MessageCircleOff className="w-6 h-6" strokeWidth={1.8} />
            </span>
            <p className="mt-4 text-[17px] font-bold tracking-tight text-gray-900 dark:text-gray-50">Conversation unavailable</p>
            <p className="mt-1.5 text-sm text-gray-500 dark:text-gray-400 leading-relaxed">{chatError}</p>
            <button
              type="button"
              onClick={() => navigate('/messages')}
              className="mt-6 h-11 rounded-full bg-blue-600 text-white text-sm font-semibold px-6 shadow-sm shadow-blue-600/20 hover:bg-blue-700 active:scale-[0.98] transition-all duration-200"
            >
              Back to Messages
            </button>
          </div>
        </div>
        <BottomNav />
      </div>
    )
  }

  return (
    <>
      {/* ROOT-CAUSE FIX for "left navbar goes white when opening a chat":
          /messages/:chatId is a standalone route, not nested inside
          AppShell (see App.jsx) — this page keeps its own copy of this
          exact wrapper + DesktopSidebar instead. It used to set the
          background via a raw inline style={{backgroundColor:'#f8fafc'}}
          — completely invisible to the theme system (not even a `dark:`
          class, so none of theme-tokens.css's overrides could ever
          reach it), always #f8fafc regardless of mode. Now the same
          theme-aware class AppShell.jsx's own equivalent wrapper uses —
          .bg-[#f8fafc] resolves to var(--theme-background) in every
          mode (see theme-tokens.css), so this one class is already
          correct in both light and dark without a separate dark:
          variant. DesktopSidebar itself has no background of its own by
          design — it inherits from this wrapper, same as in AppShell. */}
      <div className="relative overflow-x-hidden lg:grid lg:h-screen lg:overflow-hidden lg:[grid-template-columns:minmax(240px,280px)_1fr] bg-[#f8fafc]">
        <DesktopSidebar unreadNotifications={unreadNotifCount} unreadMessages={desktopUnreadChatsCount} profile={profile} />

        {/* h-dvh (not h-screen) on mobile — 100vh on real mobile browsers
            is measured against the LARGEST possible viewport (address bar
            hidden), so the actual visible area is shorter than 100vh
            whenever the address bar is showing. That mismatch is what let
            the page become tall enough to scroll as a whole document,
            dragging the "sticky" header along with it instead of it
            staying fixed — sticky only holds still relative to ITS OWN
            scroll container, and here that container was actually taller
            than the visible screen. h-dvh tracks the real, current visible
            viewport on every mobile browser this app targets (already the
            established pattern in AuthLayout.jsx). Desktop is unaffected —
            lg:h-screen below still governs at that breakpoint. */}
        <div className="flex flex-col h-dvh lg:h-screen overflow-hidden min-w-0">
          {/* No page-specific desktop header here (deliberately, per a
              layout-bug fix) — it used to duplicate DesktopSidebar's own
              logo/nav one row down, showing two Campinity logos and two
              search bars on desktop at once. DesktopSidebar already
              covers navigation; the active conversation's own header
              below covers this page's specific chat context. */}
          <div className="flex-1 flex overflow-hidden min-h-0">
            {/* Desktop chat-list column — same panel MessagesPage.jsx uses. */}
            <div className="hidden lg:flex lg:flex-col w-[320px] flex-shrink-0 h-full border-r border-gray-100 bg-white overflow-y-auto">
              <div className="px-4 pt-4 pb-1">
                <h2 className="text-lg font-bold text-gray-900 tracking-tight">Messages</h2>
              </div>
              <ChatListPanel
                error=""
                allChats={listAllChats}
                visibleChats={listVisibleChats}
                profiles={listProfiles}
                searchTerm={listSearchTerm}
                onSearchChange={setListSearchTerm}
                activeChatId={chatId}
              />
            </div>

            {/* Active conversation — real flex-column, h-full +
                overflow-hidden at every breakpoint (not just lg:), which
                is the actual fix for "composer moves / have to scroll
                down manually" on mobile. */}
            <div className="flex-1 h-dvh lg:h-full overflow-hidden flex flex-col min-w-0 bg-white">
              <header className="sticky top-0 z-30 bg-white border-b border-gray-100 flex-shrink-0">
                <div className="h-14 flex items-center gap-2 px-3">
                  <button
                    type="button"
                    aria-label="Back"
                    onClick={() => navigate('/messages')}
                    className="lg:hidden w-9 h-9 flex-shrink-0 rounded-full flex items-center justify-center text-gray-500 hover:bg-gray-100 transition-all duration-200"
                  >
                    <ArrowLeft className="w-5 h-5" />
                  </button>
                  {isGroup ? (
                    <>
                      <button type="button" onClick={() => navigate(`/messages/${chatId}/info`)} className="flex items-center gap-2 flex-1 min-w-0 text-left">
                        {chat?.groupAvatar ? (
                          <PrivateMedia source={chat.groupAvatar} alt="" className="w-8 h-8 rounded-full object-cover flex-shrink-0" />
                        ) : (
                          <div className="w-8 h-8 rounded-full bg-gradient-to-br from-indigo-400 to-purple-500 flex items-center justify-center flex-shrink-0">
                            <Users className="w-4 h-4 text-white" />
                          </div>
                        )}
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-gray-900 truncate">{chat?.groupName || 'Group'}</p>
                          <p className="text-[11px] text-gray-400 truncate">{chat?.participants?.length || 0} members</p>
                        </div>
                      </button>
                      <button
                        type="button"
                        aria-label="Group voice call"
                        title="Group voice call"
                        onClick={() => handleGroupCall('voice')}
                        disabled={isBusy}
                        className="w-9 h-9 flex-shrink-0 rounded-full flex items-center justify-center text-gray-500 hover:bg-gray-100 disabled:opacity-40 disabled:hover:bg-transparent transition-all duration-200"
                      >
                        <Phone className="w-4.5 h-4.5" />
                      </button>
                      <button
                        type="button"
                        aria-label="Group video call"
                        title="Group video call"
                        onClick={() => handleGroupCall('video')}
                        disabled={isBusy}
                        className="w-9 h-9 flex-shrink-0 rounded-full flex items-center justify-center text-gray-500 hover:bg-gray-100 disabled:opacity-40 disabled:hover:bg-transparent transition-all duration-200"
                      >
                        <Video className="w-4.5 h-4.5" />
                      </button>
                      <button
                        type="button"
                        aria-label="Search in conversation"
                        title="Search in conversation"
                        onClick={() => setSearchOpen((v) => !v)}
                        className="w-9 h-9 flex-shrink-0 rounded-full flex items-center justify-center text-gray-500 hover:bg-gray-100 transition-all duration-200"
                      >
                        <Search className="w-4.5 h-4.5" />
                      </button>
                      <div className="relative flex-shrink-0" ref={chatMenuRef}>
                        <button
                          type="button"
                          aria-label="Group options"
                          onClick={() => setChatMenuOpen((v) => !v)}
                          className="w-9 h-9 rounded-full flex items-center justify-center text-gray-500 hover:bg-gray-100 transition-all duration-200"
                        >
                          <MoreVertical className="w-4.5 h-4.5" />
                        </button>
                        {chatMenuOpen && (
                          <div className="absolute right-0 top-11 w-52 rounded-xl border border-gray-100 bg-white shadow-lg py-1 z-40">
                            <button
                              type="button"
                              onClick={() => {
                                setChatMenuOpen(false)
                                navigate(`/messages/${chatId}/info`)
                              }}
                              className="w-full flex items-center gap-2 text-left px-3.5 py-2 text-sm text-gray-700 hover:bg-gray-50 transition-all duration-150"
                            >
                              <Info className="w-3.5 h-3.5 text-gray-400" /> Group info
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setChatMenuOpen(false)
                                setMediaModalOpen(true)
                              }}
                              className="w-full flex items-center gap-2 text-left px-3.5 py-2 text-sm text-gray-700 hover:bg-gray-50 transition-all duration-150"
                            >
                              <ImageIcon className="w-3.5 h-3.5 text-gray-400" /> Media, files &amp; links
                            </button>
                            <button
                              type="button"
                              onClick={handleToggleMute}
                              className="w-full flex items-center gap-2 text-left px-3.5 py-2 text-sm text-gray-700 hover:bg-gray-50 transition-all duration-150"
                            >
                              {isMuted ? <Bell className="w-3.5 h-3.5 text-gray-400" /> : <BellOff className="w-3.5 h-3.5 text-gray-400" />}
                              {isMuted ? 'Unmute' : 'Mute'} notifications
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setChatMenuOpen(false)
                                setConfirmLeaveOpen(true)
                              }}
                              className="w-full flex items-center gap-2 text-left px-3.5 py-2 text-sm text-red-500 hover:bg-red-50 transition-all duration-150"
                            >
                              <LogOut className="w-3.5 h-3.5" /> Leave group
                            </button>
                          </div>
                        )}
                      </div>
                    </>
                  ) : (
                    <>
                      {/* Instagram/Facebook-style tap-to-open-profile —
                          same identity block, just wrapped in a button
                          instead of a static div. cursor-pointer +
                          hover bg gives it real desktop affordance. */}
                      <button
                        type="button"
                        onClick={handleOpenOtherProfile}
                        className="flex items-center gap-2 flex-1 min-w-0 text-left rounded-lg -mx-1.5 px-1.5 py-1 hover:bg-gray-50 transition-all duration-200 cursor-pointer"
                      >
                        <div className="relative flex-shrink-0">
                          <Avatar
                            initials={getInitials(displayName)}
                            colorClass={getAvatarColor(otherUid || chatId)}
                            size="sm"
                            src={getProfileIdentityImage(otherProfile) || undefined}
                          />
                          {otherOnline && (
                            <span className="absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full bg-emerald-500 ring-2 ring-white" aria-label="Online" />
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-semibold text-gray-900 truncate">{otherAccountDeleted ? 'Deleted account' : displayName}</p>
                          {otherPresence.label && (
                            <p className={`text-[11px] truncate ${otherOnline ? 'text-emerald-600 font-medium' : 'text-gray-400'}`}>
                              {otherPresence.label}
                            </p>
                          )}
                        </div>
                      </button>
                      <button
                        type="button"
                        aria-label="Voice call"
                        title="Voice call"
                        onClick={() => handleCall('voice')}
                        disabled={isBusy || otherAccountDeleted}
                        className="w-9 h-9 flex-shrink-0 rounded-full flex items-center justify-center text-gray-500 hover:bg-gray-100 disabled:opacity-40 disabled:hover:bg-transparent transition-all duration-200"
                      >
                        <Phone className="w-4.5 h-4.5" />
                      </button>
                      <button
                        type="button"
                        aria-label="Video call"
                        title="Video call"
                        onClick={() => handleCall('video')}
                        disabled={isBusy || otherAccountDeleted}
                        className="w-9 h-9 flex-shrink-0 rounded-full flex items-center justify-center text-gray-500 hover:bg-gray-100 disabled:opacity-40 disabled:hover:bg-transparent transition-all duration-200"
                      >
                        <Video className="w-4.5 h-4.5" />
                      </button>
                      {/* Report/Block — the old right rail's own Safety
                          section, moved here (same handleBlock/
                          setReportOpen, same ReportModal already
                          rendered at the bottom of this page). z-40, not
                          the previous rail's implied z-30-and-under: see
                          ProfileHeader.jsx's identical fix for why an
                          open dropdown must clear a page's sticky
                          elements, not just happen to not collide. */}
                      <div className="relative flex-shrink-0" ref={chatMenuRef}>
                        <button
                          type="button"
                          aria-label="More options"
                          onClick={() => setChatMenuOpen((v) => !v)}
                          className="w-9 h-9 rounded-full flex items-center justify-center text-gray-500 hover:bg-gray-100 transition-all duration-200"
                        >
                          <MoreVertical className="w-4.5 h-4.5" />
                        </button>
                        {chatMenuOpen && (
                          <div className="absolute right-0 top-11 w-48 rounded-xl border border-gray-100 bg-white shadow-lg py-1 z-40">
                            <button
                              type="button"
                              onClick={() => {
                                setChatMenuOpen(false)
                                setSearchOpen((v) => !v)
                              }}
                              className="w-full flex items-center gap-2 text-left px-3.5 py-2 text-sm text-gray-700 hover:bg-gray-50 transition-all duration-150"
                            >
                              <Search className="w-3.5 h-3.5 text-gray-400" /> Search in conversation
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setChatMenuOpen(false)
                                setMediaModalOpen(true)
                              }}
                              className="w-full flex items-center gap-2 text-left px-3.5 py-2 text-sm text-gray-700 hover:bg-gray-50 transition-all duration-150"
                            >
                              <ImageIcon className="w-3.5 h-3.5 text-gray-400" /> Media, files &amp; links
                            </button>
                            <button
                              type="button"
                              onClick={handleToggleMute}
                              className="w-full flex items-center gap-2 text-left px-3.5 py-2 text-sm text-gray-700 hover:bg-gray-50 transition-all duration-150"
                            >
                              {isMuted ? <Bell className="w-3.5 h-3.5 text-gray-400" /> : <BellOff className="w-3.5 h-3.5 text-gray-400" />}
                              {isMuted ? 'Unmute' : 'Mute'} notifications
                            </button>
                            <div className="my-1 border-t border-gray-50" />
                            <button
                              type="button"
                              onClick={() => {
                                setChatMenuOpen(false)
                                setReportOpen(true)
                              }}
                              className="w-full flex items-center gap-2 text-left px-3.5 py-2 text-sm text-gray-700 hover:bg-gray-50 transition-all duration-150"
                            >
                              <Flag className="w-3.5 h-3.5 text-gray-400" /> Report
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setChatMenuOpen(false)
                                handleBlock()
                              }}
                              className="w-full flex items-center gap-2 text-left px-3.5 py-2 text-sm text-red-500 hover:bg-red-50 transition-all duration-150"
                            >
                              <UserX className="w-3.5 h-3.5" /> Block
                            </button>
                          </div>
                        )}
                      </div>
                    </>
                  )}
                </div>

                {isMyRequest && !otherAccountDeleted && (
                  <div className="flex items-center gap-1.5 px-4 py-2 bg-amber-50 border-t border-amber-100">
                    <Clock className="w-3.5 h-3.5 text-amber-600 flex-shrink-0" />
                    <p className="text-[12px] text-amber-700">
                      <span className="font-semibold">Message Request Sent</span> — waiting for acceptance
                    </p>
                  </div>
                )}

                {searchOpen && (
                  <div className="flex items-center gap-2 px-3 py-2 border-t border-gray-100 bg-gray-50">
                    <Search className="w-4 h-4 text-gray-400 flex-shrink-0" />
                    <input
                      type="text"
                      autoFocus
                      value={searchTerm}
                      onChange={(event) => setSearchTerm(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === 'Escape') {
                          setSearchOpen(false)
                          setSearchTerm('')
                        }
                      }}
                      placeholder="Search in conversation..."
                      className="flex-1 min-w-0 bg-transparent text-sm text-gray-900 placeholder:text-gray-400 outline-none"
                    />
                    {searchTerm.trim() && (
                      <span className="flex-shrink-0 text-[11px] text-gray-400">
                        {searchMatches.length > 0 ? `${searchMatchIndex + 1}/${searchMatches.length}` : 'No results'}
                      </span>
                    )}
                    <button
                      type="button"
                      aria-label="Previous match"
                      disabled={searchMatches.length === 0}
                      onClick={() => setSearchMatchIndex((i) => (i - 1 + searchMatches.length) % searchMatches.length)}
                      className="flex-shrink-0 w-7 h-7 rounded-full flex items-center justify-center text-gray-500 hover:bg-gray-200 disabled:opacity-30 transition-colors duration-150"
                    >
                      <ChevronUp className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      aria-label="Next match"
                      disabled={searchMatches.length === 0}
                      onClick={() => setSearchMatchIndex((i) => (i + 1) % searchMatches.length)}
                      className="flex-shrink-0 w-7 h-7 rounded-full flex items-center justify-center text-gray-500 hover:bg-gray-200 disabled:opacity-30 transition-colors duration-150"
                    >
                      <ChevronDown className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      aria-label="Close search"
                      onClick={() => {
                        setSearchOpen(false)
                        setSearchTerm('')
                      }}
                      className="flex-shrink-0 w-7 h-7 rounded-full flex items-center justify-center text-gray-400 hover:bg-gray-200 transition-colors duration-150"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                )}
              </header>

              <main
                ref={messagesContainerRef}
                onScroll={handleMessagesScroll}
                className="relative flex-1 overflow-y-auto px-4 py-4 space-y-3"
              >
                {messagesError && <p className="text-center text-xs text-red-500">{messagesError}</p>}

                {groupedMessages.length === 0 ? (
                  <div className="py-12 flex flex-col items-center text-center">
                    {isGroup ? (
                      <span className="w-20 h-20 rounded-full bg-blue-600 text-white flex items-center justify-center text-2xl font-bold">
                        {getInitials(chat?.groupName || 'Group')}
                      </span>
                    ) : (
                      <Avatar
                        initials={getInitials(displayName)}
                        colorClass={getAvatarColor(otherUid || chatId)}
                        size="xl"
                        src={getProfileIdentityImage(otherProfile) || undefined}
                      />
                    )}
                    <p className="mt-3 text-base font-bold text-gray-900">{isGroup ? chat?.groupName || 'Group chat' : displayName}</p>
                    {!isGroup && otherProfile?.username && <p className="text-[13px] text-gray-500">@{otherProfile.username}</p>}
                    <p className="mt-3 text-sm text-gray-500 max-w-[260px] leading-relaxed">
                      {isGroup ? 'Say hello to the group 👋' : 'No messages yet. Say hello 👋'}
                    </p>
                  </div>
                ) : (
                  groupedMessages.map((item, index) =>
                    item.type === 'separator' ? (
                      <div key={item.id} className="flex items-center justify-center py-2">
                        <span className="text-[11px] font-medium text-gray-500 bg-gray-100 rounded-full px-3 py-1">
                          {item.label}
                        </span>
                      </div>
                    ) : (
                      <div key={item.id} className={`space-y-1 ${arrivedIds.has(item.id) ? 'cm-rise' : ''}`}>
                      {isGroup &&
                        item.message.senderId !== currentUid &&
                        item.message.type !== 'call' &&
                        (groupedMessages[index - 1]?.type !== 'message' || groupedMessages[index - 1]?.message?.senderId !== item.message.senderId) && (
                          <GroupSenderLabel uid={item.message.senderId} />
                        )}
                      <MessageBubble
                        message={item.message}
                        isMine={item.message.senderId === currentUid}
                        currentUid={currentUid}
                        onRetry={retryMessage}
                        onReply={setReplyingTo}
                        onReact={handleReact}
                        onEdit={handleEdit}
                        onDeleteForMe={handleDeleteForMe}
                        onDeleteForEveryone={handleDeleteForEveryone}
                        onJumpToMessage={handleJumpToMessage}
                        highlighted={highlightedMessageId === item.message.id}
                      />
                      </div>
                    )
                  )
                )}
                <div ref={bottomRef} />
              </main>

              {showNewMessagesButton && (
                <div className="relative flex-shrink-0 flex justify-center -mt-14 mb-2 pointer-events-none">
                  <button
                    type="button"
                    onClick={() => scrollToBottom('smooth')}
                    className="pointer-events-auto flex items-center gap-1.5 rounded-full bg-gray-900 text-white text-xs font-semibold px-3.5 py-2 shadow-lg hover:bg-gray-800 transition-all duration-200"
                  >
                    ↓ New messages
                  </button>
                </div>
              )}

              <TypingIndicator
                chatId={chatId}
                currentUid={currentUid}
                otherDisplayName={!isGroup ? otherProfile?.displayName : undefined}
                otherPhotoUrl={!isGroup ? getProfileIdentityImage(otherProfile) : undefined}
              />

              <div className="flex-shrink-0 border-t border-gray-100 bg-white" style={{ paddingBottom: 'var(--app-safe-bottom, env(safe-area-inset-bottom))' }}>
                {otherAccountDeleted ? (
                  <p role="status" className="px-4 py-3.5 text-center text-xs text-gray-500">
                    This account has been deleted. You can still read your conversation, but you can't send new messages.
                  </p>
                ) : pendingLimitReached ? (
                  <p className="px-4 py-3.5 text-center text-xs text-gray-400">
                    You've sent your message — you can reply again once they accept.
                  </p>
                ) : (
                  <>
                  {enquiry?.productId && (
                    <div className="px-4 pt-2 text-[12.5px] text-gray-600" data-testid="enquiry-chip">
                      <div className="flex items-center gap-2">
                        <span className="inline-flex min-w-0 items-center gap-1.5 rounded-full bg-blue-50 px-3 py-1 text-blue-700">
                          <span className="truncate">Asking about {enquiry.productName || 'this listing'}</span>
                        </span>
                        <button type="button" aria-label="Don't link this listing" onClick={() => setEnquiry(null)} className="text-gray-400 hover:text-gray-600 px-1">×</button>
                      </div>
                      <div className="mt-2 flex gap-1.5 overflow-x-auto scroll-hidden" role="group" aria-label="Quick questions">
                        {ENQUIRY_QUICK_REPLIES.map((q) => (
                          <button key={q} type="button" disabled={sending} onClick={() => sendWithEnquiry(q)} className="whitespace-nowrap rounded-full border border-gray-200 bg-white px-3 py-1.5 text-[12.5px] font-medium text-gray-700 hover:border-blue-300 disabled:opacity-50">{q}</button>
                        ))}
                      </div>
                    </div>
                  )}
                  <MessageInput
                    onSend={sendWithEnquiry}
                    disabled={sending}
                    chatId={chatId}
                    replyingTo={replyingTo}
                    onCancelReply={() => setReplyingTo(null)}
                  />
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* No BottomNav here (deliberately) — an open chat is its own
          focused screen on mobile, exactly like WhatsApp/Instagram:
          the global bottom nav disappears while inside a conversation
          and returns the moment the user navigates back to /messages.
          It's still rendered normally by AppShell everywhere else. */}
      <ReportModal open={reportOpen} onClose={() => setReportOpen(false)} targetType="user" targetId={otherUid} targetOwnerUid={otherUid} />

      {mediaModalOpen && <ChatMediaModal chatId={chatId} onClose={() => setMediaModalOpen(false)} />}

      {confirmLeaveOpen && (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center px-4">
          <button
            type="button"
            aria-label="Cancel"
            onClick={() => !leaving && setConfirmLeaveOpen(false)}
            className="absolute inset-0 bg-black/40"
          />
          <div className="relative w-full max-w-[340px] rounded-2xl bg-white p-5 [animation:modalIn_200ms_cubic-bezier(0.16,1,0.3,1)]">
            <p className="text-sm font-semibold text-gray-900">Leave this group?</p>
            <p className="mt-1.5 text-sm text-gray-400">
              You won't be able to send or receive messages in "{chat?.groupName || 'this group'}" unless someone adds you
              back.
            </p>
            <div className="mt-4 flex items-center gap-2">
              <button
                type="button"
                onClick={() => setConfirmLeaveOpen(false)}
                disabled={leaving}
                className="flex-1 rounded-full border border-gray-200 text-gray-600 text-sm font-semibold py-2 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleLeaveGroup}
                disabled={leaving}
                className="flex-1 rounded-full bg-red-600 text-white text-sm font-semibold py-2 disabled:opacity-50"
              >
                {leaving ? 'Leaving…' : 'Leave'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
