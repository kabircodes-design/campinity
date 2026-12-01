# Campinity product audit — Phase 2

**Code audited:** `release/phase2-launch-readiness` (from `9430b99`, the Phase 1 candidate), the launch codebase. **Date:** 2026-12-01.

**Method:**
- Read each feature's code path from the screen to the service to the Firestore/Storage/Functions access, and compared it with the deployed rules and functions.
- Ran the automated suites against the local Firebase emulators (demo project; no production data).
- Reused the Samsung Galaxy A15 results from Phase 1 (same code paths unless stated).

"Not tested" means exactly that.

**Legend:** ✅ complete and tested · 🟡 implemented, not tested in Phase 2 · ⛔ blocked/broken · 👤 owner decision · 🍎 needs macOS/Xcode · 🚀 needs production approval

> **Baseline finding.** Production's **backend** runs code from `feature/premium-website` (98 commits / 583 files ahead), while production's **website** runs `main`. The owner chose to port what launch needs in slices onto this branch: (1) the device-bound Admin system, hardened; (2) the reviewed legal pages. Everything else from the feature branch (Notice Board, `admin-app`, the profile-photo review tool, server-side account deletion, brands/marketplace extensions and more) is **not** in the launch build.

| Feature | Works? | Backend connected | Permissions / access | Android | iOS compatible? | Untested / notes |
|---|---|---|---|---|---|---|
| Sign-up + email verification | ✅ | Firebase Auth + `users` | Owner-only profile; `verifiedCampus` not self-settable | ✅ (A15, Phase 1) | Likely (WebView + Firebase JS) 🍎 | iOS device |
| Login (email) | ✅ (server-confirmed routing fix, Phase 1) | Auth + `users` | ✓ | ✅ | Likely 🍎 | — |
| Google sign-in | ✅ web (emulator popup) · ⛔ **Android app** | Auth | ✓ | ⛔ **Not tested; very likely broken:** web popup/redirect inside the WebView (Google blocks embedded WebViews; no SHA fingerprints in `google-services.json`) | ⛔ same; App Store 4.8 also needs Sign in with Apple or an equivalent | Fix: native Google sign-in plugin + SHA-1/SHA-256 (see launch blockers) |
| Logout / account switching | ✅ | Auth | Previous account's data cleared; profile keyed by uid | ✅ | Likely 🍎 | — |
| Password reset | ✅ (emulator: real reset email + code) | Auth | Neutral "sent" screen (no account enumeration) | Link opens in the browser (no app deep link) | Same | Branded `/auth/action` page not in this release 👤 |
| College ID verification | ✅ | Storage `verificationDocuments`, `verificationRequests`, admin review functions | Owner-only photo; requests create-only; review server-side | ✅ (A15: camera, gallery, damaged file, interruption, cancel, real Admin approve/reject) | Camera: `capture` input works in WKWebView 🍎 | Phase 2 fixes below |
| Profile creation | ✅ | `users`, `usernames` (transaction) | ✓ | ✅ | Likely | — |
| Profile editing | 🟡 | `users` | Owner-only (minus `verifiedCampus` / `moderationStatus`) | Not tested | — | Not tested in Phase 2 |
| Home / navigation | ✅ (journey) | — | Guards wait for the server profile | ✅ | 🍎 | — |
| Feed (posts, likes, comments) | 🟡 | `posts` (+ comments) | Rules present | Not tested | — | **Not tested in Phase 2** |
| Chat / messaging / calls | 🟡 | `chats`, `calls`, `groupCalls`; push via functions | Participant-scoped rules | Not tested | 🍎 | Not tested. No TURN server in this release (calls may fail across strict NATs; the feature branch has a prepared `getTurnCredentials`) 👤 |
| Notifications (in-app + push) | 🟡 | `users/{uid}/notifications`; `sendPushForNotification` (deployed) | Owner read/mark-read | FCM configured (`google-services.json` present) | ⛔ APNs not set up 🍎 | Not tested |
| Stories / media | 🟡 | `stories`, `storyViews`, `storyLikes`, Storage | Rules present | Not tested | — | Not tested |
| **Radar** | ⛔ → ✅ **fixed in Phase 2** (emulator) | `radarNearby` function (server-side distance) | Coordinates never leave the server; owner-only `radarLocations` | Device not tested | Location permission strings needed 🍎 | Was broken: the client read other users' locations, which the deployed rules forbid. Now server-side and **opt-in** (`radarVisible`). |
| Notice Board | ⛔ not in launch build | (feature branch only) | — | — | — | 👤 port later or launch without it |
| Search / discovery | 🟡 | `users` queries | — | Not tested | — | Not tested |
| Settings | 🟡 | `users` | Owner-only | Not tested | — | — |
| Account deletion | 🟡 **partial by design** | Client-side best effort | — | Not tested | — | Doesn't delete ID photos (`verificationDocuments`), verification requests, chat/story/avatar/marketplace media, comment likes, memberships, XP, reports or listings. Deletes whole shared chats. Google-only accounts can't delete in-app. **The draft Privacy Policy discloses this accurately.** 👤 decision needed (server-side deletion and retention) |
| Admin dashboard | ✅ (real UI, emulator, 16/16) | Device-bound admin functions | Server-authorized + owner allowlist | — | — | See `ADMIN_SECURITY_AUDIT.md` |
| Admin ID review | ✅ | `adminListVerificationRequests` / `…DocumentUrl` / `…ReviewVerificationRequest` | ✓ | — | — | Queue now read-only; sign-up names shown |
| Other admin moderation (reports, content, marketplace, lost & found, communities, notifications, audit log) | 🟡 | Admin functions | ✅ all gated (a student is refused on all 27) | — | — | Functional behaviour not tested in Phase 2 |
| Auth / Firestore / Storage access | ✅ for ID and Radar paths | — | ID rules 25/25; Radar rules tested; admin collections closed by the catch-all | — | — | Full rules audit of every collection: not done |
| Network interruption / offline | ✅ | — | — | ✅ (A15, Phase 1) | 🍎 | New: an unacknowledged submission now shows "Check again" instead of hanging |
| App restart / session restoration | ✅ | — | — | ✅ (A15) | 🍎 | — |

