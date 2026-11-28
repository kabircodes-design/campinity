# Android Device Test Report — Campinity (Phases 1, 3, 3.5, 4A, 4B)

**Date:** 2026-11-27.
**Worktree:** `campinity-ui-restore`, branch `feature/premium-website`, HEAD `db5b1b1`, plus the uncommitted Phase 4A/4B work. That work is preserved: nothing was reset, stashed, staged or committed.
**Scope:** debug APKs only. No release signing, no Play bundle, no deployment and no production data access.

---

## 1. Device

| | |
|---|---|
| Model | Samsung Galaxy A15, **SM-A156E** (`a15x`) |
| Android | **17** (SDK 37), build `CP2A.260605.016.A156EDXUAFZJC` |
| Screen | 1080 × 2340, 450 dpi; the WebView viewport is 384 × 832 CSS px |
| WebView | Chrome 157.0.8103.50 |
| Storage | 105 GB `/data`, 23 GB free |
| Battery | 7 % and not charging at the start. It was later charged by the owner (30 → 95 %) and unplugged again mid-session. |

## 2. ADB connection

- **Wireless debugging (TLS)** (device serial omitted), from the Android SDK `platform-tools` on the PC.
- **Backend reachability:** `adb reverse` tunnels for 9199 (Auth), 8189 (Firestore), 9299 (Storage) and 5101 (Functions). The phone's `127.0.0.1` maps to the PC's emulators.
  - No LAN exposure: the emulators bind to `127.0.0.1` only.
  - No firewall changes.
  - No device settings were changed.
- **The tunnels dropped once mid-session**, most likely a wireless-debugging reconnect; someone had Android Settings open on the phone at the time. This caused misleading failures until diagnosed (§6, finding 5). Re-establishing the tunnels fixed it.
- **App instrumentation:** the main app's debug WebView was driven through Chrome DevTools (`webview_devtools_remote_<pid>`). The Admin app has WebView debugging disabled by design, so it was not driven.

## 3. APKs

All are debug builds signed with the PC's debug key, SHA-256 `cf13c2d0…b781ec`. That matches the signature of the apps already installed on the phone. APK paths are under `C:\Users\Admin\AppData\Local\Temp\claude\3602a5bfe2966716\d9197d72-2178-4bdb-9e08-0773f6325fb2\scratchpad\apks\`.

| APK | Package / version | Backend | Built | SHA-256 (prefix) | On phone? |
|---|---|---|---|---|---|
| `campinity-main-emu-debug-20261127-2253.apk` | `com.campinity.app` 1.0.0 (1) | Local emulators (`demo-campinity-e2e`) | 22:53 | `e1bd53a3…` | **Installed.** Same backend type as the build it replaced. |
| `campinity-admin-prod-debug-20261127-2308.apk` | `com.campinity.admin.debug` 1.0-debug (1) | Production web config | 23:08 | `b41f2fdc…` | **Installed.** The existing Admin enrollment data was preserved. |
| `campinity-main-prod-debug-20261127-2308.apk` | `com.campinity.app` 1.0.0 (1) | Production web config | 23:08 | `d1f1230b…` | Not installed (see note) |
| `campinity-admin-emu-debug-20261127-2228.apk` | `com.campinity.admin.debug` | Emulators | 22:28 | — | Not installed (see §4) |

**Build process:**
1. Web build (`vite build`; emulator builds use `NODE_ENV=development vite build --mode e2e`, because the emulator hook only activates in a dev build).
2. `npx cap copy android` (assets only, no plugin sync).
3. `./gradlew assembleDebug`.

The repo's Android projects were left holding the **production-config** assets (the last build), and the same APKs are at `android/app/build/outputs/apk/debug/app-debug.apk` and `admin-app/android/app/build/outputs/apk/debug/app-debug.apk`.

**Verified in every APK:**
- correct application ID;
- `application-debuggable`;
- debug certificate;
- the expected Firebase project only (production APKs: only `campinity-app`; emulator APKs: `demo-campinity-e2e`, port 8189);
- no private keys, service-account JSON, Resend or OpenAI-style keys;
- no sourcemaps;
- the Phase 4B and device-test fixes present (`cm-buddy`, `profile-unavailable`, the `radarVisible` mapping).

The only `campinity-app` strings in the emulator APK are help text ("It comes from noreply@campinity-app.firebaseapp.com").

