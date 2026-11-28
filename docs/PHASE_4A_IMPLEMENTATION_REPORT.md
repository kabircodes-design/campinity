# Phase 4A: security and privacy remediation (implementation report)

| | |
|---|---|
| **Date** | 27 November 2026 |
| **Workspace / branch** | `C:\Users\Admin\Campinity\campinity-ui-restore`, `feature/premium-website`, base `db5b1b1` |
| **Status** | All 11 approved workstreams implemented and tested locally. **Nothing staged, committed, pushed or deployed.** No production access. The original `campinity` folder untouched. |
| **Plan** | `docs/PHASE_4A_PLAN.md` (§7 records the implementation status) |
| **Approved decisions applied** | D4, D5, D6a, D6b, D8, D9 (D9a, D9b). D3 (members-only private content) is **not** included; it's prepared separately. |

## 1. Summary

| # | Workstream | Exploits reproduced before | Fixed in | New tests: before → after |
|---|---|---|---|---|
| 1 | Radar privacy and opt-in (D5) | Never-opted-in, other-college, unverified, suspended and restricted users visible or able to query | Server (`radar.js`) + client (Radar page, campus list, Settings) | Emulator 10 failed / 1 passed → 11/11. UI 7 failed / 2 passed → 9/9 |
| 2 | Message-request enforcement | Accepted chats without a follow; "following only" privacy ignored | Firestore rules | 6 failed / 6 passed → 12/12 |
| 3 | Chat attachment URLs | `javascript:`, `data:`, external, other-chat and other-sender links accepted and rendered | Firestore rules + renderer | Emulator 11 failed / 3 passed → 14/14. Render 21 failed / 1 passed → 22/22 |
| 4 | Verified-college lock (D4) | Verified student switches college and stays verified; leaderboard college forgeable; verification never recorded the college | Rules + Admin verification functions + Edit Profile | Rules 7 failed / 6 passed → 13/13. Admin 4 failed / 1 passed → 5/5 |
| 5 | Private-community membership and role integrity | Self-join private, self-granted admin/owner, arbitrary document IDs, admins adding anyone, role/identity rewrites | Firestore rules | 8 failed / 5 passed → 13/13 |
| 6 | XP, badges and counters (D9, D9a, D9b) | Level 99, +1000 XP, streak jumps, self-awarded badges, forged xpLog, forged follower/member/comment/share counters, `communityDeleted` by anyone | Rules + client (badges, share count) | 12 failed / 9 passed → 21/21 |
| 7 | Verification and college request validation | Pre-"approved" requests, other users' documents, arbitrary shapes and sizes | Firestore rules | 6 failed / 4 passed → 10/10 |
| 8 | Security headers | None at all | `vercel.json` (enforced safe headers + **report-only** CSP) | 5 failed → 5/5 |
| 9 | Profile-photo moderation (D6a, D6b) | Arbitrary external avatar URLs; verified users and onboarding skipped moderation; direct uploads to public folders | Server (moderation writes the profile) + Firestore and Storage rules + 3 client flows | Emulator 9 failed / 2 passed → 11/11. Storage 1 failed → passes |
| 10 | Server-side throttling (D8) | Unlimited group creation and member additions | `rateLimit.js` + group callables + photo moderation | 4 failed / 1 passed → 5/5 (plus throttle checks in WS9) |
| 11 | App Check, monitor-only (D8) | n/a: verified nothing enforces by default | Guard tests only (existing monitor-only wiring) | 5/5 before and after (as expected) |

**Totals for the new tests on the unfixed base `db5b1b1`:**
- **Rules and Functions:** 77 failed / 38 passed. The passes are the legitimate-flow controls.
- **Unit:** 33 failed / 8 passed.
- **Storage:** the new exploit test fails.

**After the fixes, all pass.**

## 2. Changes per workstream

### WS1 · Radar (decision D5)

