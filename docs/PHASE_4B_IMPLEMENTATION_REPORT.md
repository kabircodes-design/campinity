# Phase 4B: Experience and Motion Implementation Report

**Status:** implemented locally in the `campinity-ui-restore` worktree. Nothing has been staged, committed, pushed, merged or deployed, and no APK has been rebuilt.
**Starting point:** `db5b1b1`, plus the uncommitted Phase 4A work, which is preserved untouched. Phase 4B edits to files that Phase 4A also changed are small, targeted additions.
**Device verification:** none. The phone was unavailable, so **nothing here has been verified on a real Android device.** Section 9 is the checklist for that.

---

## 1. Features implemented

| Area | What was built |
|---|---|
| **Mascot** | `CampusBuddy` is an animatable SVG redraw of Campinity's *own* existing mascot (`public/campinity-mascot.webp`): a glossy rounded device with a dark screen face, cyan pill eyes, a violet smile and an orbiting ring of light. It has 8 moods: welcome, happy, celebrate, encourage, curious, thinking, oops and sleepy. Each mood has its own eyes, mouth and body motion. It is about 3 KB, makes no network requests, and is decorative by default. |
| **Motion language** | `src/motion/motion.css` defines one shared vocabulary: **pop** (confirm), **rise** (arrive), **drop-in** (toast), **stagger** (lists), **shimmer** (loading), **burst** (reward particles), **confetti** (milestones), **orbit/float/blink/bounce/nod** (mascot). It also sets the timing and easing tokens and the brand colours from the logo and mascot. The Admin app loads the same stylesheet. |
| **Branded states** | `MascotState` combines the mascot, a title, one sentence and up to two actions. The error kind uses `role="alert"`; empty and loading use `role="status"`. The shared `EmptyState` components (`ui/Premium.jsx` and the Marketplace `components.jsx`) take a `mood` prop. |
| **Gamification celebrations** | `CelebrationCenter` is mounted once in `AppShell`. It shows an **XP chip** (+N XP), a **level-up card** (level, tier title and emoji from `config.js`) and a **streak-milestone card** (3, 7, 15, 30, 50, 100, 150, 200 and 365 days). It is driven **only** by the server-written `userProgress/{uid}`. `BadgeUnlockToast` was restyled with the cheering mascot, a drop-in and a gold particle burst. |
| **Micro-interactions** | One shared `PopBurst` and `usePop` pair, with an optional haptic tick, is used for: post **like** (feed and post page), post **save**, Marketplace **save** (both product cards), **follow**, and community **join**. Chat: new incoming and optimistic outgoing messages **rise** in. Notifications **stagger** in. Story reactions add a **haptic** to the existing floating emoji. |
| **Loading states** | The shimmer skeleton (`.cm-skeleton`) replaces `animate-pulse` in the shared Notification, Search and Comment skeletons, the Home story tray, the PostCard image placeholder, the community lists, the Marketplace product skeleton and the Radar loading cards. |
| **Onboarding and auth** | The signup success overlay now shows the celebrating mascot, with the original drawn check as a badge. The post-onboarding welcome intro adds the waving mascot. The verify-email result screen shows the mascot in an outcome mood, with the original status icon kept as its badge. VerifyCollege "submitted" and "already verified" show the mascot. The Radar error and empty states are branded. |

## 2. Files changed

**New**
- `src/mascot/CampusBuddy.jsx`: the mascot.
- `src/mascot/MascotState.jsx`: branded empty, error and loading state.
- `src/motion/motion.css`: motion tokens, keyframes, utilities, mascot animation and the reduced-motion block.
- `src/motion/motionHooks.js`: `usePop`, `hapticTick`, `useArrivals`, and a re-export of `useReducedMotion`.
- `src/motion/PopBurst.jsx`: the shared pop-and-burst confirmation.
- `src/motion/celebrations.js`: pure rules that decide *what* to celebrate from server progress.
- `src/motion/CelebrationCenter.jsx`: the XP, level-up and streak UI.
- `tests/phase4b-motion.test.jsx`: 27 tests.
- `docs/PHASE_4B_IMPLEMENTATION_REPORT.md`: this report.

**Modified**

