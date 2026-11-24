# Campinity release checklist (`release/approved-ui`)

Every step that touches GitHub, Vercel, Google Cloud IAM or the `campinity-app` Firebase project needs the owner's **explicit, separate approval**. Nothing here has been run against production. "Tested" below means tested locally (unit tests, Firestore/Storage emulators, the local E2E environment) — **not** proven in production.

## 0. State of the branch

- Worktree `campinity-ui-restore`, branch `release/approved-ui`, many commits ahead of `main` (`git log --oneline main..HEAD`). **Nothing pushed.**
- The original folder `campinity/` is not part of this release.
- No secrets tracked (`.env*` ignored). `android/app/google-services.json` is tracked as on `main` (public client config only).
- `docs/PRIVACY_POLICY_DRAFT.md` is a draft with open **[DECISION]** items; publish only after legal review **and** after the deploy (several statements are only true once the release is live). The public pages `/legal/privacy` and `/legal/delete-account` (`src/legal/policies.js`) go live with the web deploy — set `VITE_SUPPORT_EMAIL` first.
- Local test results (2026-11-24): unit 318, Firestore emulator 420, Storage emulator 26, desktop E2E 60/60, admin review all green; on the Samsung A15 (test build against the local emulators): login, identity, chat, notifications, sign-up, account deletion, other-user stories, a two-way call (12/12) and the native incoming-call notification (18/18). Production FCM, production sign-in and Play distribution are **not** tested (see §4).
- Google Play: listing, graphics, screenshots and Console declarations in `docs/play-store/`; signing key needed (`docs/play-store/PLAY_CONSOLE.md` §6).

## 1. Before anything (approvals)