**Server: `functions/functions/radar.js`**
- `radarEligible()`: verified, not suspended or restricted, has a college.
- Ineligible callers get `permission-denied`, and their stored position is deleted.
- Callers who haven't explicitly opted in (`radarVisible !== true`) get `{ nearby: [], optedIn: false }`, and nothing is stored. **Old app versions (which treat "unset" as visible) can't opt anyone in.**
- Results include only opted-in, eligible users of the **same college**.

**Client**
- `RadarPage.jsx`: off by default; turning it on needs a **consent step** (what is shared, the 50 m steps, that the exact location is never shown, and how to turn it off); ineligible users see "Verify your campus to use Radar" and a disabled switch.
- `radarService.js`: the campus list shows only opted-in, eligible, same-college users.
- `SettingsPage.jsx`: shows On/Off.
- New `src/radar/radarEligibility.js`.

### WS2 · Message requests

**`firestore.rules`**
- New `follows(a, b)` helper: a follow counts only if the record's fields match, so malformed legacy records prove nothing.
- New `directChatCreateOk()`:
  - an `accepted` chat requires a real follow in either direction;
  - otherwise the chat must be `pending` with `requestedBy == caller` and nothing counted yet;
  - for a recipient with `messagePrivacy: 'following'`, the recipient must follow the sender.
- Existing chats are unaffected.

### WS3 · Chat attachment URLs

**`firestore.rules`** (`messageAttachmentsOk`)
- `imageUrl` and `fileUrl` (voice messages use `fileUrl`) must be `chatMedia/{chatId}/{senderId}/<file>`, or the legacy Firebase Storage download URL of exactly that path, which old app versions write.
- `fileName` ≤ 200 characters, `mimeType` ≤ 100, `fileSize` a number.

**Renderer (`src/media/privateMedia.jsx`)**
- New `safePublicUrl()`: only `https:`, `blob:` and `data:` images.
- New `privateOnly` option on `usePrivateMediaUrl`, `resolvePrivateMedia`, `freshDownloadUrl` and `PrivateMedia`.
- `MessageBubble.jsx` (image, file, voice) and `ChatMediaModal.jsx` use `privateOnly`, so **messages already stored** with bad links render nothing.

### WS4 · Verified-college lock (decision D4)

**`firestore.rules`**
- While `verifiedCampus` is true, `collegeId` is frozen. The display name may only stay the same or equal `colleges/{id}.name`.
- A verified account with no college yet may set one, the verified college when known.
- `verifiedCollegeId` is server-only.
- `userProgress.collegeId` must equal the profile's.

**Server: `functions/functions/index.js`**
- `adminReviewVerificationRequest` (approve): records `verifiedCollegeId` from the reviewed request (or the profile for older requests). If the profile shows another college, it's set to the verified one with its canonical name.
- `adminSetUserVerification`: verifying records the profile's college; **resetting clears it**, which is how an Admin allows a real move.
- Admin authentication and device-bound sessions are unchanged.

**Client:** Edit Profile shows the college locked, with the support message.

### WS5 · Private communities (membership and role integrity only)

**`firestore.rules`**
- `memberCreateOk`: the ID is always `{communityId}_{uid}`. A membership can be created only:
  - by self-joining a non-private community as `member`;
  - as `owner`, in the same write that creates the community;
  - by an owner or admin approving a **pending request deleted in the same write**.
- `memberUpdateShapeOk`: the `uid` and `communityId` of a membership can't be rewritten, and only the community owner hands out `owner`.

### WS6 · XP, badges and counters (rules part; server-authoritative awarding is a later step)

**`firestore.rules`**
- **Own progress** (`ownProgressOk`):
  - XP only grows, ≤ 400 per write;
  - level never drops and rises at most one step per write, only together with XP;
  - streak stays, +1, or restarts. **The old rule refused restarts, so returning users' awards failed; that's fixed.**