**Note on the production-config main APK:** it is not installed. Installing it would point the phone's app at production, where the Phase 1–4A backend isn't deployed yet (§11), and using it would risk production writes.

## 4. Installation

- Every install was `adb install -r`, an in-place update.
  - Each was checked beforehand by comparing the installed APK's certificate with the new one.
  - Each was checked afterwards: `firstInstallTime` was unchanged (`com.campinity.app`: 2026-10-23; `com.campinity.admin.debug`: 2026-11-17).
  - No uninstall, no data clearing and no signature conflicts.
- **The main app** was updated five times as fixes landed (19:19, 22:34, 22:45, 22:48, 22:53). The app it replaced was already an emulator test build from earlier testing.
- **The Admin app is protected by a stop condition.**
  - The installed Admin app holds a device enrollment record (`campinity-admin:device`) and a session, checked by key name only, with no values read.
  - Its Android Keystore key is shared by every build with this package name. Installing an emulator Admin build and enrolling it would have overwritten that record, which could destroy a production Admin enrollment.
  - So **only the production-config Admin build was installed** (data preserved, verified after the install), and the Admin flows were tested in desktop Chrome against the emulators (§5 I).
  - The Admin app was **not launched**: it would resume its stored session against production.

## 5. Test matrix

**Legend:**
- **PASS** = verified on the phone, or for Admin in desktop Chrome, against the emulators.
- **BLOCKED** = not possible safely or in this environment.
- **NOT TESTED** = not exercised on the device this session. The relevant automated coverage is noted.
- "(fixed)" = a bug was found, fixed, rebuilt, reinstalled and retested on the device.

### A. Authentication and account switching (Phases 3 / 3.5)

| Check | Result | Notes |
|---|---|---|
| Email login | PASS | About 6 s on a warm emulator; 23 s right after an emulator restart |
| Logout | PASS | Reloads the page. Only the device-level keys (`deviceId`, `appearanceMode`) survive. |
| Account A → sign out → account B | PASS | B's greeting, no A identity, and the celebration baseline is B's only |
| No local data carried between accounts | PASS | `campinity:celebrated:alice` was removed on sign-out |
| Session restore after app restart or process kill | PASS | Force-stop, relaunch, back to `/home` as the same account |
| Stale profile prevention | PASS (fixed) | An unreachable backend on cold start sent an onboarded student to Campus Verification (§6, finding 5) |
| Signup UI, verification screens and email-verification states | NOT TESTED on device | They need fresh accounts and email links. Covered by `email-verification-ui` and `auth-redesign` unit tests and the email-verification emulator tests. |
| Google sign-in confirmation, and cancelling a Google switch | BLOCKED | Native Google sign-in needs a real Google account and production OAuth. Covered by `phase3_5-google-switch` (unit). |
| Device ownership (push tokens) | BLOCKED | FCM isn't available on the emulators. Covered by the `phase3-device-ownership` and `phase3_5-device-ownership-races` emulator tests (pass). |

### B. Profile and photo moderation (Phase 4A)

| Check | Result | Notes |
|---|---|---|
| Photo selection, crop and upload | PASS | Used a synthetic image injected into the upload input, so the phone's gallery and personal photos were never touched |
| Pending review status | PASS | "Your new photo is waiting for review… after an Admin approves it" |
| Cancel a submission | PASS | Server status becomes `cancelled` |
| Rejected with a reason | PASS | The reason ("Please use a clear photo of your face.") shows live on the phone |
| Approved photo is displayed | PASS | It appeared on the profile live, with no reload |
| No unreviewed photo becomes public | PASS | The profile `avatar` field was unchanged while pending or rejected |
| Native picker / camera / selfie avatar / onboarding photo | NOT TESTED | The native picker would show personal photos, and the camera needs a person in front of it. The flows behind them are the same as above. |

### C. Radar

| Check | Result | Notes |
|---|---|---|
| Off by default | PASS | |
| Explicit consent ("Turn on Radar?" → Not now / Turn on) | PASS | Nothing is written until confirmed |
| Unverified / restricted / suspended users | PASS | The switch is disabled, off and explained, for carol, dave and erin |
| Turning it off is immediate | PASS | |
| Re-opening Radar shows the true state | PASS (fixed) | It showed "Off" while the server had the user visible (§6, finding 3) |
| Real GPS | PASS | Location permission had been granted earlier; ±34–78 m accuracy notice |
| Same-campus visibility between two users | BLOCKED | Only one phone. Covered by the `phase4a-radar` and `radar-nearby` emulator tests (pass). |

