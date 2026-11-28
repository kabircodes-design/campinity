# Pre-Deployment Final 3 Features — Report

**Date:** 2026-11-28.
**Worktree:** `campinity-ui-restore`, branch `feature/premium-website`, HEAD `db5b1b1` plus all uncommitted Phase 1–4B and Android-testing work. That work is preserved: nothing was reset, stashed, staged or committed. The original `campinity` worktree is untouched (still at `d75b360`).
**What was not touched:**
- production Firebase data and configuration;
- the Admin password, device enrollment or the existing Admin session;
- the phone's app data;
- Play Store.

No deployments.

---

## 1. Admin notification architecture and supported events

**Server** (`functions/functions/adminPush.js`, wired in `index.js`):

| Event (trigger) | Kind | Opens Admin section | Notification copy (fixed, generic) |
|---|---|---|---|
| `profilePhotoSubmissions/{id}` created, `pending` | `profile_photo` | Profile photos (opens the item) | "Profile photo to review" — "A new profile photo is waiting for review." |
| `reports/{id}` created, `targetType: user` | `user_report` | Reports (opens the item) | "New report" — "A user was reported." |
| `reports/{id}`, `targetType: product` | `marketplace_report` | Reports (opens the item) | "Marketplace report" — "A Marketplace listing was reported." |
| `reports/{id}`, other content | `content_report` | Reports (opens the item) | "New report" — "Content was reported." |
| `reports/{id}`, `targetType: app_problem` | `app_problem` | Reports | "Problem reported" |
| `brandApplications/{uid}` → `submitted` (extends the existing trigger) | `brand_application` | Marketplace | "Brand application" |
| `verificationRequests/{id}` created, `pending` | `campus_verification` | Verification | "Verification request" |
| `collegeRequests/{id}` created, `pending` | `college_request` | Colleges | "College request" |
| `users/{uid}/achievementSubmissions/{id}` created, `pending` | `achievement` | Achievements | "Achievement to verify" |

**Not pushed:** ordinary activity (posts, likes, chats, follows and so on).

**Reliability.**
- **Idempotent per event:** `adminPushEvents/{eventId}` is created with `create()`, so trigger retries and duplicate invocations never send twice.
- **Throttled per kind (60 s):** a burst becomes one push, and the next push says "N new …". The Android `tag` per kind replaces rather than stacks notifications.
- **Send failures** are recorded, not thrown, so there are no retry storms.
- **Under the emulator** there is no FCM, so the push is a dry run recorded on the event.

**Callables** (both need the device-bound Admin session — password, enrolled device key and signed request proof — via `requireValidAdminSession`):
- `adminRegisterPushDevice({ sessionToken, fcmToken })`
- `adminUnregisterPushDevice({ sessionToken })`

**Admin app client** (`src/admin/push/adminPushClient.js`):
1. **Tap listeners** attach at app start (`AdminAppRoot`), so a tap that launches the app from the terminated state is remembered.
2. **Registration** happens after each unlock (`useAdminWorkspace`).
3. **Channel** `admin_attention` (high importance) is created.
4. **A tap** opens the section and item after unlock (`focusId` on Reports and Profile photos).
5. **A push received while the app is open** shows an in-app banner with "Open", and refreshes the dashboard counts.
6. **Status** is shown on Admin → Devices: on, blocked, not available in this build, or couldn't register.
7. **Sign-out** unregisters (server record disabled when a session exists) and always deletes the FCM token on the device.

**Android** (`admin-app/android`):
- the `@capacitor/push-notifications` plugin;
- default channel, monochrome status-bar icon (`ic_stat_admin`, vector) and brand colour in the manifest;
- `POST_NOTIFICATIONS` (from the plugin).

The main app's push system is unchanged.

## 2. Token security and authorization

**Storage and rules.**
- Admin tokens live in `adminPushDevices/{adminDeviceId}`, **separate** from user tokens (`users/{uid}/devices`).
- `firestore.rules` makes `adminPushDevices`, `adminPushEvents` and `adminPushState` **server-only**. No client, not even the Admin app, can read or write them. Emulator-tested with the real rules for both the owner and an outsider.

