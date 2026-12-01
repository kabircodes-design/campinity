# Android (Google Play) release readiness

**Branch:** `release/phase2-launch-readiness`. **Nothing has been uploaded or published, and no signing key exists.**

Legend: ✅ done/tested · 🟡 prepared, not tested · ⛔ blocker · 👤 owner decision · 🚀 needs approval

## Current configuration (from the repository)

| Item | Value | Status |
|---|---|---|
| Package ID | `com.campinity.app` (Capacitor `appId`, Gradle `applicationId`, `google-services.json`) | ✅ consistent. **Permanent once published.** 👤 confirm |
| Version | `versionCode 1`, `versionName "1.0"` | 👤 choose launch values; every upload needs a higher `versionCode` |
| SDK | `minSdk 24` (Android 7), `targetSdk 36`, `compileSdk 36` | ✅ meets Play's current target-API requirement |
| Capacitor | 8.5 (android, core); plugins: geolocation, push-notifications, splash-screen; local plugins: AppTheme, **CaptureCleanup** (Phase 2) | ✅ builds (debug) |
| Firebase | `google-services.json` for `com.campinity.app` | ✅ present · ⛔ **no SHA certificate fingerprints registered** |
| Release build type | `minifyEnabled false`; **no `signingConfig`** | ⛔ signing not configured (intentionally — see below) |
| Permissions | INTERNET, CAMERA, RECORD_AUDIO, MODIFY_AUDIO_SETTINGS (calls), ACCESS_FINE/COARSE_LOCATION (Radar), POST_NOTIFICATIONS | ✅ all used. Each needs a Data Safety entry and in-context rationale. |
| Deep links | none (launcher intent only) | 👤 password-reset and verification emails open in the browser. Acceptable; App Links (`assetlinks.json` on the domain) are optional later. |
| Icon / splash | adaptive icon mipmaps + night/land/port splash drawables present | 🟡 needs a visual check on devices; the Play 512×512 icon and feature graphic are separate assets |
| Camera / gallery | gallery picker + direct rear camera (Phase 1); captures cleaned after upload (Phase 2) | ✅ A15 (Phase 1) · 🟡 cleanup on device: see test results |
| Notifications | FCM via `@capacitor/push-notifications`; `sendPushForNotification` deployed | 🟡 not tested in Phase 2 |

## Blockers and decisions

1. ⛔ **Google sign-in inside the app.** The app uses Firebase's *web* popup/redirect inside the WebView. Google blocks OAuth in embedded WebViews, and no SHA fingerprints are registered. **Fix (needs approval):** a native Google sign-in plugin (for example `@capacitor-firebase/authentication` using Credential Manager), and register the **upload key** and **Play App Signing** SHA-1/SHA-256 in Firebase → Project settings → Android app. Until then, hide "Continue with Google" in the native app or accept that it fails. 👤
2. ⛔ **Play's testing requirement for new personal accounts.** Personal developer accounts created after 13 Nov 2023 must run a **closed test with at least 12 testers opted in for 14 continuous days** before applying for production access. Organization accounts (D-U-N-S number) are exempt. This is a Play rule, not a pilot plan. 👤 Choose: an organization account, or the closed test. ([Play Console Help](https://support.google.com/googleplay/android-developer/answer/14151465))
3. ⛔ **Account deletion requirement.** Play requires apps with account creation to offer deletion in the app **and** via a web link. In-app deletion exists but is partial, and Google-only accounts can't use it. See `LEGAL_LAUNCH_READINESS.md`. 👤
4. 👤 **Release signing.** Use Play App Signing: Google holds the app signing key, and you keep an **upload key**.
   - Generate the upload keystore yourself, offline: `keytool -genkeypair -v -keystore campinity-upload.jks -keyalg RSA -keysize 2048 -validity 10000 -alias upload`
   - Store it and its passwords in a password manager **plus** an offline backup. Never commit it; `.jks` and `.keystore` must stay gitignored.
   - Provide it to Gradle through `android/keystore.properties` (gitignored) or environment variables. A ready-to-use, **commented-out** `signingConfigs.release` block can be added when you approve.
   - **No key has been generated (not authorized).**
5. 🟡 **Build the AAB** (after signing is configured): `npx vite build && npx cap sync android && cd android && ./gradlew bundleRelease` → `android/app/build/outputs/bundle/release/app-release.aab`. Not built (no key).
6. 🟡 **Consider `minifyEnabled true` with Capacitor's ProGuard rules** for a smaller app. Needs device regression testing.
7. 👤 **Store listing.** App name, short and full description, screenshots (phone, at least 2), 512×512 icon, 1024×500 feature graphic, category, contact email, **Privacy Policy URL**. The Privacy Policy is still a draft (`/legal/privacy`) and must be published first.
8. 👤 **Data Safety form.** Data collected and shared:
   - email, name, profile photo;
   - student ID photo (sensitive identity document);
   - approximate/precise location (Radar, opt-in);
   - photos and videos, messages, user content;
   - app interactions;
   - device tokens.
   Processors: Firebase (Google), OpenAI (profile-photo moderation), Resend (if email verification uses it). Encryption in transit: yes. Deletion: in-app (partial) + email. Must match the Privacy Policy.
9. 👤 **Content rating questionnaire and target audience.** Minimum age is undecided. A student app with chat and location needs care: user-generated content, messaging and location sharing all apply.

## Phase 2 Android test results

- `./gradlew assembleDebug` (emulator-config debug build, including the new `CaptureCleanupPlugin.java`): **BUILD SUCCESSFUL**.
- Samsung Galaxy A15, real device, local emulators:
  - "Take a photo" leaves one `JPEG_*` capture in the app's private Pictures folder. After the **confirmed** upload it's removed (0 left), and exactly one pending request is recorded. **PASS**
  - App restart sweep: a 2-hour-old capture is removed; a fresh capture and an unrelated file are kept. **PASS**
  - The "unconfirmed submission" path: **NOT TESTED on device** (unit-tested only).
  - Afterwards the previous app build was reinstalled, CAMERA permission is unchanged, and the test files were removed.
- Release AAB / signing: **NOT BUILT** (no signing key; not authorized).
