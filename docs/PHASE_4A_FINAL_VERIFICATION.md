# Phase 4A: final verification

| | |
|---|---|
| **Date** | 27 November 2026 |
| **Workspace / branch** | `campinity-ui-restore`, `feature/premium-website`, base `db5b1b1` |
| **State** | All Phase 4A changes are **local and uncommitted**. Nothing staged, pushed, deployed or run against production. No OpenAI key, secret or billing configured. The original `campinity` folder (main `d75b360`) untouched. |
| **Scope verified** | Batch 1 (WS1–WS11, see `PHASE_4A_IMPLEMENTATION_REPORT.md` §1–6) and Batch 2: manual photo review (replaces OpenAI), server-authoritative gamification, members-only private-community content (D3), CSP review (§7 of the report) |

## Verdict: **PASS WITH CONDITIONS**

Every Phase 4A vulnerability has:
- a regression test that **fails on the unfixed base** and **passes now**;
- enforcement in Firestore rules, Storage rules or server functions, not just the UI.

Full suites and both production builds pass. The conditions are deployment-time steps and approvals, listed in §5. No code defect is known to be open.

## 1. Evidence

| Suite (all local, throwaway emulators only) | Result |
|---|---|
| New Phase 4A rules + Functions tests on the **unfixed base** | Batch 1: 77 failed / 38 passed (115). Batch 2: 37 failed / 7 passed. The new gamification suite can't load on the base at all (no server module). The passes are legitimate-flow controls. |
| New Phase 4A unit tests on the unfixed base | Batch 1: 33 failed / 8 passed. Batch 2: all 7 + 2 files fail. |
| **Full rules + Functions emulator suite (now)** | **698 / 698** (36 files). Three Phase 1 controls that encoded client-side awarding now assert the server-only behaviour. |
| **Full unit suite (now)** | **500 / 501**. The one failure is `admin-control-ui` › Users › suspend, a timeout at 5 s under full-suite load. It passes alone (0.8–2.4 s); the page and test are unchanged by Phase 4A. |
| **Storage rules suite (now)** | **33 / 33** (the shared emulator temp folder was recreated afterwards) |
| **Web / Admin production builds** | **Pass / Pass**. The Admin bundle contains the new photo review queue. |
| OpenAI | **No** reference to `openaiProvider`, `OPENAI_API_KEY` or the OpenAI API anywhere in Functions or the app. `moderateProfilePhoto` declares no secrets (asserted by a test). |
| Not run | Live browser/E2E (the shared E2E emulators are stopped and must not be reset), Android, production, a real Vercel preview |

## 2. Security review (code inspected, not just tests)

### Photo review callables

**Admin callables** (`adminListPhotoSubmissions`, `adminGetPhotoSubmissionPreview`, `adminReviewPhotoSubmission`):
- each calls `requireValidAdminSession` first (device-bound session + signed proof, unchanged);
- refusal without a valid session is tested;
- Admin identity in the audit log comes from the session, never from the client.

**Student callables:**
- **`submitProfilePhoto` / `cancelProfilePhotoSubmission`:**
  - the uid always comes from auth;
  - the quarantine path must be the caller's own, with no `..` and no nesting;
  - only images ≤ 10 MB;
  - throttled to 10 an hour.
- **`moderateProfilePhoto`:** a compatibility alias that only *submits for review*.

**Integrity**
- **No image swapping:** the server copies the upload into `photoReviews/{uid}/{id}` (no client access), so a student can't change the image after submitting.
- **No replays, double approvals or races:** approval claims the submission in a transaction (pending → reviewing, with a claim id). The publish step re-checks the claim. A crashed claim is released after 2 minutes. Cancel can't race a claim.
- **No client trust:** status, final URL and Admin identity are never accepted from the client; Firestore rules forbid client writes to `profilePhotoSubmissions` and `profilePhotoStatus`, and students read only their own.