**Registration** requires all of these:
- a valid session;
- an `adminDevices/{deviceId}` that is `active`;
- `ownerUid` equal to the session's uid.

The token is format-checked, and the same token on another Admin device is disabled (`token-reassigned`).

**Delivery** re-checks every recipient at send time: the device must be active and its owner must match. Records failing either check are disabled (`device-not-active`).
- Revoking a device also disables its record immediately (`adminRevokeDevice` wrapper).
- Invalid or expired FCM tokens are disabled (`token-invalid`).

**Payload privacy.** Fixed generic copy per kind, plus `data: { type, kind, section, itemId, eventId }` with an opaque id only. There are no names, report text, reasons, photos, emails or URLs; tests assert this, including against a real phone-created report. Details are fetched through the authorized Admin calls after unlocking.

**Forgery.** Users can't forge Admin notifications: pushes are composed only by server Firestore triggers with fixed text, and the callables refuse forged or missing sessions (tested).

**Session policy (by design).**
- The 4-hour panel session isn't required to *receive* a push; a push exists to alert a locked panel.
- Opening any item still needs password, device key and a session.
- Firebase sign-out in the Admin app unregisters the device.

## 3. Foreground / background / terminated delivery results

**BLOCKED on a real device** for two independent reasons:

1. **The Admin Android app isn't registered with Firebase.** `admin-app/android/app/google-services.json` doesn't exist, and only `com.campinity.app` is in the project. Without it the Admin app cannot obtain an FCM token. The Admin APK handles this gracefully: Devices shows "not available in this build (Firebase not set up for the Admin app)".
   - Adding `com.campinity.admin` / `com.campinity.admin.debug` as Android apps in the **production** Firebase project is a console configuration change. It needs **your approval**, so I didn't do it.
2. **FCM can't be emulated, and the phone's Admin app holds a live (likely production) enrollment and session.** Testing delivery would mean opening that app against production, or enrolling a new test device. You told me to do neither.

**What was verified instead:**

| Check | Result |
|---|---|
| Server module with the real rules on the Firestore emulator | **16/16** (`tests/rules/admin-push.emulator.test.mjs`) |
| Admin client logic | **8/8** (`tests/admin-push-client.test.jsx`): register, not-configured, denied, unsupported, sign-out, tap → section/item held until unlock, foreground banner, workspace registration |
| End-to-end on the live emulator | Bob filed a **real report from the Galaxy A15**. `adminPushOnReport` found the registered (emulator-only) Admin device and composed "New report — Content was reported." for 1 recipient (dry run), with no personal data. The phone's photo submission likewise produced a `profile_photo` event. |

**Safe test plan for real delivery** (after you approve step 1):
1. In the Firebase console, add Android app `com.campinity.admin.debug`. Use the release package `com.campinity.admin` later for release.
2. Place its `google-services.json` in `admin-app/android/app/` (not committed) and rebuild the Admin debug APK.
3. **Install it in place** (`adb install -r`; same debug key, so data and enrollment are preserved).
4. You unlock the panel yourself on the phone. It registers automatically; Devices shows "Push notifications on this device: on".
5. **Foreground:** a second (test) student account files a report → the in-app banner appears → tap Open → Reports opens with that report.
6. **Background:** press Home; file another report after 60 s (the throttle window) → a system notification appears on the "Needs attention" channel → tap → the app opens and, after unlock, shows that report.
7. **Terminated:** swipe the app away; submit a profile photo from the test account → notification → tap cold-starts the app → after unlock, Profile photos opens with the submission.
8. **Sign out** in the Admin app → further reports produce no push.

Production functions and rules must be deployed first (§11). No new enrollment, password change or session reset is needed.

## 4. Photo cropper behaviour and flows covered

**One shared cropper.**
- `src/media/FixedFrameCropper.jsx` is the component, `src/media/cropMath.js` the geometry, and `src/media/useImageCropper.jsx` a promise modal (`await cropImage(file, preset)` returns a File or `null`).
- The old free-floating `src/avatar/ImageCropper.jsx` was **removed**.