- **Cross-user awards:** ≤ 10 XP, 5 points, ±5 reputation.
- **Badges:** clients can create only `campus_verified`, for a verified account (D9a).
- **`xpLog`:** your own log, or a small "received" entry in someone else's.
- **Follower counts:** `followersCount` changes only ±1 together with the caller's own follow record; owners can't set their own; `followingCount` changes ±1.
- **`membersCount`:** ±1 together with the caller's own membership; staff ±1.
- **Comment counters:** `commentsCount` and `replyCount` change ±1. Post and comment authors can no longer set counters through their edit branch.
- **`shareCount`:** frozen (D9b).
- **`communityDeleted`:** only the community's owner, only `true`.

**Client**
- `engagementService.incrementShareCount` is now a no-op (frozen).
- `badgeService.awardBadge` only attempts `campus_verified`.

### WS7 · Request validation

**`firestore.rules`**
- `verificationRequests`: exactly the two shapes the app writes. Always `pending` with no reviewer. `documentPath` must be under the caller's own `verificationDocuments/{uid}/{requestId}/`. `idCardUrl` must be the caller's own `studentIds/{uid}` URL. Text is bounded and the method is a known value.
- `collegeRequests`: exactly the add-a-college page's shape, with the caller as requester.
- Reports were already shape-checked (unchanged).

### WS8 · Security headers

**`vercel.json`**
- **Enforced:** `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy` (camera, microphone and geolocation for the app itself only; payment and usb off), HSTS, and `Cross-Origin-Opener-Policy: same-origin-allow-popups` (keeps the Google sign-in popup working).
- **CSP in `Report-Only` mode:**
  - no `'unsafe-inline'` scripts: the inline theme script is allowed by its SHA-256 hash, and a test keeps the hash in sync with `index.html`;
  - `object-src 'none'`, `frame-ancestors 'none'`, `base-uri 'self'`.

### WS9 · Profile-photo moderation (decisions D6a, D6b)

**Server: new `functions/functions/profilePhotoModeration.js`, wired in `index.js` as `moderateProfilePhoto`**
- Every new profile image is checked: Edit Profile photos, **onboarding photos**, and **selfie-based campus avatars**. There's **no verified-user bypass**.
- On SAFE, **the server writes the profile** (`avatar`/`avatarMode`, or `campusAvatarUrl`/`avatarMode`).
- BLOCK deletes the upload; REVIEW keeps it quarantined.
- **A missing `OPENAI_API_KEY` fails safely** with `failed-precondition` / `moderation-not-configured`, and the server log says exactly what to configure. Nothing is published.
- The quarantine path is checked against `..` tricks; the target must be `photo` or `campusAvatar`.
- Throttled to 10 calls an hour per user.

**`firestore.rules`**
- The owner can only keep or remove `avatar`/`photoURL`, or choose a built-in illustrated avatar for `campusAvatarUrl`. The rule accepts only a small URL-encoded SVG with no embedded or linked images, data, styles, scripts, links, animation or entities; verified against all 27 presets.
- New accounts start without an image.

**`storage.rules`:** `profileImages/` and `campusAvatars/` are **server-write only**. Clients upload only to the private `quarantine/profilePhotos/{uid}/`.

**Client**
- `ProfilePhotoEditor.jsx`: the verified fast path is removed and the editor no longer writes the profile; it shows clear messages when moderation isn't configured or the user is throttled.
- `CampusAvatarFlow.jsx`: the generated avatar goes through quarantine and moderation.
- `CreateProfilePage.jsx`: onboarding saves the profile without a photo, then has the photo moderated. **A failed or unavailable check never blocks onboarding.**
- `imageModeration.js`: new `target` parameter.

### WS10 · Server-side throttling (decision D8)

- New `functions/functions/rateLimit.js`: a fixed window per key in `rateLimits/{key}` (server-only), transactional, so concurrent calls can't slip past.
- **Limits:** `createGroupChat` 10 an hour; `addGroupMembers` 60 people an hour; `moderateProfilePhoto` 10 an hour.
- Existing throttles are unchanged: private media and Radar.