### D. Feed, posts and stories

| Check | Result | Notes |
|---|---|---|
| Feed loads | PASS | Includes "Student" for a deleted author |
| Like (optimistic), awarded on the server | PASS | `like_given` +2 XP, `source: server` |
| Story upload | PASS | Synthetic image; it's on the server |
| Story media for a viewer (private media URL) | PASS | |
| Story reaction | PASS | Floating emoji and "You reacted ❤️"; the owner got a `story_reaction` notification (delayed by the emulator's cold start) |
| Create, edit or delete a post; comments | NOT TESTED on device | Covered by the composer, story-interactions and rules tests |
| Story expiry, viewer list, blocked-user restrictions | NOT TESTED on device | Covered by the `story-*`, `retention-cleanup` and `phase1-security` emulator tests |

### E. Chat

| Check | Result | Notes |
|---|---|---|
| Direct chat send | PASS | Optimistic in 572 ms; persisted on the server |
| No duplicate message or animation | PASS | The outgoing bubble rises exactly once; none on open; shown once after confirmation |
| Live incoming message | PASS | It rises once |
| Message received while the app was backgrounded | PASS | |
| Message requests, follow-only, blocked users, groups, attachments, invalid attachment URLs | NOT TESTED on device | Covered by the `phase4a-message-requests`, `chat-integrity`, `group-calls` and `phase4a-attachments` emulator tests and the `phase4a-attachment-render` unit tests (all pass) |

### F. Communities (Phase 4A D3)

| Check | Result | Notes |
|---|---|---|
| Join a public community | PASS | Pop and green burst after the write succeeds |
| A member sees members-only posts | PASS | |
| A pending requester can't see members-only content | PASS | |
| Pending request state survives reopening the page | PASS (fixed) | It showed "Request to Join" again; tapping it showed raw `PERMISSION_DENIED` text (§6, finding 2) |
| Community feed loads | PASS | |
| Private polls, images, attachments and mentions; rejected / non-member variants | NOT TESTED on device | Covered by the `phase4a-private-communities` and `phase4a-communities` emulator tests (pass) |

### G. Marketplace

| Check | Result | Notes |
|---|---|---|
| Browse | PASS | Seeded campus listings |
| Product detail with seller and "Message Seller" | PASS | Payment-safety notice shown; no checkout or pay UI |
| Save | PASS | Heart pop and burst; persisted |
| Saved listing appears in the Saved library | PASS (fixed) | It showed "Unsupported item" (§6, finding 4) |
| Admin Marketplace page loads | PASS | Desktop Admin |
| Search, filters, unsave, student listing flow, brand flow | NOT TESTED on device | Covered by the `marketplace-ui` and `marketplace-policy` unit tests and the marketplace emulator tests |

### H. Gamification (Phase 4A server side, Phase 4B UI)

| Check | Result | Notes |
|---|---|---|
| XP / level / streak display | PASS | Progress page: "Level 7 · Explorer · 1/200 XP · streak 7" |
| Level-up and streak milestone | PASS | Level 7 card plus a 7-day streak card, queued in order, about 3 s after a server-awarded like |
| Badge unlock | PASS | "Verified Campus" and "7-Day Streak" toasts with the mascot |
| Duplicate handling | PASS | No repeat after restart, remount or account switch |
| Offline / cached snapshots | PASS | No false celebrations; a level-up during a full-screen route plays once on return |
| The client cannot award | PASS | Every `xpLog` entry has `source: server`, and the server rejects client writes (`phase4a-gamification` emulator tests). The XP chip only follows server changes. |
| Daily cap | NOT TESTED on device | Covered by the `phase4a-gamification` emulator tests |

### I. Admin

The Admin flows ran in desktop Chrome (headless, throwaway profile) against the emulators. The phone's Admin app was installed only, not run (§4).

| Check | Result | Notes |
|---|---|---|
| Admin login and device-bound session | PASS | Emulator-only test password plus a one-time enrollment code from `admin-device-owner.cjs --project=demo-campinity-e2e` |
| Photo review queue | PASS | Bob's phone submission appeared |
| Secure preview | PASS | An inline `data:` image, not a public storage URL |
| Approve | PASS | |
| Reject needs a reason | PASS | Rejecting without one does nothing |
| Audit history | PASS | `profile_photo_approved` and related entries |
| Users / Reports / Marketplace / Communities / Devices sections | PASS | Pages load (read-only tour) |
| Lock / sign-out | PASS | "Lock panel" requires the password again |
| Admin app on the phone | BLOCKED | Protecting the existing (likely production) enrollment |
| Session expiry; non-admin denied | NOT TESTED | Covered by the `admin-device-auth`, `admin-password-rotation` and `admin-control` emulator tests (pass) |

### J. Phase 4B visuals and interactions

| Check | Result | Notes |
|---|---|---|
| Mascot on device | PASS | Celebrate (level card, badge toast), encourage (streak), curious (Radar empty) rendered crisply. All 8 moods are unit-tested. |
| XP chip / level card / streak card | PASS (fixed) | They covered the "Create post" button (§6, finding 1). Now chip bottom 650 vs button top 693; card 665 vs 693. |
| Like / save / follow / join / story-reaction feedback | PASS | |
| Chat rise; notification stagger | PASS | |
| Branded empty and error states | PASS | Radar empty; offline "Can't reach Campinity" |
| Dark theme (in-app setting) | PASS | XP chip in dark colours; messages and notifications screenshots |
| Reduced motion | PASS (emulated in the WebView) | The mascot body has no animation; the level card shows with no confetti and no drop-in |
| Haptics | NOT TESTED | Vibration can't be observed by automation |
| Frame drops | NOT TESTED | Not measured |

### K. Android platform behaviour

| Check | Result | Notes |
|---|---|---|
| Cold launch | PASS | 4.0 s to the login screen (an emulator debug build with development React) |
| Warm resume | PASS | Same screen, live data |
| Background / resume | PASS | |
| Back button | PASS | Returns to the previous screen |
| Process kill / recreation | PASS | Session restored |
| Network loss and recovery | PASS (fixed) | Offline cold start now shows "Can't reach Campinity" and recovers by itself about 6 s after reconnecting. Offline Radar refresh shows "No one to discover yet" (§9). |
| Status / navigation bar | PASS | Visual: content clears the status bar and gesture bar |
| Location permission | PASS | Used by Radar |
| Keyboard behaviour | NOT TESTED | Text was entered programmatically |
| Camera, deep links, Firebase action links | NOT TESTED | Need a camera subject or email links |
| Other screen sizes | NOT TESTED | One device only |
| Battery measurement | NOT TESTED | Not measured |

## 6. Bugs found and fixed

All fixes are uncommitted and have regression tests. Each was rebuilt, reinstalled in place and retested on the phone.

| # | Bug (origin) | Root cause | Fix | Tests |
|---|---|---|---|---|
| 1 | **The XP chip and celebration cards covered the "Create post" button** (Phase 4B) | Placed at `env(safe-area-inset-bottom) + 88 px`, but the button reaches about 139 px | `CELEBRATION_BOTTOM` = `var(--app-safe-bottom…) + 152 px`; the badge toast uses `--app-safe-top` (`src/motion/CelebrationCenter.jsx`, `src/components/BadgeUnlockToast.jsx`) | `phase4b-motion` (+1) |
| 2 | **A private-community requester saw "Request to Join" again after reopening the page; tapping it showed raw "PERMISSION_DENIED: evaluation error at L1404…"** (pre-existing) | The page never loaded the user's own request; requests are create-only in the rules; raw Firebase `message` shown to the user | `getMyJoinRequest()`; idempotent `requestToJoin()`; the page restores "Cancel Request"; `friendlyError()` across the page's 8 error paths (`src/firebase/communityService.js`, `src/pages/CommunityDetailPage.jsx`) | `android-device-fixes` |
| 3 | **Radar re-opened as "Off. You're not shared…" for a user the server had visible** (Phase 4A; privacy-relevant: the user believes they're hidden) | `mapProfileDoc()` dropped `radarVisible`; the unit test mocked the profile, so it missed this | Map `radarVisible: data.radarVisible === true` (`src/firebase/profileService.js`) | `android-device-fixes` |
| 4 | **A saved Marketplace listing showed "Unsupported item" in the Saved library** (pre-existing) | Marketplace saves use `entityType: 'product'`, which the library registry lacked | A `product` entry rendering from the saved preview, linking to the listing (`src/saved/SavedItemCard.jsx`) | `android-device-fixes` |
| 5 | **An onboarded student was sent to "Verify you're a real student" when the backend was unreachable at cold start** (pre-existing Phase 3 safety net). **Also: a presence heartbeat could be queued before the "Show activity status" preference was known** (privacy). | The 4 s safety net settled with no profile. The heartbeat then wrote `users/{uid}` offline, so a partial cached document (`{lastActiveAt}`) was taken as an "incomplete profile" and routed into onboarding. | A `profileUnavailable` state (unreachable ≠ missing). Presence waits for the real profile. Guards show a branded "Can't reach Campinity" screen that retries on `online` and on a 15/30/60 s backoff. (`src/auth/hooks/useAuthUser.js`, `src/auth/components/ProtectedRoute.jsx`) | `android-device-auth-offline` (12) |

While retesting fix 5, the device also caught a bug **in the fix itself**: the backoff timer restarted on every re-render, so it never fired. It was fixed with a stable ref and has its own regression test.

**False alarms resolved during testing** (not app bugs):
- the `adb reverse` tunnels dropping;
- the Storage emulator's temp blob folder being deleted by the parallel Storage rules run (uploads returned 500; the app's retries recovered once it was restored);
- about 40 s cold starts of each Functions emulator worker;
- my own test-harness selectors.

## 7. Screenshots and logs

All files are under `…\scratchpad\device\`, 70+ PNGs, with fictional emulator data only. The status bar shows app icons but no message content.

| Topic | Files |
|---|---|
| Launch and login | `t01-first-screen-device.png` |
| Celebrations | `t02-after-login.png` (badge toast, and the XP chip over the button: bug 1); `t04-level-and-badge.png`, `t04-streak-card.png`; `t18-level-card.png`, `t20-xp-chip.png` (fixed) |
| Communities | `t18-community-pending.png` (fixed) |
| Radar | `t07-radar-after-consent.png`, `t18-radar-reopened.png` (fixed), `t17-radar-*.png` (eligibility) |
| Saved library | `t18-saved-library.png` (fixed) |
| Offline | `t15-after-reload.png` (bug 5: Campus Verification), `t21-offline-coldstart.png` (fixed) |
| Photo review | `t24-rejected.png`, `t27`, `t14d-preview.png` (Admin) |
| Dark theme and reduced motion | `t28-dark-*.png`, `t28-reduced-motion-level.png` |

**Logs** (in the scratchpad): `emulators.log`, `unit-full.log`, `rules.log`, `storage.log`, `build-*.log`. Per-run device results are in `device/t*.json`.

Some Admin screenshots show a one-time enrollment code. It is emulator-only and was consumed immediately.

## 8. Automated tests and builds

| Suite | Result | Compared with the Phase 4B report |
|---|---|---|
| Unit (`tests/`, full) | **41 files, 549 / 549 pass** | Was 528 with 5 load timeouts. +21 tests: device fixes 8, offline 12, Phase 4B regression 1. |
| Firestore rules + Functions (emulator, `run-rules-tests.mjs`, port 8089) | **36 files, 698 / 698 pass** | No failures |
| Storage rules (emulator) | **33 / 33 pass** | Needs `FIREBASE_CLI` pointed at firebase-tools (environment), as the runner documents |
| Web build (`vite build`) | Pass | Only the existing >500 kB chunk warning |
| Admin web build | Pass | Same warning |
| Android debug builds | Pass | Main: 5 emulator builds and 1 production-config build. Admin: 3 emulator builds and 1 production-config build. |
| ESLint | Not runnable | Pre-existing: no `eslint.config.*` for ESLint 10 |

**The earlier timeouts** (`admin-control-ui.test.jsx` ×4, `composer-profile-ui.test.jsx` ×1) are classified as **existing load-related failures**, not new ones.
- In the clean full run the slowest of those tests took 2.7 s and 1.4 s, against a 5 s limit.
- The full run spends about 274 s in jsdom environment setup across 7 workers on 8 cores. The failures happened when the machine was also running builds or emulators.
- No timeouts were raised and no tests were skipped. If this recurs in CI, cap the workers (e.g. `--maxWorkers=4`) rather than raising timeouts.

**Environment-dependent findings:**
- The Functions emulator's first call per function takes about 40 s (workers were pre-warmed).
- The Storage emulator shares a temp folder with the Storage test run.

## 9. Performance and accessibility observations

- **Latency.**
  - Cold launch 4.0 s.
  - Online reload to Home 0.5 s.
  - Optimistic chat send 572 ms.
  - Server award to celebration about 3 s on the emulator.

  The emulator APK uses development React, so production builds will be faster; production latency wasn't measured.
- **Motion and accessibility.** The motion CSS loads on the device, and reduced motion (emulated) disables the mascot and celebration animations and the confetti. Celebrations use `role="status"` and errors use `role="alert"`, both seen in the DOM. TalkBack was not tested.
- **Cost and performance risk (production): `gamifyOnUserWritten` runs on every `users/{uid}` write**, including about one presence heartbeat a minute per active user. Consider an early-exit guard or a narrower trigger before launch.
- **Offline Radar.** It shows "No one to discover yet" rather than an offline message, because Firestore's offline cache returns an empty result instead of an error. Minor, pre-existing.
- **Photo editor during server errors.** With repeated upload errors there's no progress or timeout; the SDK retries for up to about 10 minutes, then recovers.
- **Raw error text elsewhere.** Raw `err.message` text may still surface outside the community page; only that page was hardened. A wider audit is recommended.
- **Celebrations and the badge toast only appear on app-shell screens.** On full-screen routes they're deferred (by design, documented in the Phase 4B report).

## 10. Firebase environment used

- **Backend:** the local Firebase emulators, project **`demo-campinity-e2e`** (a `demo-` project can't reach any real backend).
  - Auth 9199, Firestore 8189, Storage 9299, Functions 5101, all bound to `127.0.0.1`.
  - Config `firebase.e2e.json`; firebase-tools 15.36.0; restarted once (in-memory data, reseeded).
- **Seeds:** `tests/e2e/seed.cjs` and `seed-showcase.cjs`, plus a device-test seed that refuses non-demo projects. It adds unverified, restricted and suspended accounts, a private community with a member and a pending requester, listings, near-threshold progress and an emulator-only `platformAdmins/alice`.
- **Production:**
  - no reads, writes, deploys, migrations, backfills or gamification corrections;
  - no real accounts;
  - no Admin credentials;
  - the phone's production Admin app was not opened.
- **No staging environment** exists or was needed.

## 11. Production deployment blockers

1. **The backend must deploy before (or with) this client.** The Phase 1, 3, 3.5 and 4A changes are undeployed: Firestore and Storage rules, indexes, and the Functions for photo review, server gamification, private communities, Radar and the notification engine. This client depends on them:
   - photo submission calls `submitProfilePhoto`;
   - XP is server-only;
   - community feeds filter on `visibility`;
   - Radar uses `radarNearby`.

   Shipping the client first would break these flows.
2. **Private-community backfill.** `backfill-private-community-posts.cjs` needs a dry run on production and the owner's approval before running.
3. **Gamification recount.** Review the read-only recount output before any correction (needs approval).
4. **CSP** is still report-only; enforcement needs a decision.
5. **Production smoke test.** FCM and push, Google sign-in, App Check, and the production Admin enrollment and session flow are untested on device.
6. **Release build.** Release signing, a `versionCode` bump and a Play bundle are not done (out of scope here).
7. **Commit the fixes in this report** with the Phase 4A/4B work.

## 12. Remaining manual checks

- Haptics feel.
- TalkBack.
- Android's own "Remove animations" setting (it was emulated, not toggled).
- Five minutes of scrolling for jank and memory.
- Tablet and rotation.
- Keyboard behaviour in chat and comments.
- The native photo picker and camera, selfie avatar, and onboarding photo.
- Signup and verify-email via a real email link; Google sign-in and switch confirmation (both need production).
- Message requests, blocking, groups and attachments on the device.
- Same-campus Radar with two phones.
- The production Admin app on the phone (opened by you; it's already updated in place).
- Push notifications in production.

## 13. Verdict

**PASS WITH CONDITIONS** (for the debug build and the release-candidate track).

- **What passed:**
  - every flow exercised on the device passes after fixes;
  - 5 genuine bugs (2 privacy-relevant) were found and fixed, plus a defect in one of the fixes;
  - all automated suites are green (unit 549, rules/Functions 698, Storage 33);
  - no production data was touched.
- **Conditions before a release candidate:**
  - deploy and verify the backend (§11.1–4);
  - a production smoke test on the device (§11.5);
  - the remaining manual checks (§12);
  - commit the reviewed changes.