**Behaviour.**
- **Fixed frame.** The frame has a fixed size and position per purpose. The image moves and scales under it; the frame can't be moved or resized.
- **Always covered.** Initial and minimum scale are both "cover", so the image always fills the frame. Pan is bounded so no empty area can enter. Zoom keeps the pinch or centre point still, then re-clamps. NaN or garbage input is clamped too.
- **Gestures:** one-finger drag, two-finger pinch, mouse drag and wheel, keyboard (arrows and +/−), a zoom slider, −/+ buttons, Reset, Cancel and Confirm. A live **preview of the exact output** is shown. `touch-action: none` stops page scrolling.
- **Preview equals export.** Both use the same `drawImage` source rectangle. The aspect ratio is preserved (no stretching), and JPEG output is painted on white (transparent PNGs never turn black).
- **Input handling.**
  - EXIF orientation is applied on decode (`imageOrientation: 'from-image'`).
  - Huge images are downscaled to 4096 px first.
  - Non-images and files over 30 MB get a clear message.
  - Undecodable files show an error with Save disabled.
  - Cancel resolves `null` (nothing is uploaded), and the same file can be chosen again.
- **Accessibility:** no animations (nothing to reduce), an accessible name on the frame, 44 px buttons and dark-theme styling.
- **Review flow unchanged.** Cropped files go through each flow's **existing** upload path. Profile photo, selfie avatar and onboarding still go to **manual Admin review**; nothing is published directly.

**Frames per purpose** (taken from the actual display slots):

| Flow | File | Frame | Output |
|---|---|---|---|
| Profile photo (Edit profile) | `avatar/ProfilePhotoEditor.jsx` | 1:1 square, round guide | 512 × 512 |
| Selfie / Campus Avatar (camera capture **and** upload) | `avatar/CampusAvatarFlow.jsx` | 1:1 | 512 × 512 |
| Onboarding profile photo | `auth/pages/CreateProfilePage.jsx` | 1:1 | 512 × 512 |
| Community / Club **cover** (detail-page editor) | `components/CommunityCoverEditor.jsx` | **4:1** (the header is full-width × 96 px on phones) | **1600 × 400** |
| Community / Club **icon** (detail-page editor) | same | 1:1 | 512 × 512 |
| Community / Club cover + logo (**Settings** page, previously no crop) | `pages/CommunitySettingsPage.jsx` | 4:1 / 1:1 | 1600 × 400 / 512 × 512 |
| Group photo (previously no crop) | `messaging/GroupInfoPage.jsx` | 1:1 | 512 × 512 |
| Brand logo (previously no crop) | `marketplace/BrandApplyPage.jsx` | 1:1 | 512 × 512 |

**Deliberately not cropped:** verification documents and brand evidence (they must stay intact), plus post, story, chat, listing, Lost & Found and notice images, which are free-form content.

## 5. Cropper tests and real Galaxy A15 observations

**Unit tests:** `tests/photo-cropper.test.jsx`, **48/48**. They cover:
- small, very wide, very tall, square and both photo orientations, in both frames;
- dragging to all four boundaries;
- zoom in/out and focal-point stability;
- a **randomized test of 2,000 pans and zooms** that never exposes empty pixels;
- rotation and resize;
- presets, and NaN clamping;
- component drag, pinch, reset, confirm (exact export rectangle) and cancel;
- the undecodable-file error;
- EXIF and huge-image decode options;
- the white JPEG background;
- the hook's cancel → retry → confirm, and non-image handling;
- a source check that every flow uses the right preset.

**On the Galaxy A15.**
- **Method:** synthetic images only (never your gallery); WebView touch events for drag and pinch; 16 edge and corner samples of the live frame after each gesture; JPEG dimensions read from the uploaded files.