### Gamification
- **Server-only:** clients can't write XP/level/streak/points/badges/xpLog (rules).
- **Idempotent awards:** each award has a deterministic xpLog id per event, inside the progress transaction. Duplicate or retried triggers, and unlike + relike, award once (tested).
- **Caps and streaks:** daily caps are enforced server-side; streaks restart at 1 after a missed day (tested). The interim rule that blocked returning users' awards is gone.
- **Counters recomputed** from the real records on every relevant event, so a forged value is corrected at the next event (tested). Old ±1 client shapes stay allowed for compatibility.

### Private communities (D3)
- **Rules:** posts, comments, poll votes and announcements are gated by membership or staff role.
- **Feeds:** queries carry a visibility filter, which also fixes the community feed query the previous rules refused outright.
- **Media:** new private-community photos are private media (`communityMedia/…`), with server authorization in `getPrivateMediaUrls`, a Storage rule for member/staff uploads only, and token stripping.
- **Notifications:** mention notifications skip non-members.
- **Search and home feeds:** they query `visibility == 'public'`, so members-only posts are never included.

### CSP
**Report-only (not enforced).** See §4.

## 3. Old app versions (production `main` web, 24 Nov APK)

| Area | Old version behaviour after deploy |
|---|---|
| Profile photo (old editor path) | Calls `moderateProfilePhoto` → the photo is **submitted for review**, and the app shows "under review" (graceful) |
| Verified "fast path", selfie campus avatar, onboarding photo (direct public uploads) | **Refused** (Storage rules); the app shows an upload error. A new build is needed. |
| XP / badges | Old client writes are refused **silently** (all calls already catch errors); the **server awards** them anyway |
| Follow / comment / join / accept / create community | **Still work** (±1 counter shapes accepted; server recounts) |
| Posting into a **private** community | **Refused** (old clients write `visibility: public`); a new build is needed |
| Community feeds | Old query was already refused by the current rules; new build required |
| Earlier Phase 4A items | As in `PHASE_4A_IMPLEMENTATION_REPORT.md` §5 (groups, Radar, college lock, …) |

**Minimum coordinated release:** functions → rules → web → new Android and Admin builds, together. That was already required since Phase 1.

## 4. CSP enforcement decision: **kept report-only**

The **evidence isn't sufficient** to enforce. The policy was never deployed, so there are no violation reports; no preview soak has run; and the production data's avatar hosts are unknown.

**Done this pass:** the report-only policy now names **exact origins**, so a preview soak validates exactly what would be enforced (a test guards it). It has no `https:`, `*.googleapis.com`, `*.cloudfunctions.net` or `*.run.app`:
- **Functions:** only `https://us-central1-campinity-app.cloudfunctions.net`;
- **Firebase:** `firestore`, `identitytoolkit`, `securetoken`, `firebasestorage`, `firebaseinstallations` and `content-firebaseappcheck` `.googleapis.com`;
- **Google sign-in:** `apis.google.com`, plus the auth-domain iframe `campinity-app.firebaseapp.com`;
- **reCAPTCHA** (for App Check);
- **Google Fonts.**

**Unresolved, each must be confirmed before enforcing:**
1. **The production auth domain.** If `VITE_FIREBASE_AUTH_DOMAIN` isn't `campinity-app.firebaseapp.com`, Google sign-in's iframe is blocked.
2. **Avatars and images on outside hosts in existing data** (legacy `avatar`/`photoURL`, Marketplace or notice images). `img-src` no longer allows arbitrary `https:`. A read-only production check (approval) or the preview soak's console will list them.
3. **Signed-URL host:** `storage.googleapis.com` is included; confirm when the signing IAM grant is decided.
4. **No report endpoint.** Violations appear only in the browser console during the soak (no collector, to avoid a new service).
5. **The Android app** (Capacitor) doesn't get Vercel headers; a meta-tag CSP is a later decision.

