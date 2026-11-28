// Android navigation compatibility (Galaxy A15, gesture AND three-button).
// The WebView is edge-to-edge (Capacitor 8 SystemBars), so anything anchored to
// the bottom edge must add the live bottom inset (--app-safe-bottom: 15 px with
// the gesture handle, 48 px with the three-button bar, 0 on web/desktop).
// Device finding: Share "Send", Save "New Collection" and the logout confirm sat
// under the Back/Home/Recents buttons. Android Back on Edit Profile dropped
// unsaved edits without the "Discard your changes?" prompt.
import { afterEach, describe, expect, test } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { useState } from 'react'

const SRC = process.env.SRC_DIR
const src = (f) => readFileSync(`${SRC}/${f}`, 'utf8')
afterEach(cleanup)

const SAFE = 'var(--app-safe-bottom)'
// [file, the bottom-anchored class that must include the inset, desktop value that must stay]
const ANCHORED = [
  ['sharing/ShareBottomSheet.jsx', `pb-[${SAFE}]`],
  ['saved/SaveBottomSheet.jsx', `pb-[${SAFE}]`],
  ['radar/RadarProfileSheet.jsx', `pb-[${SAFE}]`],
  ['components/ReportModal.jsx', `pb-[calc(${SAFE}+1.25rem)] sm:pb-5`],
  ['components/ChatMediaModal.jsx', `pb-[calc(${SAFE}+1.25rem)] sm:pb-5`],
  ['admin/pages/AdminCommunitiesPage.jsx', `pb-[calc(${SAFE}+1.25rem)] sm:pb-5`],
  ['admin/pages/AdminModerationPage.jsx', `pb-[calc(${SAFE}+1.25rem)] sm:pb-5`],
  ['pages/ModerationDashboardPage.jsx', `pb-[calc(${SAFE}+1.25rem)] sm:pb-5`],
  ['notices/NoticeBoard.jsx', `pb-[${SAFE}] sm:pb-0`],
  ['avatar/CampinityAvatarPicker.jsx', `pb-[${SAFE}] sm:pb-0`],
  ['components/BadgeDetailModal.jsx', `pb-[calc(${SAFE}+2rem)] sm:pb-5`],
  ['components/PointsDetailModal.jsx', `pb-[calc(${SAFE}+2rem)] sm:pb-5`],
  ['components/StreakDetailModal.jsx', `pb-[calc(${SAFE}+2rem)] sm:pb-5`],
  ['components/VerifiedAchievementDetailModal.jsx', `pb-[calc(${SAFE}+2rem)] sm:pb-5`],
  ['components/CommunityCoverEditor.jsx', `pb-[calc(${SAFE}+2rem)] sm:pb-5`],
  ['avatar/ProfilePhotoEditor.jsx', `pb-[calc(${SAFE}+2rem)] sm:pb-5`],
  ['pages/SettingsPage.jsx', `pb-[calc(${SAFE}+1.5rem)] sm:pb-0`],
  ['pages/EditProfilePage.jsx', `pb-[calc(${SAFE}+1.5rem)] sm:pb-0`],
  ['admin/components/AdminToast.jsx', `bottom-[calc(${SAFE}+1.5rem)]`],
  ['ads/AdsDashboardPage.jsx', `bottom-[calc(${SAFE}+1.5rem)]`],
  ['pages/BlockedUsersPage.jsx', `bottom-[calc(${SAFE}+1.5rem)]`],
  ['pages/CloseFriendsPage.jsx', `bottom-[calc(${SAFE}+1.5rem)]`],
  ['pages/MessagesSettingsPage.jsx', `bottom-[calc(${SAFE}+1.5rem)]`],
  ['ads/AdsDiscoveryPage.jsx', `bottom-[calc(${SAFE}+5rem)] lg:bottom-6`],
  ['pages/RequestsPage.jsx', `bottom-[calc(${SAFE}+5rem)] lg:bottom-6`],
  ['pages/StudentProfilePlaceholder.jsx', `bottom-[calc(${SAFE}+5rem)] lg:bottom-6`],
  ['pages/LeaderboardPage.jsx', `bottom-[calc(${SAFE}+5rem)] lg:bottom-6`],
  ['components/CallOverlay.jsx', `bottom-[calc(${SAFE}+6rem)] right-4 lg:bottom-6`],
  ['ads/CreateCampaignPage.jsx', `pb-[calc(${SAFE}+1rem)]`]
]

describe('bottom-anchored UI clears the system navigation area', () => {
  test.each(ANCHORED)('%s adds the live bottom inset (desktop value kept)', (file, cls) => {
    expect(src(file)).toContain(cls)
  })

  test('the inset token covers both env() and Capacitor\'s injected variable, and is 0 when absent', () => {
    const css = src('theme/theme-tokens.css')
    expect(css).toMatch(/--app-safe-bottom:\s*max\(env\(safe-area-inset-bottom, 0px\), var\(--safe-area-inset-bottom, 0px\)\)/)
    expect(src('components/BottomNav.jsx')).toMatch(/paddingBottom: 'var\(--app-safe-bottom/)
  })

  test('no bottom sheet or bottom toast is anchored to the raw edge any more', () => {
    for (const [file] of ANCHORED) {
      const s = src(file)
      expect(s, file).not.toMatch(/fixed bottom-6 left-1\/2|fixed bottom-20 lg:bottom-6|fixed bottom-24 right-4|rounded-t-2xl sm:rounded-2xl p-5 max-h-\[85vh\] (overflow-y-auto|flex flex-col)"|p-5 pb-8 sm:pb-5|justify-center px-4 pb-6 sm:pb-0/)
    }
  })

  test('the viewport opts into edge-to-edge insets (viewport-fit=cover)', () => {
    expect(readFileSync(`${SRC}/../index.html`, 'utf8')).toMatch(/viewport-fit=cover/)
  })
})

describe('Android Back on Edit Profile with unsaved edits', () => {
  test('the page registers Back like its on-screen back arrow', () => {
    const page = src('pages/EditProfilePage.jsx')
    expect(page).toContain('useBackToClose(isDirty && !confirmLeave && !isSaving, () => setConfirmLeave(true))')
    expect(page).toContain('useBackToClose(confirmLeave, () => setConfirmLeave(false))')
  })

  test('stack order: Back opens the prompt, Back again closes only the prompt, edits kept', async () => {
    const { useBackToClose, closeTopOverlay, openOverlayCount } = await import(`${SRC}/navigation/overlayBackStack.js`)
    let state
    function Page() {
      const [isDirty, setDirty] = useState(false)
      const [confirmLeave, setConfirmLeave] = useState(false)
      useBackToClose(isDirty && !confirmLeave, () => setConfirmLeave(true))
      useBackToClose(confirmLeave, () => setConfirmLeave(false))
      state = { isDirty, confirmLeave, setDirty }
      return null
    }
    render(<Page />)
    expect(openOverlayCount()).toBe(0) // clean form: Back navigates normally
    act(() => state.setDirty(true))
    expect(openOverlayCount()).toBe(1)
    act(() => { expect(closeTopOverlay()).toBe(true) })
    expect(state.confirmLeave).toBe(true) // prompt shown instead of leaving
    act(() => { expect(closeTopOverlay()).toBe(true) })
    expect(state).toMatchObject({ confirmLeave: false, isDirty: true }) // prompt closed, edits kept
    expect(openOverlayCount()).toBe(1)
    act(() => state.setDirty(false))
    expect(openOverlayCount()).toBe(0)
  })
})