| Flow | Result on device |
|---|---|
| Profile photo, 3000 × 600 and 600 × 3000 | Frame 344 × 344 px (1:1). Drag to all 4 edges: **no empty pixels**. Pinch zoomed in (scale 0.57 → 2.29). Zoom fully out stops exactly at cover. Reset restores. Cancel uploads nothing; retry works. Save → "waiting for review" and the uploaded file is **512 × 512**. |
| Community cover | 4:1 frame; all edges covered; uploaded **1600 × 400** |
| Community icon | 1:1 frame; edges covered; uploaded **512 × 512** |
| Group photo | Edges covered; uploaded **512 × 512** (after fixing my test fixture: the seeded group lacked the `status` field real groups have) |
| Onboarding photo | Square cropper; edges covered; the cropped photo becomes the preview with "our team reviews new photos" |
| Brand logo | Square cropper; edges covered; Cancel uploads nothing |
| Selfie / Campus Avatar | **Not tested on the device.** Reaching its upload button opens the camera step, which turns on the front camera, and I won't do that on your phone. Covered by unit tests; it uses the same `cropImage` call. |
| Final build smoke test | 4000 × 900 image, all edges covered |

**Observations.**
- **Saving** a large photo (2000 × 1500) took a few seconds on the A15 (the button shows "Saving…"). Acceptable, but worth a look if it bothers users.
- **New bug found and fixed while testing — native splash stuck over a loaded app.** On the first launch after an in-place update, the app was fully loaded underneath, but the user saw only the logo. The single `SplashScreen.hide()` raced the native splash appearing.
  - Fix: `src/native/splashSafetyNet.js` re-hides at 2.5 s, 6 s and 12 s and on every resume (hide is idempotent).
  - Retested with the exact sequence (install, then immediate launch): home visible at 4 s.
  - Regression test added.
- **Raw Firebase error text** ("PERMISSION_DENIED: evaluation error at L907…") also appeared in Group Info. The `friendlyError` helper is now shared (`src/utils/friendlyError.js`) and used on all 7 error paths there.

## 6. Terms page, document and missing legal facts

- **`src/legal/terms.js`** is the single source: 19 sections covering every topic you listed, plus version (`0.1-draft`), effective date and status (`draft`).
- **`/legal/terms`** (also `/settings/legal/terms`) is the new `TermsPage` in the existing settings design. It has:
  - a draft banner ("Draft — not yet in effect… needs the owner's confirmation… and legal review");
  - version and effective date;
  - key points;
  - a contents list;
  - deep links (e.g. `#marketplace`);
  - every undecided fact shown as a highlighted **"[To be confirmed: …]"** chip.
- **`docs/TERMS_AND_CONDITIONS.md`** is generated from the same source, so the two can't drift (a test checks this).
- **Links.** These already existed: sign-up, the auth screens, the site footer, the marketing footer and Settings → About (now "Terms & Conditions"). Added:
  - Marketplace **seller onboarding** ("Marketplace terms" → `#marketplace`, next to the "I agree" checkbox);
  - the **brand application** ("By submitting you agree to … Terms & Conditions (Marketplace)").
- **Facts were checked against the code** (verification methods, manual photo review, private communities, Marketplace with no payments/escrow/payouts/refunds, the prohibited-items list, automated checks, account deletion).
- **Nothing invented.** A test fails if an email address, phone number, company suffix, age number, named court or compliance claim appears.

**Missing decisions** (in `docs/TERMS_LAUNCH_BLOCKERS.md`):
1. legal operator name;
2. address;
3. support/legal email;
4. grievance officer;
5. minimum age (and guardian consent);
6. governing law;
7. courts/jurisdiction;
8. appeals process (none exists in the product today);
9. notice period for changes;
10. effective date.

Also recorded there: whether to record per-user Terms acceptance (not recorded today), and that legal review is required.

**Privacy Policy inconsistency (reported, not changed).** `src/legal/policies.js` says profile photos are "**automatically checked**", and `docs/PRIVACY_POLICY_DRAFT.md` lists **OpenAI** as a processor. Since Phase 4A, every photo is **manually reviewed** and OpenAI is gone. Each is a one-line fix once you approve it.

## 7. Files changed (this task)

