import { Suspense, useEffect, useRef, useState } from 'react'
import { Outlet, useLocation, useNavigate } from 'react-router-dom'
import { Bell, Radar } from 'lucide-react'
import DesktopSidebar from './DesktopSidebar.jsx'
import BottomNav from './BottomNav.jsx'
import Logo from './Logo.jsx'
import BadgeUnlockToast from './BadgeUnlockToast.jsx'
import VerifiedAchievementUnlockToast from './VerifiedAchievementUnlockToast.jsx'
import CelebrationCenter from '../motion/CelebrationCenter.jsx'
import Loader from '../auth/components/Loader.jsx'
import { auth } from '../firebase/firebase.js'
import { subscribeToUnreadCount } from '../firebase/notificationService.js'
import { subscribeToUnreadChatsCount } from '../firebase/chatService.js'
import { useAuth } from '../context/AuthContext.jsx'
import { getMainTabIndex } from '../navigation/mainTabs.js'
import { useTabSwipe } from '../navigation/useTabSwipe.js'

/**
 * The persistent app shell — sidebar, global header and bottom nav are
 * mounted ONCE here and never remount on navigation between the 5
 * pages that use it (Home, Communities, Marketplace, Lost & Found,
 * Messages — see App.jsx's layout-route grouping). Only <Outlet/>'s
 * content changes.
 *
 * This is a literal extraction of the header/sidebar markup that was
 * previously byte-for-byte duplicated across those 5 pages (each one
 * independently fetched its own profile and unread count just to feed
 * this exact same header — see AuthContext.jsx and this file's own
 * subscribeToUnreadCount call for why that was the actual root cause
 * of the "navigation feels like a fresh page load" complaint, not
 * something CSS alone could fix).
 *
 * Each page keeps its OWN scroll/overflow choice for its content — this
 * component only provides a height-constrained `flex-1 min-h-0` slot
 * (not a fixed `overflow-y-auto`), because Messages deliberately does
 * NOT want whole-page scrolling (it manages its own internal chat-list/
 * conversation scroll regions), while Home/Communities/Marketplace/
 * Lost & Found each scroll as one normal block — forcing one behavior
 * here would have broken one or the other.
 */