| Group | Files | Change |
|---|---|---|
| Entry points and hooks | `src/main.jsx`, `admin-app/src/main.jsx` | Import `motion.css`. |
| | `src/hooks/useReducedMotion.js` | Now the single implementation: it reads the preference synchronously and tolerates a missing `matchMedia`. Existing users (`Loader`, `RadarSignature`) benefit. |
| Shell and celebration | `src/components/AppShell.jsx` | Mounts `CelebrationCenter`. |
| | `src/components/BadgeUnlockToast.jsx` | Mascot, drop-in, burst, `role="status"`, safe-area top. The award and seen logic is unchanged. |
| Empty states (same copy) | `EmptyNotifications`, `EmptyChat`, `SearchEmptyState`, `CommentEmptyState`, `EmptyFollowState` (all in `src/components/`) | Now use the mascot; the wording is unchanged. |
| | `src/components/ui/Premium.jsx` | `EmptyState` takes `mood`. |
| | `src/marketplace/components.jsx` | `EmptyState` shows the mascot by default; save pop; shimmer skeleton. |
| Skeletons | `src/components/NotificationSkeleton.jsx`, `SearchSkeleton.jsx`, `CommentSkeleton.jsx` | Shimmer instead of pulse. |
| Interactions | `src/components/post/PostActionButton.jsx` | New `popKey` prop. |
| | `src/components/PostCard.jsx` | Like pop and haptic (replaces the old scale-125 timer), save pop on user intent only, image shimmer. |
| | `src/pages/PostDetailPage.jsx` | Like pop. |
| | `src/components/ProfileHeader.jsx` | Follow pop after a successful write. |
| | `src/components/CommunityCard.jsx` | Join pop and burst after a successful join. |
| | `src/components/ProductCard.jsx` | Save pop. |
| | `src/pages/ChatPage.jsx` | New-message rise. |
| | `src/pages/NotificationsPage.jsx` | Stagger, plus moods on the error and filter-empty states. |
| | `src/components/StoryViewer.jsx` | Reaction haptic. |
| Onboarding and auth (presentation only) | `src/components/SignupCelebration.jsx`, `src/components/CampinityIntro.jsx`, `src/auth/pages/VerifyEmailPage.jsx`, `src/pages/VerifyCollegePage.jsx` | Mascot added. |
| Discovery and lists | `src/pages/RadarPage.jsx`, `src/pages/HomePage.jsx`, `src/pages/DiscoverCommunitiesPage.jsx`, `src/pages/CommunityDetailPage.jsx`, `src/saved/SavedLibraryPage.jsx`, `src/marketplace/MarketplaceHome.jsx`, `src/marketplace/BrandStorefrontPage.jsx`, `src/marketplace/SavedListingsPage.jsx` | Shimmer skeletons and mascot moods. |

**Not touched:**
- `firestore.rules`, `storage.rules`, Cloud Functions, Admin authorization, auth flows and logic, data, `package.json` and dependencies.
- The original `campinity` worktree.

## 3. Mascot and motion design decisions

- **Owned identity, not borrowed.** The character is a vector version of the mascot Campinity already ships. Its signature (a screen face plus orbiting rings of light) comes from that artwork. No other app's mascot, poses, colours or celebration choreography were used. The body is light and the screen dark, as in the original, so it reads the same in light and dark themes. The marketing site's raster mascot is unchanged and remains consistent with it.
- **Name.** The component is named `CampusBuddy` as a code name only. The public name of the mascot is the owner's decision; one candidate is "Campi".
- **Moods map to meaning:**
  - *sleepy*: nothing needs you (all caught up);
  - *curious*: empty, go explore;
  - *thinking*: searching or loading, or no matches;
  - *encourage*: almost there or try again;
  - *oops*: something failed;
  - *celebrate*: success or a milestone;
  - *welcome*: onboarding.
- **One motion vocabulary.** Every confirmation is the same spring pop, every arrival the same rise, every reward the same particle burst, tinted per action: rose for like, blue for save, green for join, gold for badges. Timings are 160, 240 and 420 ms with a single ease-out and a single spring curve. This makes the app feel like one product instead of 30 hand-tuned transitions.
- **Server-authoritative celebrations.** `celebrations.js` only *compares* the newest server snapshot of `userProgress/{uid}` with the last one this device showed. It never writes, awards or calls a function; a test asserts zero writes.
  - **Baseline.** The baseline is stored in localStorage under `campinity:celebrated:{uid}`. That key uses the account-scoped prefix, so it is cleared on sign-out or account switch. The first snapshot after sign-in is recorded silently, so there is never a burst of old celebrations.
  - **Offline, cache and pending writes.** Snapshots served from the cache or carrying pending writes are ignored.
  - **Delayed responses.** A late server snapshot is still compared with the last shown state, so it celebrates once. If several streak days were skipped, it celebrates the highest milestone crossed.
  - **Duplicates.** Event ids are stable and the baseline is shared across tabs, so a duplicate delivery, a second tab or a remount does not repeat a celebration.
  - **Stale data.** The level and XP baselines only ever move up. The streak baseline follows the server, because a streak can reset and be earned again.
  - **Noise.** XP gains under 5 (likes and messages) show no chip, which avoids constant interruption. Celebrations are queued, so only one shows at a time.