**New**
- `functions/functions/adminPush.js`
- `src/admin/push/adminPushClient.js`
- `src/media/cropMath.js`, `src/media/FixedFrameCropper.jsx`, `src/media/useImageCropper.jsx`
- `src/legal/terms.js`, `src/pages/TermsPage.jsx`
- `src/native/splashSafetyNet.js`, `src/utils/friendlyError.js`
- `admin-app/android/app/src/main/res/drawable/ic_stat_admin.xml`, `admin-app/android/app/src/main/res/values/admin_push_colors.xml`
- `docs/TERMS_AND_CONDITIONS.md`, `docs/TERMS_LAUNCH_BLOCKERS.md`, `docs/PRE_DEPLOYMENT_FINAL_FEATURES_REPORT.md`
- Tests: `tests/rules/admin-push.emulator.test.mjs`, `tests/admin-push-client.test.jsx`, `tests/photo-cropper.test.jsx`, `tests/terms-page.test.jsx`

**Modified**

| Feature | Files |
|---|---|
| 1 (Admin push) | `functions/functions/index.js` (2 callables, 5 triggers, brand trigger extended, revoke wrapper); `firestore.rules` (3 server-only blocks); `admin-app/src/AdminAppRoot.jsx`; `src/admin/hooks/useAdminWorkspace.jsx`; `src/admin/pages/AdminReportsPage.jsx`, `AdminProfilePhotosPage.jsx`, `AdminDevicesPage.jsx`; `admin-app/package.json`; `admin-app/android/app/src/main/AndroidManifest.xml`; `admin-app/android/capacitor.settings.gradle` and `app/capacitor.build.gradle` (generated by `cap sync`) |
| 2 (Cropper) | `src/avatar/ProfilePhotoEditor.jsx`, `src/avatar/CampusAvatarFlow.jsx`, `src/components/CommunityCoverEditor.jsx`, `src/pages/CommunitySettingsPage.jsx`, `src/auth/pages/CreateProfilePage.jsx`, `src/messaging/GroupInfoPage.jsx`, `src/marketplace/BrandApplyPage.jsx` |
| 3 (Terms) | `src/pages/LegalPage.jsx`, `src/pages/AboutSettingsPage.jsx`, `src/marketplace/SellerOnboardingPage.jsx`, `src/marketplace/BrandApplyPage.jsx` |
| Device fixes | `src/main.jsx`, `src/pages/CommunityDetailPage.jsx`, `src/messaging/GroupInfoPage.jsx` |
| Tests updated for the intended changes | `tests/functions-node22.test.jsx` (export inventory: 76 callables, 43 events), `tests/redesign-ui.test.jsx` (the Terms summary is now the draft full Terms), `tests/android-device-fixes.test.jsx` (+ splash safety net) |

**Deleted:** `src/avatar/ImageCropper.jsx`.

## 8. Automated tests and builds

| Suite | Result |
|---|---|
| Unit (full) | **44 files, 621/621 pass** (was 549, so +72). The earlier load timeouts didn't recur. |
| Firestore rules + Functions (emulator) | **37 files, 714/714 pass** (+16 Admin push) |
| Storage rules (emulator) | **33/33 pass** |
| Web build | Pass (existing chunk-size warning only) |
| Admin web build | Pass |
| Main debug APK (emulator and production config) | Pass |
| Admin debug APK (production config) | Pass, see the environment note below |

**Environment note.** The Admin Gradle build failed with "Unsupported class file major version 69": Android Studio now bundles Java 25, which Gradle 8.14.3 can't run. Adding the push plugin forced the build scripts to recompile. Builds now use the already-installed **JetBrains Runtime 21** (`~/.jdks/jbr-21.0.11`); nothing was installed or changed system-wide. The repo is unchanged for this. Use JDK 17–21 for Android builds, or update Gradle later.

## 9. APK paths, package IDs and installation