### WS11 · App Check, monitor-only (decision D8)

- No code change was needed: App Check was already monitor-only.
- `tests/phase4a-app-check.test.jsx` now guards that:
  - enforcement requires an explicit `APP_CHECK_ENFORCE=true`, and no `.env` in the repo sets it;
  - every user-facing callable uses the monitoring wrapper;
  - web App Check starts only with a site key and never in the Android app.
- **No keys, billing or enforcement were created.**

## 3. Files

**Modified (24)**
- **Rules and config:** `firestore.rules`, `storage.rules`, `vercel.json`
- **Functions:** `functions/functions/index.js`, `functions/functions/radar.js`, `functions/functions/groupChats.js`
- **Client pages:** `src/pages/RadarPage.jsx`, `src/pages/SettingsPage.jsx`, `src/pages/EditProfilePage.jsx`, `src/auth/pages/CreateProfilePage.jsx`
- **Client components and services:**
  - `src/radar/radarService.js`, `src/media/privateMedia.jsx`, `src/moderation/imageModeration.js`
  - `src/components/MessageBubble.jsx`, `src/components/ChatMediaModal.jsx`
  - `src/avatar/ProfilePhotoEditor.jsx`, `src/avatar/CampusAvatarFlow.jsx`
  - `src/firebase/engagementService.js`, `src/gamification/badgeService.js`
- **Existing tests updated** for intended behaviour changes:
  - `tests/polish.test.jsx` and `tests/radar-server.test.jsx` (Radar opt-in);
  - `tests/rules/radar-nearby.emulator.test.mjs` (opt-in fixtures);
  - `tests/rules/phase1-security.emulator.test.mjs` (accepted chat seeded with a follow; only rule-validatable badges);
  - `tests/storage/storage-rules.emulator.test.mjs` (no direct profile uploads; quarantine checks).

**New (19, plus this report)**
- **Functions:** `functions/functions/profilePhotoModeration.js`, `functions/functions/rateLimit.js`
- **Client:** `src/radar/radarEligibility.js`
- **Unit tests:** `tests/phase4a-radar-ui.test.jsx`, `tests/phase4a-attachment-render.test.jsx`, `tests/phase4a-security-headers.test.jsx`, `tests/phase4a-app-check.test.jsx`
- **Rules and Functions tests:**
  - `tests/rules/phase4a-helpers.mjs`
  - `tests/rules/phase4a-radar.emulator.test.mjs`
  - `tests/rules/phase4a-message-requests.emulator.test.mjs`
  - `tests/rules/phase4a-attachments.emulator.test.mjs`
  - `tests/rules/phase4a-college-lock.emulator.test.mjs`
  - `tests/rules/phase4a-verified-college-admin.emulator.test.mjs`
  - `tests/rules/phase4a-communities.emulator.test.mjs`
  - `tests/rules/phase4a-gamification.emulator.test.mjs`
  - `tests/rules/phase4a-request-shapes.emulator.test.mjs`
  - `tests/rules/phase4a-throttling.emulator.test.mjs`
  - `tests/rules/phase4a-photo-moderation.emulator.test.mjs`
- **Docs:** `docs/PHASE_4A_PLAN.md`, `docs/PHASE_4A_IMPLEMENTATION_REPORT.md`

## 4. Test and build results (all local; throwaway emulators only)

| Suite | Result |
|---|---|
| New tests on unfixed `db5b1b1` (before) | Rules + Functions **77 failed / 38 passed** (115). Unit **33 failed / 8 passed** (41). Storage: the new exploit test fails. |
| **Full unit suite** (after) | **491 / 491** (36 files; was 450) |
| **Full rules + Functions emulator suite** (after) | **665 / 666** (35 files; was 551). The one failure is `private-media` "rate limit per user per minute" timing out at 20 s under load. That code is unchanged; the file re-run alone passed **19/19 twice** (≈4.7 s). It's the same known flake seen at the Phase 1 checkpoint. |
| **Storage rules suite** (after) | **32 / 32** (was 30). The shared emulator temp folder it deletes was recreated afterwards. |
| Web production build / admin build | **Pass / Pass** (output in the scratchpad) |
| Shared E2E emulators | Not used and not modified (they were stopped when the previous session ended). No browser E2E was run in this phase. |