- **Non-blocking.** Celebrations float above the bottom navigation with no backdrop. The XP chip is pointer-transparent. Auto-dismiss timers run only while the app is visible, so nothing is missed in the background.
- **Confirm only real outcomes.**
  - Follow and join pop *after* the write succeeds; these flows were already non-optimistic.
  - Like pops optimistically, matching the existing optimistic like and its rollback.
  - Save pops only when the user opened the save sheet and the server-confirmed saved state turned on, never when it first loads.
  - Chat: the server copy of an optimistic message has a new id. Animating it too would make the same bubble rise twice, so only optimistic and incoming messages are eligible.

## 4. Screens and user journeys improved

1. **Sign up, verify, onboard and arrive home.**
   - Signup success: the mascot celebrates.
   - Verify-email result: the mascot reflects the outcome (celebrate, encourage or oops).
   - Post-onboarding intro: the mascot waves the student in.
   - Verify College "submitted" and "already verified": the mascot appears.
2. **Earning progress anywhere in the app.** The XP chip, the level-up card with "See progress" (to `/progress`), the streak milestones and the restyled badge unlock.
3. **Feed and post.** Like pop and burst with haptic, save pop, shimmer while an image loads, a branded empty state for comments.
4. **Chat.** A branded empty inbox, and new messages rise in. The initial load and older history never animate.
5. **Notifications.** Shimmer skeleton, staggered rows (at most 180 ms), and branded "all caught up", error and filter-empty states.
6. **Communities.** Join pop and burst; shimmer in Discover and on the community detail page.
7. **Marketplace.** Save pop on both product-card variants, shimmer product skeleton, and branded empty and error states on Home, Saved and Brand storefront.
8. **Profile.** The follow pop, plus branded empty states on Followers and Following.
9. **Campus discovery (Radar).** Shimmer cards and branded "no one yet", "no matches" (with Clear filters) and error (with Try again) states.
10. **Search and Saved library.** Branded no-results state (suggestions kept), branded error and empty states.

## 5. Accessibility and reduced-motion behaviour

- `@media (prefers-reduced-motion: reduce)` turns off **every** `cm-*` animation, including the mascot, shimmer, pop, rise and stagger. It removes the press transform and hides purely decorative layers (burst, confetti, ring, float-up). A test checks this block.
- In JavaScript:
  - `CelebrationCenter` omits the confetti layer under reduced motion.
  - `hapticTick` does nothing under reduced motion.
  - framer-motion is already globally `reducedMotion="user"` (`main.jsx`), which covers the signup overlay and story reactions.
- **Meaning is always in text:**
  - the mascot is `aria-hidden` unless given a `title`;
  - celebrations are `role="status"` with `aria-live="polite"` and read "Level up, Level 5, Explorer" and similar;
  - error states are `role="alert"`.
- All existing labels, `aria-pressed` states and copy are unchanged; tests assert the copy of the converted empty states. Buttons keep 36–40 px or larger touch targets. Celebration cards have explicit Continue and See progress buttons and never trap focus.
- `useReducedMotion` now reads the preference on the first render, so decorative layers are never mounted for a frame and then removed.

## 6. Android performance considerations

- **Compositor only.** Every keyframe animates only `transform` and `opacity`; a test parses the stylesheet to enforce this. There are no layout, paint, filter or box-shadow animations.
- **No layout shift.**
  - Skeletons keep fixed sizes (the shimmer is a `::after` translate).
  - The pop and burst are absolutely positioned inside an inline wrapper.
  - Celebrations are fixed overlays.
  - The default `.cm-skeleton` radius and position use `:where()`, so Tailwind's `rounded-*` and `absolute` classes still win.
- **No new dependencies or assets.**
  - The mascot is inline SVG (about 3 KB of markup), with gradient ids unique per instance, which a test covers.
  - Celebrations use CSS rather than new framer-motion trees.
  - Confetti is 16 fixed elements with a deterministic pattern (no random values per render), mounted only during a celebration.