## Fixed in Phase 2

1. **Admin security** (device-bound, owner allowlist, legacy removed, safe errors). See `ADMIN_SECURITY_AUDIT.md`.
2. **"Unknown user" in the ID queue.** The server falls back to the sign-up name and email; onboarding submissions are labelled.
3. **The ID queue no longer writes on every listing.** It used to auto-approve requests from already-verified users whenever the queue opened. Now they're flagged instead.
4. **Captured ID photos are removed from the phone** after a confirmed upload. A native `CaptureCleanup` plugin deletes only Capacitor's `JPEG_*` captures in the app-private Pictures folder; a startup sweep removes captures older than 1 h.
5. **The legacy admin pages** (`/verification-requests`, `/college-requests`, `/moderation`) are retired and redirect to `/admin`. They made privileged writes from the browser that the rules always denied. `useIsAdmin` is also fixed (it never re-checked after sign-in was restored).
6. **"Submitting for review…" hang.**
   - After 20 s without the server's acknowledgement, the screen shows "Your photo is uploaded… we'll check again" with **Check again** (also automatic when back online / every 15 s).
   - The photo is kept.
   - A retry confirms the same request; a second request is never created while the first may still land.
7. **Radar** (above).
8. **Legal pages** (draft Terms and Privacy at `/legal/terms` and `/legal/privacy`) with truthful "draft" labels and the owner's approved identity wording. No address is published.

## Not fixed (classified)

| Issue | Why not now | Class |
|---|---|---|
| Google sign-in in the Android/iOS app | Needs a native plugin, SHA fingerprints and an iOS OAuth client (Firebase Console), plus Sign in with Apple for iOS | Launch blocker · 👤 · 🚀 |
| Complete account deletion (ID photos, remaining data, Google-only accounts) | Retention policy for ID documents (180 days?) is an open owner decision; a server-side deletion function exists on the feature branch but isn't reviewed or deployed | 👤 · 🚀 |
| Notice Board, admin-app, profile-photo review, TURN for calls | Feature-branch work not ported (owner chose slices) | 👤 |
| Feed / chat / stories / search / notifications behaviour | Not tested in Phase 2 (time); no known defects found in the code read | Test before launch |