## 5. Compatibility, migration and deployment

**Deploy order (all need separate approval):**
1. Functions: `radarNearby`, `moderateProfilePhoto`, `createGroupChat`, `addGroupMembers`, `adminReviewVerificationRequest`, `adminSetUserVerification`.
2. Firestore rules (in the same coordinated release as Phase 1).
3. Web, then the new Android build.
4. Storage rules (release checklist §3.6).
5. `vercel.json` ships with the web build.

**No new indexes.**

**Old app versions** (production `main` web and the 24 Nov APK) were already incompatible with the Phase 1 rules. Phase 4A adds these limitations for them:

| What | Effect on old versions |
|---|---|
| Profile photos | Can't change photos (direct uploads and arbitrary URLs are refused) |
| Campus avatars (selfie-based) | Can't save them |
| Badges | Earn no badges except `campus_verified` |
| Share counts | Their share-count writes fail silently (already caught) |
| Radar | Shows "nobody nearby" until users opt in with the new version; the server protects everyone regardless |
| Verified students changing college | The write is refused |
| Accepted chats without a follow | Refused; the old client already decided this the same way, except with malformed legacy follow records |

**What keeps working on old versions:** follows, comments, joins, accepting requests and creating communities. Their transaction shapes match the new ±1 counter rules.

**Data:**
- No data is migrated or rewritten.
- Every existing user's Radar becomes off (approved decision 15); stored positions expire within 1 h.
- Existing verified users without `verifiedCollegeId` are locked to their current `collegeId` (no backfill needed).
- Counters and XP inflated in the past stay as they are until the planned recount (**dry run first, approval required**).

**Configuration still needed before moderation works in production:**
- the `OPENAI_API_KEY` secret: `firebase functions:secrets:set OPENAI_API_KEY`, then redeploy `moderateProfilePhoto` (owner action; billing on the OpenAI side);
- until then, new profile photos and campus avatars **can't be added** (by design, D6a). Removing a photo and choosing a built-in avatar still work.

**App Check, when you decide to proceed:**
- a reCAPTCHA Enterprise site key (`VITE_APPCHECK_RECAPTCHA_SITE_KEY`; billed above the free tier);
- Play Integrity plus the Android plugin (new dependency and APK);
- then monitor, and enforce only later. **Nothing was created.**

## 6. Remaining limitations and next steps

- **XP farming:** repeated small writes can still farm XP and levels slowly; levels can no longer be set at will. **Next:** server-authoritative XP, badges and counters (triggers) plus a recount script, dry run first.
- **Comment counters** can still be nudged ±1 per write. Same next step.
- **Direct-write throttling:** messages, follows, comments and reports aren't throttled. That needs callables or rules-based rate documents, which break old clients, so it comes after old clients are retired. Server-side throttling now covers the callables.
- **CSP is report-only.** Enforce after a clean Vercel preview soak. `img-src` still allows any `https:` source until existing external avatar hosts are known (read-only production check).
- **No live verification yet.** There was no live browser or E2E run of the new UI flows (Radar consent, college lock note, photo errors), no Android test and no real OpenAI call. Real-provider moderation is untested by design (no credentials).
- **D3 (members-only private community content)** is not implemented; it's prepared separately for its own review.
- **Onboarding photos:** if moderation is unavailable, the onboarding photo is skipped silently (the profile is saved); the user can add one from Edit Profile, which explains why it can't be added yet.


---

## 7. Batch 2 (27 November 2026): remaining Phase 4A work

Approved by the owner: **OpenAI moderation replaced by manual Admin review** (no API key, no paid service); server-authoritative gamification; D3 members-only private content; CSP review. Verdict and deployment sequence: `docs/PHASE_4A_FINAL_VERIFICATION.md`.