- **Re-renders.**
  - `usePop` re-keys one small wrapper, so no parent tree re-renders and no timers are used.
  - `useArrivals` is memoised against the message-id list.
  - `CelebrationCenter` holds a single cheap document listener. It reads the raw document, not `subscribeToUserProgress`, which would re-query badges and rank on every change.
- **Leaks.** All listeners and timers are cleaned up on unmount or uid change, and the visibility listener is removed.
- **Delays.** Stagger is capped at 180 ms; nothing waits on an animation before showing content.
- **Infinite loops.** The mascot float, blink and orbit animations are short CSS loops on a few SVG groups. Only one mascot is usually on screen (an empty state or a toast).

## 7. Tests and build results

| Check | Result |
|---|---|
| New `tests/phase4b-motion.test.jsx` | **27/27 pass.** Covers mascot moods and fallback, accessibility, unique gradient ids, `MascotState` roles and actions, preserved empty-state copy, compositor-only keyframes, the reduced-motion block, stylesheet loaded by both apps, pop replay and first-render silence, `PostActionButton` accessibility, haptics, `useArrivals`, and the celebration rules. The `CelebrationCenter` tests show that the cache and first snapshot are silent, a level-up celebrates once with **no writes**, a duplicate or remount does not repeat, the queue order is correct, See progress opens `/progress`, the XP chip auto-dismisses and is pointer-transparent, reduced motion has no confetti, and there is no listener when signed out. |
| Full unit suite (`tests/`, excluding emulator, e2e and storage) | **523 / 528 pass** on the concurrent run. All 5 failures are **5-second timeouts** in `admin-control-ui.test.jsx` (4) and `composer-profile-ui.test.jsx` (1). Re-run on their own, **both files pass, 17/17.** These are the known load-related timeouts (the Admin Users one was already recorded in Phase 4A), not Phase 4B regressions; none of these tests exercise Phase 4B code paths. |
| Web build (`vite build`, output to scratchpad) | **Success** (3m 23s). It shows the existing >500 kB chunk-size warning (pre-existing). |
| Admin build (`vite build --config admin-app/vite.config.mjs`, output to scratchpad) | **Success** (14.7s). It shows the same pre-existing chunk warning. |
| ESLint | **Not runnable (pre-existing).** The repo has no `eslint.config.*` for ESLint 10. Hook order was checked by hand: in `PostDetailPage` the new hook was moved above its early returns. |
| Emulator suites | Not re-run. Phase 4B changes no rules, functions or data paths. |

## 8. Known limitations