The APKs are in `C:\Users\Admin\AppData\Local\Temp\claude\3602a5bfe2966716\d9197d72-2178-4bdb-9e08-0773f6325fb2\scratchpad\apks\`. All are debug-signed with the same key as the installed apps (SHA-256 `cf13c2d0…b781ec`). None contains secrets or sourcemaps.

| APK | Package | Backend | SHA-256 (prefix) | Phone |
|---|---|---|---|---|
| `campinity-main-emu-debug-20261128-0116.apk` | `com.campinity.app` 1.0.0 | Local emulators | `9502a6c8…` | **Installed in place** at 01:22. First install date 2026-10-23 is unchanged, so app data was preserved. |
| `campinity-main-prod-debug-20261128-0119.apk` | `com.campinity.app` 1.0.0 | Production config | `aafa5c74…` | Not installed: production lacks the new backend |
| `campinity-admin-prod-debug-20261128-0052.apk` | `com.campinity.admin.debug` 1.0-debug | Production config | `ed7f8a47…` | **Not installed.** The phone's Admin app is untouched (last update 2026-11-27 23:10; `campinity-admin:device` and `:session` present). Installing it adds nothing until FCM is configured (§3). |

The same builds are at `android/app/build/outputs/apk/debug/` and `admin-app/android/app/build/outputs/apk/debug/`. The Android projects now hold production-config assets.

## 10. Remaining blockers

1. **Firebase app registration for the Admin app** (`google-services.json` for `com.campinity.admin[.debug]`). This is a production console change and needs your approval. Real Admin push delivery can't be tested without it.
2. **Terms launch blockers:** 10 owner decisions plus legal review (`docs/TERMS_LAUNCH_BLOCKERS.md`). The Terms must stay marked as a draft until then.
3. **Privacy Policy wording** about automatic photo checks and OpenAI must be corrected before it's published.
4. **Selfie cropper on the device:** not tested, to avoid turning on your camera. You can try Edit profile → Create your Campus Avatar → Upload a selfie.
5. All earlier blockers from `docs/ANDROID_DEVICE_TEST_REPORT.md` §11 still apply (backend deployment order, private-community backfill approval, gamification recount, CSP, production smoke test, release signing).

## 11. Deployment dependencies for these three features

**Admin push**
- **Functions:** deploy `adminRegisterPushDevice`, `adminUnregisterPushDevice`, `adminPushOnPhotoSubmission`, `adminPushOnReport`, `adminPushOnVerificationRequest`, `adminPushOnCollegeRequest`, `adminPushOnAchievement`, plus the updated `notifyOnBrandApplication` and `adminRevokeDevice`. They depend on the Phase 4A photo-review and admin device-auth functions already being live.
- **Rules:** deploy `firestore.rules` with the three server-only blocks (the catch-all already denies them, so order isn't risky).
- **Firebase console:** register the Admin Android app(s) and add `google-services.json` before building the Admin app that should receive pushes.
- **Admin app:** install the new build; the Admin unlocks once to register.

**Cropper:** client-only; it ships with the main app and needs no backend change. Its uploads use the existing Storage rules and photo-review functions, which must already be deployed (Phase 4A).

**Terms:** client-only. Publishing as final needs the launch-blocker decisions, legal review, `TERMS_STATUS = 'published'` and a set effective date. A per-user acceptance record would need a rules and schema change (not done).

**Splash safety net / friendly errors:** client-only.

## 12. Verdict

**PASS WITH CONDITIONS.**

**What passed:**
- All three features are implemented with tests.
- The cropper was verified on the Galaxy A15 in every flow except the camera-only selfie entry point. All frames stay covered at every edge and zoom, with exact output sizes.
- Admin push is verified server-side with the real rules, and end-to-end on the emulator from a real phone-created report.
- The Terms are honest about being a draft.
- Two more device bugs were found and fixed (stuck splash, raw error text).
- All suites are green (621 unit, 714 rules/Functions, 33 Storage); no production data or settings were touched.

**Conditions:**
- your approval to register the Admin app in Firebase, so real push delivery can be tested;
- the Terms owner decisions and legal review;
- the Privacy Policy correction;
- the existing backend deployment prerequisites.