**This supersedes parts of §1–6.** Workstream 9 (OpenAI moderation, `profilePhotoModeration.js`), the interim XP rules of WS6, and the "D3 not implemented" limitation are all replaced by what follows.

### 7.1 Manual profile-photo review (replaces OpenAI)

**Server: `functions/functions/photoReview.js` (new), wired in `index.js`**
- **Student callables:** `submitProfilePhoto`, `cancelProfilePhotoSubmission`. `moderateProfilePhoto` is kept as a compatibility entry point: it submits for review and answers REVIEW, with no secrets.
- **Admin callables** (device-bound session): `adminListPhotoSubmissions`, `adminGetPhotoSubmissionPreview` (data-URL preview of the private copy), `adminReviewPhotoSubmission`. Reject needs a reason; every decision goes to the audit log.

**Integrity**
- **No image swapping:** the server keeps a private copy in `photoReviews/{uid}/{id}`, so the student can't swap the image after submitting.
- **One pending per target:** a new submission replaces (cancels) the pending one.
- **Safe approval:** it claims the submission in a transaction (no double approval, replay, approval after cancel or replace, or concurrent approvals), then publishes to `campusAvatars/` and writes the profile server-side.
- **Clean-up:** a rejected or cancelled image is deleted at once.

**Removed:** `moderation/openaiProvider.js`, `moderation/provider.js` and the Batch 1 `profilePhotoModeration.js`.

**Rules and index**
- `profilePhotoSubmissions` and `profilePhotoStatus` are server-written; students read only their own.
- Composite index `profilePhotoSubmissions(status, createdAt desc)`.

**Client**
- `imageModeration.js` is now a review service.
- New `PhotoReviewStatus.jsx`: the pending banner (with Cancel) and the rejection reason.
- Used by `EditProfilePage.jsx` (photo and campus avatar), `ProfilePhotoEditor.jsx`, `CampusAvatarFlow.jsx` and onboarding. Onboarding says photos are reviewed and never skips silently: if the submission fails, it explains and lets the student continue or retry.

**Admin**
- New `AdminProfilePhotosPage.jsx` (Pending, Approved, Rejected and Cancelled tabs, private preview, submitter context, Approve, and Reject with a required reason), registered in `AdminPage.jsx`, `AdminShell.jsx` and `AdminSidebar.jsx`.

**Tests**
- `tests/rules/phase4a-photo-review.emulator.test.mjs`: 19.
- `tests/phase4a-photo-review-ui.test.jsx`: 5.
- On the base: all fail. Now: all pass.

### 7.2 Server-authoritative XP, badges and counters

**Server: `functions/functions/gamification.js` (new) plus 9 Firestore triggers** (`gamifyOn*`: posts and likes, comments, follows, memberships, stories, saves, messages and shares, Lost & Found, users)
- **Idempotent awards:** each award has a deterministic xpLog id per event.
- **Server-enforced rules:** daily caps; streaks by calendar day (a missed day restarts at 1); levels; badges from server-kept counts; `verified_campus` on verification.
- **Counters recomputed** from the real records (`count()`): followers, following, comments, replies, members, and shares (server-only share markers, one per person per post).

**Rules:** `userProgress` (owner may only create an all-zero doc and set `collegeId`/`profileCompletionPct`), `xpLog` and `userBadges` are server-only. Old ±1 counter shapes stay accepted, and the server corrects them.

**Client:** `awardXP` and client badge awarding are no-ops (callers already tolerate it).

**Tools**
- `functions/scripts/recount-gamification.cjs`: **read-only** audit (no write mode).
- A config-parity test keeps the server rules identical to `src/gamification/config.js`.

**Tests:** `tests/rules/phase4a-gamification.emulator.test.mjs` (20, rewritten) and `tests/phase4a-gamification-config.test.jsx` (3).