export default function AppShell() {
  const navigate = useNavigate()
  const location = useLocation()
  const { profile } = useAuth()
  const [unreadNotifCount, setUnreadNotifCount] = useState(0)
  const [unreadChatsCount, setUnreadChatsCount] = useState(0)
  // Mobile-only header cluster (logo/notifications/radar) is a Home-page
  // thing, not a global one — matches how Instagram's own activity/heart
  // icon only lives on its Home tab, not every screen. Desktop is
  // unaffected (DesktopSidebar already covers navigation everywhere).
  const isHome = location.pathname === '/home'

  // Horizontal swipe between the main tabs — one shared mechanism for
  // every tab page (see useTabSwipe.js). The ref goes on the stable
  // slot below, not the keyed wrapper inside it, which remounts on
  // every navigation.
  const swipeRef = useTabSwipe()

  // Entrance animation for the incoming page, decided once per
  // navigation: moving between two main tabs (swipe, bottom-nav tap or
  // Android back) slides in from the side it came from; everything else
  // keeps the existing short fade-up. Held in a ref keyed by pathname so
  // later re-renders of the same page never restart the animation.
  const pageAnimRef = useRef({ path: location.pathname, name: 'campinity-fade-up' })
  if (pageAnimRef.current.path !== location.pathname) {
    const from = getMainTabIndex(pageAnimRef.current.path)
    const to = getMainTabIndex(location.pathname)
    const name =
      from !== -1 && to !== -1 ? (to > from ? 'campinity-tab-in-next' : 'campinity-tab-in-prev') : 'campinity-fade-up'
    pageAnimRef.current = { path: location.pathname, name }
  }

  useEffect(() => {
    const uid = auth.currentUser?.uid
    const unsubscribe = subscribeToUnreadCount(uid, setUnreadNotifCount)
    return () => unsubscribe()
  }, [])

  useEffect(() => {
    const uid = auth.currentUser?.uid
    if (!uid) return undefined
    const unsubscribe = subscribeToUnreadChatsCount(uid, setUnreadChatsCount)
    return () => unsubscribe()
  }, [])

  return (
    <>
      <div
        className="relative overflow-x-hidden lg:grid lg:h-screen lg:overflow-hidden lg:[grid-template-columns:minmax(240px,280px)_1fr] bg-[#f8fafc] dark:bg-[#09090f]"
      >
        <DesktopSidebar unreadNotifications={unreadNotifCount} unreadMessages={unreadChatsCount} profile={profile} />

        {/* lg:h-screen/lg:overflow-hidden — DESKTOP only, matching what
            every one of these pages' own outer wrapper already had.
            Deliberately NOT applied on mobile: Home/Communities/
            Marketplace/Lost & Found rely on normal document scroll
            with a `sticky` header on mobile today, and forcing a fixed-
            viewport flex column there too would silently change that
            for all four of them. Messages is the one exception (it
            already needs a fixed-height shell on mobile too, for its
            fixed composer) — it asserts that itself via `h-screen
            lg:h-full` on its own remaining content, which works
            correctly against both this conditional wrapper on desktop
            and no wrapper constraint at all on mobile. */}
        <div className="flex flex-col lg:h-screen lg:overflow-hidden overflow-x-hidden min-w-0">
          <header
            className={`sticky top-0 z-40 bg-white dark:bg-[#11131a] border-b border-gray-100 dark:border-white/10 flex-shrink-0 lg:block ${
              isHome ? 'block' : 'hidden'
            }`}
          >
            {/* Android status-bar clearance comes from the shared
                safe-area block in theme-tokens.css (body padding +
                status-bar strip, app-wide) — see that file for the full
                reasoning. Not repeated as inline padding or a sticky
                offset here: doing both would double the inset. */}
            <div className="h-14 flex items-center gap-3 px-4 lg:px-6">
              {isHome && (
                <button
                  type="button"
                  onClick={() => navigate('/home')}
                  aria-label="Campinity — go to Home"
                  className="lg:hidden flex items-center flex-shrink-0"
                >
                  <Logo className="w-7 h-7" withWordmark />
                </button>
              )}

              {/* Messages/Profile were removed from here — DesktopSidebar
                  already lists both as real nav items on desktop, AND
                  BottomNav already has both on mobile, so restoring them
                  here would just be pure duplication either way.
                  Notifications is different: DesktopSidebar covers it on
                  desktop, but BottomNav has no Notifications tab at all
                  (its own 5 items are Home/Messages/Marketplace/
                  Communities/Profile) — removing it from here alongside
                  Messages/Profile was a genuine regression, since it left
                  mobile with NO way to reach /notifications at all. Fixed
                  by making it explicitly mobile-only (lg:hidden) instead
                  of removed outright, rather than one rule applied at
                  every breakpoint.
                  isHome: on mobile, this whole cluster (logo/bell/radar)
                  is a Home-only top bar now — the same real pattern
                  Instagram's own activity icon uses (Home tab only, not
                  every screen). Desktop is untouched: Radar keeps its
                  `lg:flex` override below regardless of route, since
                  DesktopSidebar has no Radar entry on any page. */}
              <div className="flex items-center gap-1 ml-auto">
                {isHome && (
                  <button
                    type="button"
                    aria-label="Notifications"
                    onClick={() => navigate('/notifications')}
                    className="relative lg:hidden w-9 h-9 rounded-full flex items-center justify-center text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-white/10 active:scale-95 transition-all duration-200"
                  >
                    <Bell className="w-5 h-5" />
                    {unreadNotifCount > 0 && (
                      <span
                        data-testid="notif-badge"
                        aria-hidden="true"
                        className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-red-500 text-white text-[10px] font-bold leading-none flex items-center justify-center ring-2 ring-white dark:ring-[#11131a] tabular-nums"
                      >
                        {unreadNotifCount > 99 ? '99+' : unreadNotifCount}
                      </span>
                    )}
                  </button>
                )}
                <button
                  type="button"
                  aria-label="Radar"
                  onClick={() => navigate('/radar')}
                  className={`relative w-9 h-9 rounded-full items-center justify-center text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-white/10 active:scale-95 transition-all duration-200 lg:flex ${
                    isHome ? 'flex' : 'hidden'
                  }`}
                >
                  <Radar className="w-5 h-5" />
                </button>
              </div>
            </div>
          </header>

          <div ref={swipeRef} className="flex-1 min-h-0">
            <Suspense
              fallback={
                <div className="h-full flex items-center justify-center">
                  <Loader size="lg" tone="dark" />
                </div>
              }
            >
              {/* Keyed by pathname so switching between shell pages
                  retriggers a short, subtle entrance — the sidebar/header
                  above never re-render because of this key, only this
                  wrapper and whatever Outlet renders inside it.
                  fill-mode is 'backwards' (not 'both') on purpose: once
                  the animation ends no transform remains on this
                  wrapper, so position:fixed elements inside a page stay
                  fixed to the screen rather than to this box. */}
              <div
                key={location.pathname}
                className="h-full"
                style={{ animation: `${pageAnimRef.current.name} 0.22s cubic-bezier(0.22, 1, 0.36, 1) backwards` }}
              >
                <Outlet />
              </div>
            </Suspense>
          </div>
        </div>
      </div>

      {/* The post page has its own fixed comment composer at the bottom
          of the screen; the tab bar (and floating +) would sit on top of
          it, so it is hidden there, as on other social apps' comment
          screens. Back returns to the tabbed screen. */}
      {!/^\/post\//.test(location.pathname) && (
        <div className="lg:hidden">
          <BottomNav />
        </div>
      )}

      <BadgeUnlockToast uid={auth.currentUser?.uid} />
      <VerifiedAchievementUnlockToast uid={auth.currentUser?.uid} />
      {/* Phase 4B: XP / level-up / streak celebrations from server progress (read-only). */}
      <CelebrationCenter uid={auth.currentUser?.uid} />
    </>
  )
}