| # | Item | Why | Who |
|---|---|---|---|
| 1.1 | **Review the rules diff**: `git diff main -- firestore.rules storage.rules`, and compare `main`'s rules with the live ones (console → Rules → history) | Rules change a lot (see §3.4) | Owner |
| 1.2 | **Firestore export** of `users`, `chats`, `posts`, `stories`, `products`, `lostFound` (`BACKUP_RECOVERY_PLAN.md` #5) and enable **delete protection** (free) | Rollback point; no backups exist today | Owner (export storage is billed, small) |
| 1.3 | Decide on IAM grants (§2) | Chat photo uploads need one of them | Owner |

## 2. IAM / APIs (each needs separate approval)

| Grant | Required? | Effect if not granted |
|---|---|---|
| **"Firebase Rules Firestore Service Agent"** for Storage rules (the CLI offers to grant it when deploying `storage.rules` that read Firestore) | **Required** for the chat-upload membership check in `storage.rules` | **Chat photo/file/voice uploads are refused** after the storage rules deploy. (Alternative: make chat uploads owner-only; needs a code change and approval.) |
| `roles/iam.serviceAccountTokenCreator` on the Functions runtime service account (on itself) + enable `iamcredentials.googleapis.com` | Optional | `getPrivateMediaUrls` falls back to its HMAC `mediaProxy` links (works, slightly more function traffic). With it: V4 signed URLs straight from Storage. |
| None for notifications | — | FCM sending uses the default service account. |

## 3. Deploy order (each step needs approval)

Run from the release workspace with the Firebase CLI logged in as the owner. **Never** run a bare `firebase deploy` or `firebase deploy --only functions`: `getTurnCredentials` needs Cloudflare secrets that don't exist.

### 3.1 Push and Vercel preview

```bash
git status   # clean
git push -u origin release/approved-ui
```

Preview env vars: `VITE_FIREBASE_*` as today. Leave unset: `VITE_USE_FIREBASE_EMULATORS`, `VITE_TURN_*`, `VITE_ENABLE_ADS_PROTOTYPE`, `VITE_APPCHECK_*` (App Check stays off until its own rollout). Smoke-test the preview **read-only** (no posts, chats or stories on production).

### 3.2 Firestore indexes (additive)

```bash
firebase deploy --only firestore:indexes --project campinity-app
```

Wait until every index shows **Enabled**. (No new composite index is needed by the notifications engine.)

### 3.3 Cloud Functions (new + changed), then delete the three replaced triggers

```bash
firebase deploy --project campinity-app --only functions:adminCreateEnrollmentCode,functions:adminDeleteAnnouncement,functions:adminDeleteNotice,functions:adminEnrollDeviceFinish,functions:adminEnrollDeviceStart,functions:adminGetCapabilities,functions:adminGetDashboard,functions:adminGetEvidence,functions:adminGetOverviewCounts,functions:adminGetReportContext,functions:adminGetSystemHealth,functions:adminGetUserDetail,functions:adminGetVerificationDocumentUrl,functions:adminListAchievementSubmissions,functions:adminListAuditLog,functions:adminListCollegeRequests,functions:adminListCommunities,functions:adminListCommunityMembers,functions:adminListDevices,functions:adminListEvidence,functions:adminListLostFound,functions:adminListMarketplaceProducts,functions:adminListNotices,functions:adminListReports,functions:adminListVerificationRequests,functions:adminLogin,functions:adminLoginFinish,functions:adminLogout,functions:adminModerateCommunityMember,functions:adminModerateContent,functions:adminModerateLostFoundItem,functions:adminModerateProduct,functions:adminResolveReport,functions:adminReviewAchievementSubmission,functions:adminReviewCollegeRequest,functions:adminReviewVerificationRequest,functions:adminRevokeDevice,functions:adminSaveNotice,functions:adminSearchUsers,functions:adminSendNotification,functions:adminSetAnnouncementPinned,functions:adminSetEvidenceHold,functions:adminSetNoticeState,functions:adminSetUserModerationStatus,functions:adminSetUserVerification,functions:adminUploadNoticeImage,functions:callAction,functions:checkAdminPasscodeExists,functions:checkAdminPasswordExists,functions:checkAdminStatus,functions:createEmailVerification,functions:deleteMyAccount,functions:getPrivateMediaUrls,functions:mediaProxy,functions:moderateProfilePhoto,functions:notifyOnBadgeEarned,functions:notifyOnCallCreated,functions:notifyOnCallUpdated,functions:notifyOnChatWrite,functions:notifyOnCommentWrite,functions:notifyOnCommunityAnnouncement,functions:notifyOnCommunityMemberUpdated,functions:notifyOnCommunityRequestDeleted,functions:notifyOnFollow,functions:notifyOnGroupCallCreated,functions:notifyOnGroupCallParticipant,functions:notifyOnGroupCallUpdated,functions:notifyOnMessage,functions:notifyOnPostWrite,functions:notifyOnProgressUpdated,functions:notifyOnStoryComment,functions:notifyOnStoryLike,functions:onLostFoundDeletedCleanup,functions:onMessageDeletedCleanup,functions:onPostDeletedCleanup,functions:onProductDeletedCleanup,functions:onStoryDeletedCleanup,functions:onStoryLikeWritten,functions:radarNearby,functions:resendEmailVerification,functions:scheduledRetentionCleanup,functions:setAdminPasscode,functions:setAdminPassword,functions:verifyAdminPasscode,functions:verifyEmailVerificationToken

firebase functions:delete sendPushForNotification createCallPushNotification createGroupCallPushNotifications --region us-central1 --project campinity-app
```

Notes:
- `onPrivateMediaFinalized` (token stripping) is deliberately **not** in this list: it ships in §3.6.
- 23 Firestore-triggered functions + `scheduledRetentionCleanup` (Cloud Scheduler job: free tier covers 3 jobs/account; check the project's job count).
- After deploy, check in the console that each Firestore trigger's Eventarc trigger is in the **database's region (asia-south1)** while the function runs in us-central1 (the CLI sets this); if the CLI reports a region mismatch, stop and report.
- Run the functions deploy and the rules deploy (§3.3 → §3.4) **back-to-back**: in between, old clients still write their own notifications, which then appear twice (no push, because the old push trigger is gone).

### 3.4 Firestore rules

```bash
firebase deploy --only firestore:rules --project campinity-app
```

Main changes (all emulator-tested): owner-only Radar locations; story viewers/likers private; blocks enforced on stories (public too); group/chat deletion fixes; public email never added; `accountDeletions`, `moderationEvidence`, `hiddenProducts`, `serverSecrets`, `rateLimits` server-only; removed Lost & Found owner-only; **notifications: clients can no longer create any** (server engine only); `users/{uid}/settings/notifications` owner-only; community announcements (owner/admins only, immutable).

### 3.5 Production web (same day as 3.3–3.4)

Merge the PR → Vercel production. The old web build is incompatible with the new rules (sign-up email field, story likes owner field, notifications), so don't leave a gap.

### 3.6 Storage rules + token stripping (after §3.5, and after the new Android build is installed by testers)

```bash
firebase deploy --only storage --project campinity-app        # needs the §2 service-agent role
firebase deploy --only functions:onPrivateMediaFinalized --project campinity-app
```

- Check `STORAGE_TRIGGER_REGION` (default `us-central1`) is compatible with the bucket's location (console → Storage → bucket details). If the bucket is in `asia-south1`, set `STORAGE_TRIGGER_REGION=asia-south1` in `functions/functions/.env.campinity-app` first.
- **Verify on one object:** upload one chat photo with a test account, then confirm in the console that its metadata has no `firebaseStorageDownloadTokens` (or a `revoked-…` value) and that the app still shows it.
- The new rules also cap upload sizes (chat 15 MB, stories 50 MB, profile 10 MB, listings 15 MB, documents 20 MB), refuse HTML/SVG/JS uploads, and limit community images to owners/admins — check one upload of each kind still works.

### 3.7 Revoke old permanent links (separate approval; cancels existing links)

```bash
node functions/scripts/revoke-media-tokens.cjs --project=campinity-app                 # dry run: counts only
node functions/scripts/revoke-media-tokens.cjs --project=campinity-app --execute --confirm=campinity-app
```

Old Android builds stop loading private media after this. Pre-launch: acceptable once testers have the new build. The script was exercised on the local emulator (dry run: counts only, nothing written).

### 3.8 Email migration (separate approval)

Follow `EMAIL_MIGRATION_PLAN.md`: dry run → export → copy → remove. Dry run on the local emulator: `node functions/scripts/migrate-public-email.cjs --project=demo-campinity-e2e --emulator=127.0.0.1:8189 --phase=copy` (counts only). The production dry run (`--project=campinity-app --phase=copy`) only reads data, but still needs your approval because it reads production.

### 3.9 Later, each separately approved

App Check (`APP_CHECK_ROLLOUT.md`), backups/PITR (`BACKUP_RECOVERY_PLAN.md`), TURN secrets, retention periods (`RETENTION_MATRIX.md`).

## 4. Post-deploy verification (production, with the owner's test accounts only)

1. Sign in on web and on the A15 (Play internal-testing install); Home, profile, Messages load. In the Android app there is no Google button; on the web there is.
2. **FCM production verification plan** (two approved test accounts A and B; A on the A15, B on web or a second phone):
   1. A opens the app once, allows notifications → Firestore `users/A/devices/*` has `enabled: true` and an `fcmToken`.
   2. A puts the app in the background. B likes A's post → within seconds A's phone shows "B liked your post" on the **Activity** channel; tapping it opens the post. Functions log: no `[notifications] push failed`.
   3. A swipes the app away. B sends a DM → push on **Messages** with the text; turn "Show message previews" off → the next push says "New message".
   4. B likes again, then a third account likes → one grouped notification ("… and 1 other").
   5. A sets quiet hours covering now → the next push arrives silently (Quiet hours channel). Turn "Likes" off → no like notifications. A blocks B → nothing from B.
   6. **Calls:** B calls A with the app in the background, then with it swiped away, then with the phone locked → A's phone rings (Calls channel, ringtone) with Answer/Decline. Decline → B sees "declined" (callAction endpoint). Answer → app opens and connects. Unanswered → "Missed call". Android 14+: check Settings → Notifications in the app shows the full-screen permission row if needed.
   7. **Force-stop** A's app in Android settings: pushes stop until A opens the app (expected Android behaviour; documented).
3. Private media: a chat photo shows; its URL is short-lived (`X-Goog-Signature` or `mediaProxy`).
4. Account deletion with a throwaway test account (Settings → Delete account): signed out, account gone; `/legal/delete-account` loads publicly.
5. A Google-only test account: "Forgot password" email sets a password, then email login works in the Android app (R39).
6. Admin app: moderation evidence viewable, audit entries written, an admin notice reaches a test account.
7. Logs: no `[notifications] … failed` errors; `scheduledRetentionCleanup` runs hourly.

## 5. Android

- Debug APKs: `android/app/build/outputs/apk/debug/app-debug.apk` (main) and `admin-app/android/app/build/outputs/apk/debug/app-debug.apk` (admin).
- Release: needs the owner's keystore (not in the repo): `./gradlew bundleRelease` with `keystore.properties`.
- Android 14+: incoming calls ring full-screen only if the user allows "full-screen notifications" for Campinity (Settings → Apps → Campinity → Notifications); otherwise a ringing heads-up. Pushes never arrive after **Force stop** until the app is opened again (Android rule).

## 6. Rollback

| What | How |
|---|---|
| Web | Vercel → previous production deployment → *Instant Rollback* |
| Firestore / Storage rules | Console → Rules → history → previous version → *Publish* |
| Functions | Redeploy from `main` (`git checkout main -- functions` in a scratch copy) by name; or `firebase functions:delete <name>`. To restore the old push path, redeploy `sendPushForNotification`, `createCallPushNotification`, `createGroupCallPushNotifications` from `main` **and** roll back the rules (old clients write notifications) |
| Token stripping | `firebase functions:delete onPrivateMediaFinalized` (already-stripped files stay link-less; new clients don't need links) |
| Indexes | Harmless to keep |
| Android | Reinstall the previous APK |

## 7. Admin password rotation (only when the owner decides)

`node functions/scripts/admin-device-owner.cjs rotate-password --project=campinity-app --confirm=campinity-app --end-sessions` — interactive, on the owner's laptop; devices stay enrolled; audit entry written. Tested on the emulator only.

## Known test-environment flakiness (not app bugs)

Against the local emulators, the browser's first Firestore connection after a full page load sometimes stalls for 20–45 s; Storage-emulator uploads can take ~45 s; the Functions emulator can time out loading definitions under load (set `FUNCTIONS_DISCOVERY_TIMEOUT`). The E2E flows reload once when that happens.