- **Device verification is partial.** A Galaxy A15 (Android 17) was tested on 2026-11-27; see `docs/ANDROID_DEVICE_TEST_REPORT.md` and the status block at the end of section 9. Haptic strength, TalkBack, sustained-scroll smoothness and tablet layouts were not verified.
- **Celebrations appear on app-shell screens only.** Full-screen routes (Radar, Progress, chat threads, post and product detail) don't mount the celebration layer or the badge toast. A level-up earned there is deferred, not lost: it plays once on the next shell screen. This was verified on the device.
- **Fixed after device testing.** The first build placed celebrations 88 px above the bottom, directly on the nav's floating "Create post" button. They now sit at `--app-safe-bottom` + 152 px (the `CELEBRATION_BOTTOM` constant, covered by a regression test), and the badge toast uses `--app-safe-top`.
- **XP chip threshold.** Gains of 1–4 XP are intentionally silent, and they still move the baseline, so many small gains never add up to a chip.
- **Fresh sign-in.** A level-up or streak that happens while signed out, or before this device has a baseline, is not celebrated retroactively; it is recorded silently. The badge toast keeps its own existing 2-minute grace rule.
- **Chat switch.** Switching chats can, for one render, compare the new chat with the previous chat's list. At most the last three messages of the newly opened chat may rise once.
- **Light-only Marketplace states.** The Marketplace `EmptyState` keeps its existing light-only card styling, as before. The mascot itself looks correct on both themes.
- **Remaining pulse skeletons.** Some secondary screens (Admin pages, Badges, Leaderboard, Progress widgets, the group-creation flow) still use `animate-pulse`. They remain functional and are disabled by the global reduced-motion rule, but are not yet migrated to the shimmer.
- **Marketing site.** The site's hero mascot (raster plus framer-motion) is unchanged.
- **Mascot name.** The public name is undecided (owner's call).

## 9. Manual Android testing checklist

Test on a low-end Android device (2–3 GB RAM) in both the light and dark themes, then again with **Settings → Accessibility → Remove animations** turned on.

**Onboarding and auth**
- [ ] Sign up: the success overlay shows the celebrating mascot and check badge, and dismisses on its own.
- [ ] Verify email: success shows the celebrating mascot; an expired or invalid link shows encourage or oops; the status badge is readable.
- [ ] First Home after onboarding: the intro shows the waving mascot and Home appears afterwards with no stall.

**Celebrations**
- [ ] On a fresh sign-in, nothing celebrates at first (silent baseline).
- [ ] Earn XP (create a post, +25): the "+25 XP" chip appears above the bottom nav and does not block taps.
- [ ] Liking (+2) shows no chip.
- [ ] Reach a new level (use a test account near a threshold): the level card appears once; Continue dismisses it; See progress opens Progress; it does not reappear after app restart or in a second tab.
- [ ] Reach a 3-day streak: the streak card appears once.
- [ ] Airplane mode, then reconnect: no false celebration; a real level-up that completed server-side celebrates once after reconnecting.
- [ ] Unlock a badge: the toast shows the mascot and gold burst below the status bar (safe area).

**Micro-interactions**
- [ ] Like on the feed and the post page: pop, burst and light vibration; unlike has no burst; a failed like rolls back.
- [ ] Save a post through the sheet: the bookmark pops after saving; opening a feed with already-saved posts pops nothing.
- [ ] Marketplace heart: pops on save only.
- [ ] Follow: the label pops after "..." becomes Following; a failure shows the error with no pop.
- [ ] Join a public community: the check icon pops with a green burst after joining.
- [ ] Chat: send a message (the bubble rises once, not twice when confirmed); receive a message (it rises); opening a chat or scrolling history animates nothing.
- [ ] Story reaction: the floating emoji plus a light vibration.
- [ ] Notifications: rows stagger in quickly (under 0.2 s) with no visible delay to read.

**Loading, empty and error states**
- [ ] The shimmer is smooth with no layout jump when content replaces it (notifications, search, comments, story tray, post image, communities, Marketplace, Radar).
- [ ] Empty states show the mascot with the correct mood: inbox, notifications, comments, followers, search, Saved library, Marketplace saved, Radar.
- [ ] Error states (go offline, then open Radar, Notifications, Saved and Marketplace) show the oops mascot and a working Try again.

**Accessibility and performance**
- [ ] With "Remove animations" on: no motion anywhere (the mascot is static, no shimmer movement, no confetti or burst, no vibration); all text and buttons are still present.
- [ ] TalkBack: celebrations are announced politely; the mascot is not announced; error states are announced.
- [ ] Scroll a long feed while likes and pops fire: no dropped frames or jank; memory is stable after 5 minutes (no growing listeners).
- [ ] Rotate and resize (tablet): celebration cards stay centred within 360 px; no horizontal scroll.

### Device verification status (Galaxy A15 SM-A156E, Android 17, 2026-11-27)

These checks were automated over ADB and WebView DevTools against the local emulators; details are in `docs/ANDROID_DEVICE_TEST_REPORT.md`.

**Verified on the device**
- Silent baseline on a fresh sign-in.
- The XP chip, level card, 7-day streak card (queued after the level card) and the "7-Day Streak" badge toast with the mascot all render. They come from server data within about 3 s of the triggering action.
- No repeat after an app restart or an account switch.
- Celebrations clear the Create button (after the fix).
- Like pop with a 6-particle burst; Marketplace save pop; follow pop only after the write succeeds; join pop.
- A chat message rises exactly once (none on open, none on server confirmation); incoming messages rise.
- Notifications stagger.
- Branded empty states for Radar, the inbox and notifications.
- Dark theme (in-app setting).
- Reduced motion, emulated in the WebView: the level card appears with no confetti and no drop-in.
- Back button, warm resume and the deferred celebration on full-screen routes.

**Still manual**
- How the haptics feel (vibration can't be observed by automation).
- TalkBack announcements.
- Android's own "Remove animations" setting (it was emulated, not toggled, so as not to change your phone's settings).
- Five minutes of feed scrolling for jank and memory.
- Tablet and rotation.
- On-device signup, verify-email and onboarding-intro screens. These need fresh accounts or email links; they're covered by unit tests only.
- The "See progress" button. Its navigation is unit-tested; on the device the Progress page itself showed the correct level and streak.