**Correction to Batch 1:** the verification badge id is `verified_campus`. The interim client allowance for "campus_verified" matched no real badge.

### 7.3 D3: members-only private-community content

**Rules**
- Posts in private communities are `visibility: 'members'`; only members and staff read them, their comments, their poll votes and the community's announcements.
- Posting into a private community requires membership and `members` visibility.

**Pre-existing bug fixed:** the community feed query had no visibility filter, so the previous rules refused it (verified in the emulator). It now filters by visibility, with two new composite indexes.

**Media:** private-community photos go to `communityMedia/{communityId}/{uid}/…`:
- Storage rule: member or staff upload only, and no direct reads;
- `getPrivateMediaUrls` authorizes members and staff, and `mediaProxy` covers the path;
- download tokens are stripped;
- `PostCard` resolves the paths.

**Notifications:** post and comment mentions skip non-members.

**Legacy posts:** `functions/scripts/backfill-private-community-posts.cjs`, dry run by default; `--execute --confirm` only with approval.

**Tests:** `tests/rules/phase4a-private-communities.emulator.test.mjs` (25), plus the Storage suite (communityMedia).

### 7.4 CSP

**Kept report-only**, tightened to exact origins (no broad wildcards, no bare `https:`) and guarded by tests. The unresolved origins and required preview checks are in `PHASE_4A_FINAL_VERIFICATION.md` §4.

### 7.5 Files in Batch 2

**New**
- **Functions:** `functions/functions/photoReview.js`, `functions/functions/gamification.js`
- **Scripts:** `functions/scripts/recount-gamification.cjs`, `functions/scripts/backfill-private-community-posts.cjs`
- **App:** `src/admin/pages/AdminProfilePhotosPage.jsx`, `src/avatar/PhotoReviewStatus.jsx`
- **Tests:** `tests/rules/phase4a-photo-review.emulator.test.mjs`, `tests/rules/phase4a-private-communities.emulator.test.mjs`, `tests/phase4a-photo-review-ui.test.jsx`, `tests/phase4a-gamification-config.test.jsx`
- **Docs:** `docs/PHASE_4A_FINAL_VERIFICATION.md`

**Deleted:** `functions/functions/moderation/openaiProvider.js`, `functions/functions/moderation/provider.js`, `functions/functions/profilePhotoModeration.js`, `tests/rules/phase4a-photo-moderation.emulator.test.mjs`

**Modified**
- **Rules and config:** `firestore.rules`, `firestore.indexes.json`, `storage.rules`, `vercel.json`
- **Functions:** `functions/functions/index.js`, `privateMedia.js`, `privateMediaTokens.js`, `notifications/triggers.js`
- **App:**
  - `src/moderation/imageModeration.js`, `src/avatar/ProfilePhotoEditor.jsx`, `src/avatar/CampusAvatarFlow.jsx`
  - `src/auth/pages/CreateProfilePage.jsx`, `src/pages/EditProfilePage.jsx`
  - `src/pages/AdminPage.jsx`, `src/admin/components/AdminShell.jsx`, `src/admin/components/AdminSidebar.jsx`
  - `src/gamification/xpService.js`, `src/gamification/badgeService.js`
  - `src/firebase/postService.js`, `src/firebase/communityService.js`, `src/pages/CreatePostPage.jsx`, `src/components/PostCard.jsx`, `src/media/privateMedia.jsx`
- **Tests:** `tests/rules/phase4a-gamification.emulator.test.mjs`, `tests/rules/phase4a-helpers.mjs`, `tests/rules/phase1-security.emulator.test.mjs`, `tests/storage/storage-rules.emulator.test.mjs`, `tests/functions-node22.test.jsx`, `tests/phase4a-security-headers.test.jsx`

### 7.6 Results after Batch 2

| Suite | Result |
|---|---|
| Rules + Functions emulator | **698/698** |
| Unit | **500/501** (one Admin Users timeout under full load; passes alone) |
| Storage | **33/33** |
| Web and Admin builds | **Pass** |
