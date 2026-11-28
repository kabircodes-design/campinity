# Android Navigation Compatibility — Report

Date: 2026-11-28 · Branch: `feature/premium-website` (from `beba4fd`) · Device: Samsung Galaxy A15 (`SM-A156E`), Android 17, WebView 157

## Verdict: **PASS**

Both navigation modes were physically tested on the Galaxy A15, before and after the fixes:
- gesture navigation with the handle (the phone's own setting);
- three-button navigation (you switched the setting and switched it back).

**Problems found and fixed:**
- bottom sheets and confirm dialogs whose controls sat on the gesture handle or under the Back/Home/Recents keys;
- Android Back discarding unsaved Edit Profile changes without asking.

After the fixes, every check passes in both modes. Limits are listed in §10.

## 1. Existing Android navigation architecture

**Activity:** `MainActivity` extends Capacitor's `BridgeActivity`.
- `launchMode="singleTask"`.
- `configChanges` includes `navigation`, `screenSize`, `uiMode` and the keyboard, so switching the navigation mode or opening the keyboard never recreates the Activity or reloads the WebView.
- Targets SDK 36 (min 24).

**Edge-to-edge** comes from Capacitor 8's built-in **SystemBars** plugin (default `insetsHandling: css`):
- The WebView is drawn under the status bar and the navigation bar.
- With a current WebView and `viewport-fit=cover` (in `index.html`), the real insets reach CSS `env(safe-area-inset-*)`.
- Capacitor also injects `--safe-area-inset-*` variables for older WebViews.
- While the keyboard is open, Capacitor pads the window by the keyboard height, so the page resizes above it. The bottom inset then reads 0, because the keyboard covers the bar.

**Insets in CSS** (`src/theme/theme-tokens.css`):
- `--app-safe-top` / `--app-safe-bottom` = `max(env(...), var(--safe-area-inset-...))`. They read 0 on web and desktop.
- The body is padded by the top inset, with a theme-coloured strip behind the status bar.
- The bottom nav adds `--app-safe-bottom` to its own padding.

**Measured on the A15:**

| Mode | Viewport | Top inset | Bottom inset |
|---|---|---|---|
| Gesture (with handle) | 384 × 832 CSS px (whole screen) | 29 px | **15 px** |
| Three-button | 384 × 832 CSS px | 29 px | **48 px** |

**Back handling:**
- `src/navigation/useAndroidBackButton.js` is a single Capacitor `backButton` listener.
- An open sheet, dialog or viewer closes first, through the back stack in `overlayBackStack.js` (`useBackToClose`).
- Otherwise Back goes to the previous in-app screen, or the logical parent route.
- At a root screen, Back calls `minimizeApp()`, which moves the app to the background instead of closing it.
- Android dismisses the keyboard itself before the app sees Back.

**Other gestures:** the in-app horizontal tab swipe (`useTabSwipe`) uses plain touch events and sets no gesture-exclusion areas. In gesture mode the system's edge-Back takes the touch first and the app receives a cancel, which the hook handles.

**Deep links:** the manifest has no deep-link intent filter, only the launcher entry. Notification taps open the app through the incoming-call notification handler (`onNewIntent`).

## 2. Gesture navigation results (physical, Galaxy A15)

Real injected system gestures:
- edge swipe from the left and right → Back;
- swipe up from the bottom edge → Home;
- swipe up and hold → Recents.

**Before the fixes (installed build `beba4fd`):** all 12 system-navigation checks passed.

| Check | Result |
|---|---|
| Back (left-edge swipe) on a nested screen (Communities → Robotics) | PASS → back to Communities |
| Back (right-edge swipe) on a nested screen | PASS |
| Home (swipe up) | PASS — Campinity goes to the background |
| Reopen after Home | PASS — same screen, still signed in, page **not reloaded** |
| Recents (swipe up and hold) | PASS — app switcher opens |
| Back from Recents | PASS — same screen, still signed in, not reloaded |
| Back with the Share sheet open | PASS — closes only the sheet |
| Keyboard | PASS — page resizes (viewport 832 → 474 px); Back closes the keyboard and stays on Create post |
| Photo picker (real tap on "Add a photo") | PASS — the Android photo picker opens; Back returns to Create post, not reloaded |
| Back on Home (a root screen) | PASS — app minimised; reopening is still signed in |

**Layout audit:** every main screen's bottom-pinned controls stay at least 19 px from the bottom, against the 15 px inset. **Two failures, even in gesture mode:**
- Share sheet "Send": 12 px from the bottom;
- Save sheet "New Collection": 8 px from the bottom.

Both sat on the gesture handle.

**After the fixes (rebuilt APK, phone switched back to gestures):**

| Check | Result |
|---|---|
| Share "Send" | 27 px from the bottom ✅ (was 12; the inset is 15) |
| Save "New Collection" | 23 px ✅ (was 8) |
| Logout confirm | 19 px ✅ |
| Report | 35 px ✅ |
| Photo editor | 19 px ✅ |
| All 13 main screens | ✅ — pinned controls and the scrolled-to-end check |
| All 12 system-navigation checks | ✅ |
| Edit Profile: Back with unsaved edits | asks "Discard your changes?" ✅ |
| Edit Profile: Back again | keeps the edits ✅ |
| Cold start and splash | `/home` in 1.25 s ✅ |
| Login / Sign up | 17 / 17 ✅ |
| Cropper | ✅ |

**Seen while switching back — unplanned, but it confirms the earlier connectivity fix:**
- Wireless ADB reconnected around the settings change, and that dropped the `adb reverse` port mappings to the local emulators. The phone, still online, could no longer reach the backend.
- The app showed **"Campinity is temporarily unavailable"**, not "check your internet".
- After I restored the mappings, it recovered on its own in about 3 s.
- The first gesture re-run was discarded because of this.

**Test-harness notes:**
- In gesture mode, Recents needs a quick swipe up and then a hold. A pause at the start counts as a long-press on the handle, which opens Google Circle to Search; one run hit that.
- Recents results count only when the foreground activity is `quickstep.RecentsActivity`.

## 3. Three-button navigation results (physical, Galaxy A15)

You switched the phone to three-button mode in Samsung Settings; I did not change any system setting. The real nav-bar buttons were located from the system UI (Recents x≈237, Home x≈539, Back x≈842, y≈2272 px) and tapped.

**Before the fixes (`beba4fd` build):**
- All 12 system-navigation checks passed: the same scenarios as §2, using the Back, Home and Recents **buttons**.
- **Layout failures, all confirmed by screenshot:**
  - Share sheet **Send**: 12 px from the bottom, so about 36 px of the button sat under the Recents/Home/Back keys;
  - Save sheet **New Collection**: 8 px from the bottom;
  - **logout confirm** "Cancel" and "Log out": 44–45 px from the bottom, so 3–4 px under the 48 px bar.
- **Every main screen passed:** Home, Communities, Marketplace, Messages, Profile, Settings, Create post, Edit profile, Chat, Group info, Community, Product and Notifications.
  - Their pinned controls stay at least 52 px from the bottom.
  - Scrolled to the end, their content still clears the (taller) bottom nav. The tightest is Settings, with 26 px to spare.
- **Back on Edit Profile with unsaved edits** left the screen at once and **silently dropped the edits**. The on-screen back arrow asks "Discard your changes?"; Android Back skipped that prompt.

**After the fixes (rebuilt APK):**

| Check | Result |
|---|---|
| Share "Send" | 60 px from the bottom ✅ (was 12) |
| Save "New Collection" | 56 px ✅ (was 8) |
| Logout confirm | 52 px ✅ (was 44) |
| Report sheet (newly measured) | 68 px ✅ |
| Photo editor | 52 px ✅ |
| All 13 main screens | ✅ |
| All 12 system-navigation checks | ✅ |
| Edit Profile: Back with unsaved edits | asks "Discard your changes?" ✅ |
| Edit Profile: Back again | closes only the prompt; the edits are kept ✅ |
| Cold start and splash | `/home` in 1.35 s ✅ |
| Login / Sign up | 17 / 17 ✅ — mobile layout, password toggle, keyboard and submit, online-but-unavailable vs offline copy, one request for a triple tap, sign-up → email verification |
| Fixed-frame photo cropper | ✅ |

## 4. Physical device testing evidence

**Device scripts** (session scratchpad; not committed):
- `t50-nav-audit.mjs` — layout audit: bottom-pinned controls vs the live inset, plus a scrolled-to-end check;
- `t51-system-nav.mjs` — system Back/Home/Recents, sheets, keyboard, picker, resume;
- `t52-editprofile-back.mjs` — Back on Edit Profile with unsaved edits;
- plus the earlier `t33` (splash), `t39` (cropper) and `t41` (auth).

**Results** are written as JSON per run in `scratchpad/device/`:
- `t50-gesture-before`, `t50-threebutton-before`, `t50-threebutton-after`, `t50-gesture-after`;
- the matching `t51-*` files.

**Screenshots** are real `screencap` captures, including the system bar. Examples:
- `t50-threebutton-before-share-sheet.png` — the Recents/Home/Back keys drawn over "Send";
- `t50-threebutton-after-share-sheet.png` — "Send" clear above the bar.

**State checks:**
- `navigation_mode` was read before every run (2 = gesture, 0 = three-button).
- The foreground app was read from `dumpsys activity` after each system action.
- A marker variable in the page proved that the WebView was **not** reloaded across Home, Recents and the picker.

**Safety:**
- **Recents:** the test never taps cards in the app switcher; it leaves with system Back. One of the cards was the phone's own Wireless debugging Settings page.
- **Data:** no system setting was changed by me, and no app was uninstalled or cleared.
- **Admin app:** not reinstalled (last updated 2026-11-27 23:10, unchanged).

## 5. Issues found and fixes

| # | Issue (verified on the device) | Fix |
|---|---|---|
| 1 | Bottom sheets ended flush with the screen bottom, ignoring the inset. "Send" (Share) and "New Collection" (Save) sat on the gesture handle and under the three-button keys | Each sheet adds the live inset: `pb-[var(--app-safe-bottom)]`, or `calc(inset + its own padding)` |
| 2 | Floating confirm dialogs (logout, discard changes) were placed 24 px above the bottom edge, inside the 48 px bar | `pb-[calc(var(--app-safe-bottom)+1.5rem)] sm:pb-0` |
| 3 | Android Back on Edit Profile dropped unsaved edits without asking | `useBackToClose` while the form has unsaved changes → shows "Discard your changes?"; while the prompt is open → Back closes only the prompt |

**Same construction, fixed by the same rule.** These components were built exactly like the failing ones; the fix is preventive, and where they could be opened on the device they were measured after the fix:
- Report, chat media, notice board, Radar profile, badge/points/streak/achievement details, community-cover and profile-photo editors, the Campinity avatar picker;
- the Admin community and moderation dialogs;
- toasts at `bottom-6` / `bottom-20`;
- the mini call bar (`bottom-24`), which would overlap the taller bottom nav in three-button mode;
- the ads campaign sticky footer.

**Desktop and web are unchanged:**
- `--app-safe-bottom` is 0 there, and every changed class keeps its `sm:`/`lg:` desktop value.
- I checked in headless Chrome against the production build at 1280 and 390 px: every new class computes to exactly the old value (e.g. 20 px for `p-5`, 32 px for `pb-8`, 24 px for `bottom-6`, 80 px for `bottom-20`).
- Reduced-motion handling is untouched.

**Not changed:**
- no Android config, theme or manifest change;
- no new dependency;
- no auth or Firebase change;
- no navigation-structure change.

## 6. Keyboard, safe area and system bars

- **Keyboard:** opening it shrinks the visual viewport (832 → 474 px) and the focused field stays visible. Capacitor zeroes the bottom inset while the keyboard covers the bar. Back closes the keyboard first and keeps the screen. Login/Sign up submit with the keyboard open works (§3).
- **Status bar:** the content starts below it (29 px), with an opaque theme strip behind it. Its icon colours follow the theme (SystemBars `DEFAULT` style).
- **Navigation bar:**
  - gesture mode — the handle floats over the app (transparent);
  - three-button mode — Android 15+'s contrast scrim draws behind the keys;
  - in both modes, bottom-anchored UI now sits above the bar, while sheet backgrounds extend behind it.
- **Swipes:** the in-app tab swipe never fought the system edge-Back in gesture mode; both edges triggered system Back.

## 7. Regression tests and builds

| Suite / build | Result |
|---|---|
| Unit / UI (vitest, 47 files) | **675 / 675 passed** (+34 new in `tests/android-navigation.test.jsx`) |
| Navigation suites alone (`android-navigation`, `back-navigation`, `navigation`) | 127 / 127 |
| Web production build | OK |
| Admin production build | OK |
| Main Android debug (emulator config) | OK — installed |
| Admin Android debug (production config) | OK — **not installed** |
| Generated CSS | All 8 new safe-area utilities present in the production CSS |

**Not re-run:** Firestore rules, Functions and Storage tests. No rules, Functions or Storage code changed (last run: 714/714 and 33/33).

## 8. APK build and install

| APK | Package | Installed |
|---|---|---|
| `scratchpad\apks\campinity-main-emu-debug-20261128-1502.apk` (emulator config) | `com.campinity.app` | **Yes, in place** (`adb install -r`). `firstInstallTime` 2026-10-23 unchanged, so data was kept |
| `scratchpad\apks\campinity-admin-prod-debug-20261128-1512.apk` (production config) | `com.campinity.admin.debug` | **No** (instruction: no production-config install). Enrollment and session untouched |

Scratchpad: `C:\Users\Admin\AppData\Local\Temp\claude\3602a5bfe2966716\d9197d72-2178-4bdb-9e08-0773f6325fb2\scratchpad\`.

The installed main app is an emulator build: it needs the local emulators and the ADB reverse mappings.

## 9. Commit and push

**Remote:** `origin` → `https://github.com/kabircodes-design/campinity.git`
**Branch:** `feature/premium-website`
- normal fast-forward pushes on top of `beba4fd`;
- no force push, no history rewritten;
- nothing pushed to `main`, nothing merged.

| Commit | Contents |
|---|---|
| `89da5bd` | fix(android): clear the system navigation bar in both nav modes; Back keeps unsaved edits (29 source files + `tests/android-navigation.test.jsx`) |
| *(next commit)* | docs: this report |

**Push check:** after pushing, `git ls-remote origin feature/premium-website` must equal local `HEAD`. The final hash is reported with the push.

**Staged:** only the 29 changed source files, the new test and this report. No `.env`, credentials, signing keys, APKs, logs or test scripts were committed.

## 10. Remaining limitations

- **Deep links:** none exist (no intent filter), so there was nothing to test.
- **Notification-tap navigation:** a real push tap can't be produced with the emulator backend, because FCM isn't emulated. The incoming-call path (`onNewIntent`) is unchanged.
- **Points and Streak dialogs:** not opened on the device. The test account has no progress data, so the progress card doesn't render. They use the identical fixed pattern and are covered by the source test.
- **Camera:** not opened, to avoid taking photos on a personal phone. The Android **photo picker** was opened and returned from in both modes.
- **Landscape and split-screen:** not tested.
- **Other devices and One UI versions:** only this device was tested.
- **No change to production, Firebase or the Play Store**, as instructed.