**Required checks on a Vercel preview with the report-only header:**
- sign-up/login (email and the Google popup);
- feed and post images;
- chat photos, files and voice; stories;
- calls (WebRTC isn't CSP-governed, but check signalling);
- Radar; Marketplace; the Admin panel; fonts;
- **zero console violations.**

Only then switch `Content-Security-Policy-Report-Only` to `Content-Security-Policy`.

## 5. Deployment sequence (each step needs separate approval)

1. **Indexes** (`firebase deploy --only firestore:indexes`). Wait for **Enabled**: `devices.fcmToken` (Phase 3), `profilePhotoSubmissions(status, createdAt)`, `posts(communityId, visibility, createdAt)`, `posts(communityId, channelId, visibility, createdAt)`, and the Marketplace indexes.
2. **Functions, before the rules.** These are the new and changed functions:
   - **Photo review:** `submitProfilePhoto`, `cancelProfilePhotoSubmission`, `adminListPhotoSubmissions`, `adminGetPhotoSubmissionPreview`, `adminReviewPhotoSubmission`, and `moderateProfilePhoto` (now needs **no secret**; drop any `OPENAI_API_KEY` binding);
   - **Gamification:** `gamifyOnPostWritten`, `gamifyOnCommentWritten`, `gamifyOnFollowWritten`, `gamifyOnMemberWritten`, `gamifyOnStoryCreated`, `gamifyOnSaveCreated`, `gamifyOnMessageCreated`, `gamifyOnLostFoundWritten`, `gamifyOnUserWritten`;
   - **Private media for D3:** `getPrivateMediaUrls`, `mediaProxy`;
   - **Mention filtering:** `notifyOnPostWrite`, `notifyOnCommentWrite`;
   - **Batch 1:** `radarNearby`, `createGroupChat`, `addGroupMembers`, `adminReviewVerificationRequest`, `adminSetUserVerification`;
   - **Phases 1 and 3:** their functions too.

   **Why first:**
   - the rules stop client awarding, so the gamification triggers must already be live;
   - the rules and Storage stop client photo publishing, so the review functions must be live;
   - the rules refuse client group creation, so the group callables must be live.
3. **Private-community backfill** (`functions/scripts/backfill-private-community-posts.cjs`): dry run first, `--execute --confirm` only with approval. It changes **only** `visibility` (public → members) on posts in private communities. Run it before or right after the rules so older private posts stop being public.
4. **Firestore rules.**
5. **Web** (Vercel, including `vercel.json` headers), the **Admin app**, then the **Android** build from the same commit.
6. **Storage rules** + `onPrivateMediaFinalized` (strips tokens for `communityMedia/` too), after the new app builds are in testers' hands.
7. **Gamification recount:** `functions/scripts/recount-gamification.cjs` is **read-only** (no write mode). Review its report. **Any correction is a separate, explicitly approved write.**
8. **CSP:** soak the preview (§4), then enforce.

## 6. Remaining limitations and risks

- **No live checks yet:** browser/E2E checks of the new UI (photo review queue, pending/rejected banners, Radar consent, members-only feeds), an Android test and a production smoke test haven't been run. E2E needs the shared emulators restarted and reseeded (they are stopped; not reset by this phase).
- **Legacy private-community content:**
  - **posts:** public until the approved backfill runs;
  - **their images:** existing ones stay at public-link locations (only new photos are private media);
  - **public announcements:** stored in public communities, unaffected.
- **Photo review:**
  - **Old app versions** can't change photos on the direct-upload paths.
  - **Retention:** rejected and cancelled images are deleted immediately; approved review copies are deleted after publishing. A pending submission the Admin never reviews stays private indefinitely; there's no automatic expiry yet.
  - **No notification** is sent to the student on a decision; the status shows in Edit Profile.
- **Gamification:**
  - **`daily_login` XP** has no server event and isn't awarded any more.
  - **Counters** self-correct at the next real event, not instantly.
  - **Existing inflated values** stay until an approved correction.
- **Direct-write throttling** (messages, follows, comments, reports) remains for after old clients retire.
- **Unit-suite timing flake:** the Admin Users test can time out under full-suite load.
