# Phase 2C: final release readiness and deployment audit

**Date:** 2026-11-29.

**Scope:** an audit and documentation pass only. No deploy, no Firebase / Play / IAM change, no production data touched, no commit.

**Method:**

- each claim in the release documents was checked against the code and config on `feature/premium-website`;
- the static checks were scripted (described in §9);
- the test and build results are in §8.

"Verified" means checked in this repository. "Unverified" means it depends on the live production project, which this phase did not read.

> **Phase 2D update (2026-11-29):** F3, F5, F6, F8 and F10 are fixed locally (not deployed); F16 was found (close-friends rules); a first-run notification flood was fixed. See `PHASE_2D_SECURITY_FIXES.md`. The function counts below are now **118 of 125** (step 5c).

## 1. Executive verdict: **NOT READY**

**For production deployment today: NOT READY.**

**The code is ready:**

- all suites and builds are green;
- the Admin authorization holds;
- the destructive tools are gated;
- crash reporting, backups, App Check, CSP and the retention sweeps are confirmed off.

**What blocks deployment is category A (§6),** which is mostly owner actions, plus a few verifications and documentation gaps this audit found and corrected:

1. A read-only production inventory hasn't been taken:
   - indexes;
   - the deployed functions;
   - the rules history;
   - database and bucket regions;
   - whether the Admin password record exists.

   Several runbook steps depend on what it shows.
2. Three queries, live on `main` since July–September 2026, have **no index in `firestore.indexes.json`** (F3). Either production has hand-made indexes (which the index deploy must not delete), or those features fail in production today.
3. The runbook missed steps; they're now added to `DEPLOYMENT_RUNBOOK.md` and to §3 below:
   - the **private-community post backfill**, a privacy step;
   - **Admin first-device enrollment**, plus the Admin web outage window;
   - the read-only **gamification recount**;
   - the fact that the web deploy **enforces six security headers**, not only the report-only CSP.
4. **No upload key exists yet.** Old Android builds break against the new rules, so the signed Android build must be ready **before** the backend window opens.
5. **Owner confirmations are needed for:**
   - the cleanups that become active the moment `scheduledRetentionCleanup` deploys (F10);
   - the HSTS policy (F9).

**Verdict once category A is done: READY FOR CONTROLLED DEPLOYMENT,** meaning internal testers and the owner's test accounts. **Public launch also needs category B** (§6): the legal decisions, publishing the policies, backups, and the Play declarations.

## 2. Verified repository state

| Check | Result |
|---|---|
| Branch | `feature/premium-website` |
| HEAD | `115c32674c646a969b038d357c19ed0e77150eba`, the Phase 2B commit, identical to `origin/feature/premium-website` |
| Working tree at start | Clean (0 changes) |
| `main` | `d75b360`; not switched to or modified (only read with `git show main:…` for comparisons) |
| Original `campinity` worktree | Not touched |
| Firebase project files | `.firebaserc` default project = **`campinity-app`** (F5). `firebase.json`: Firestore rules + indexes, Storage rules, Functions source `functions/functions`; no hosting, no predeploy hooks |
| Functions | 125 exports (`main`: 39). Of the functions on `main`, exactly 3 are gone: `sendPushForNotification`, `createCallPushNotification`, `createGroupCallPushNotifications` (replaced) |
| Functions runtime | Node **22** (`main`: Node 20). Redeployed functions change runtime; `tests/functions-node22.test.jsx` checks the crypto output is identical |
| Secrets required by the deploy plan | **None.** Only the excluded functions declare secrets: `RESEND_API_KEY` (custom email verification), `CLOUDFLARE_TURN_*` (`getTurnCredentials`) |
| Functions env | No `functions/functions/.env*` file exists. So `APP_CHECK_ENFORCE` is off, and `STORAGE_TRIGGER_REGION` defaults to `us-central1` |

## 3. Deployment dependency map (exact order)

**Legend:** *Approval* = needs the owner's explicit, separate approval at that moment. Every step that touches production needs one.

**Always pass `--project campinity-app` explicitly** (F5). Never run a bare `firebase deploy`.

| # | What must happen | Why | Depends on | Wrong order breaks… | Verify success | Approval |
|---|---|---|---|---|---|---|
| P0 | **Read-only production inventory** (§4.1) | Several steps depend on the live state: indexes made by hand, functions deployed outside `main`, the bucket region, whether the Admin password exists | — | Decisions made on assumptions: an index deletion, a wrong Storage trigger region, a locked-out Admin | Inventory saved in the release notes | **Yes** (production read) |
| P1 | **Rollback point:** Firestore export + **delete protection** (`BACKUP_RECOVERY_PLAN.md` #1, #5) | No backups exist (unverified: last checked 2026-11-21) | P0 | Without it a bad rules, backfill or migration step can't be undone | `gcloud firestore operations list` shows the export done; `databases describe` shows delete protection | **Yes** |
| P2 | **Signed main-app bundle ready** (upload key, Play app, Play App Signing, versionCode > current), built from the release commit | The new rules break old Android builds (group creation, cross-user XP writes, profile-photo publishing). The new build must ship **together with** steps 5–8 | Owner's upload key (`ANDROID_RELEASE_SIGNING.md`) | Android users stuck on a broken app during the gap | `keytool -printcert -jarfile` shows the upload certificate; internal-testing install works | **Yes** (key + Play) |
| P3 | **IAM:** Firebase Rules Firestore Service Agent | `storage.rules` reads Firestore (10 `firestore.get/exists` calls) | — | Step 9: chat, community and photo uploads **refused** | IAM console shows the role | **Yes** |
| 1 | **Indexes:** `firebase deploy --only firestore:indexes --project campinity-app`; answer **No** to deleting indexes missing from the file; wait for *Enabled* | New queries: photo-review queue `profilePhotoSubmissions(status, createdAt↓)`, Marketplace (26), CG `devices.fcmToken` (for `onDeviceTokenWritten`), CG `achievementSubmissions(status, submittedAt↓)`, `noticeGroups`, `notices`, … | P0 (resolve F3 first) | Functions and screens fail with FAILED_PRECONDITION; answering "Yes" can delete hand-made production indexes | Console → Indexes: all *Enabled*; nothing deleted | **Yes** |
| 2 | **Functions:** the generated command from `node scripts/release/preflight.mjs` (119 of 125) | Server-side replacements of client writes the new rules refuse: group callables, photo review, gamification, the notifications engine, account deletion, private media, legal holds | 1 | Rules before Functions: group creation, picture changes and XP break; notifications stop | `firebase functions:list` shows the 119; each Firestore trigger's Eventarc region is **asia-south1**; no errors in the logs | **Yes** |
| 2a | **Delete the 3 replaced triggers:** `firebase functions:delete sendPushForNotification createCallPushNotification createGroupCallPushNotifications --region us-central1 --project campinity-app` | Otherwise every notification and call is pushed **twice** (old + new engine) | 2 | Delete before 2: no pushes at all for the gap | `functions:list` no longer shows them | **Yes** |
| 2b | **Admin first-device enrollment** (`admin-app/README.md`): `node functions/scripts/admin-device-owner.cjs create-code --project=campinity-app --email=<owner> --confirm=campinity-app`, then enroll the Admin device | The device-auth functions go live at step 2. **The current Admin web panel stops working** until the new web build (step 5) is deployed and that browser is enrolled | 2; the Admin password record exists (P0) | No Admin access to the moderation queues during the window | `admin-device-owner.cjs list` shows the device; Admin unlock works | **Yes** (production write) |
| 3 | **Marketplace backfill:** dry run → review → `--execute --confirm=campinity-app` | Legacy listings lack `status/sellerType/images/searchTokens`: they vanish from the new queries, and the new rules refuse edits to them | 2 (each write fires `onMarketplaceListingWritten`) | Before 2: listings aren't screened. After 4 without it: legacy listings vanish and can't be edited | Second dry run reports 0 remaining | **Yes** (data write) |
| 3b | **Private-community post backfill:** `node functions/scripts/backfill-private-community-posts.cjs --project=campinity-app` (dry run) → review → `--execute --confirm=campinity-app` | Posts made before Phase 4A in private communities still carry `visibility: 'public'`, so **every signed-in user can read them and they show in public feeds.** It only changes `public → members` | 2 | Skipped: **a privacy leak of private-community posts persists** | Second dry run reports 0 | **Yes** (data write) |
| 4 | **Firestore rules:** `firebase deploy --only firestore:rules --project campinity-app` | Phase 1/3/4A protections (see `RELEASE_CHECKLIST.md` §3.4) | 2, 3, 3b; run **back-to-back** with 5 | Old web or Android clients break; with 2a done but 4 late, notifications appear twice | Rules suite already green (770); smoke test (§5) | **Yes** |
| 5 | **Production web** (merge → Vercel), same day as 2–4. **Also starts enforcing 6 security headers** (F9; CSP stays report-only) | The old web build is incompatible with the new rules | 4; Vercel env vars set (§4.2) | Gap between 4 and 5: sign-up, story likes, notifications and group creation break on web | `/`, `/login`, `/legal/*` load; response headers as in `vercel.json`; Google sign-in popup works (COOP) | **Yes** |
| 6 | **Main Android bundle** → Play **internal testing** (the P2 build) | Same commit as the backend | 4, 5 | Old APK against the new rules | Install from Play; login, chat, upload, call | **Yes** (Play upload) |
| 7 | **Admin app:** register `com.campinity.admin` in Firebase → put `google-services.json` in place → build `bundleRelease` → upload to the **private testing track** → enroll the Play install as a new device | Admin push needs FCM (the config is compiled into the build); private-track decision (`play-store/ADMIN_APP_PRIVATE_TRACK.md`) | 2b; Admin upload key | Built before registration: no Admin push (rebuild needed) | Admin push arrives; Play install enrolled | **Yes** (registration + Play) |
| 7a | **Fingerprints:** add the Play app-signing and upload SHA-1/SHA-256 for both apps in Firebase | App Check (Play Integrity) and any future Android Google sign-in. **Not** needed for FCM | 6, 7 (the Play app-signing certificate exists only after Play App Signing is set up) | Later App Check enforcement locks the apps out | Firebase → Project settings lists them | **Yes** |
| 8 | **Storage rules + token stripping:** `firebase deploy --only storage --project campinity-app`, then `firebase deploy --only functions:onPrivateMediaFinalized --project campinity-app`. **First** confirm the bucket region; if it's not `us-central1`, create `functions/functions/.env.campinity-app` with `STORAGE_TRIGGER_REGION=<region>` | Size and type caps, membership checks, review-only pictures, private media | P3, 6 (testers on the new build), 2 | Before testers update: old builds can't upload or show media. Wrong trigger region: the deploy fails | Upload one chat photo: no `firebaseStorageDownloadTokens`, still visible; one upload of each kind works | **Yes** |
| 9 | **Revoke old permanent links:** `revoke-media-tokens.cjs` dry run → `--execute --confirm` | Old public download links keep working until revoked | 8; testers on the new build | **Irreversible**: old builds stop loading private media | Dry run reports 0 | **Yes** (irreversible) |
| 10 | **Email migration** (`EMAIL_MIGRATION_PLAN.md`): dry run → export → copy → remove | Removes the public email from profiles | 5 | Before 5: the old web build still reads the old field | Dry-run counts 0 | **Yes** (data write) |
| 11 | **Gamification recount** (`recount-gamification.cjs`; **read-only**, refuses `--execute`) → review; any correction is a separate approved write | Checks the counters after server-authoritative XP | 2, 4 | — (read-only) | Report reviewed | **Yes** (production read) |
| 12 | **Post-deploy verification** (§5) | — | 1–11 | — | Checklist signed off | — |
| L1 | **Backups:** PITR + daily schedule + Storage soft delete; publish the backups paragraph at the same time | Recovery | P1 | — | `backups schedules list`; first backup next day; restore drill | **Yes** |
| L2 | **Crash reporting:** publish the Privacy paragraph → deploy `reportClientError` → build with `VITE_CRASH_REPORTING=on` (+ Crashlytics Gradle flags) | Decided yes; off until then | 5, 6; Privacy text published first | Collection before the policy text is published | Test error arrives scrubbed | **Yes** |
| L3 | **App Check:** register providers (web reCAPTCHA Enterprise; Android needs the **native Play Integrity plugin, not built yet**) → monitor → enforce one product at a time | Abuse protection | 7a; Android plugin + release | Enforcing before every client sends tokens: **lock-out** of Android and preview | Console verified-request ratio | **Yes** |
| L4 | **CSP enforce:** `Content-Security-Policy-Report-Only` → `Content-Security-Policy` after a clean soak | XSS hardening | 5 + soak | Broken scripts, fonts or calls | No violations; smoke test | **Yes** |
| L5 | **Retention sweeps** (photo-review records 90 days, verification documents 180 days): wire into the scheduled job | Data minimisation | **Legal approval** (C1/C2), legal holds deployed (step 2), D9 decided | Deleting what must be kept | Dry-run report reviewed first | **Yes** + lawyer |

**The cleanups that go live with step 2** (`scheduledRetentionCleanup`, hourly; F10):

- expired stories, 7 days after expiry, with their media;
- Radar locations, 1 hour after the last update;
- quarantined uploads, 7 days;
- **moderation evidence, 180 days after capture, unless on legal hold;**
- unanswered call "rings" older than 2 minutes.

None of them touches photo-review records, verification documents or achievement certificates.

## 4. Pre-deployment checks

### 4.1 Read-only production inventory (needs approval; reads only)

- [ ] `firebase firestore:indexes --project campinity-app > prod-indexes.json`. Compare with `firestore.indexes.json` and resolve F3.
- [ ] `firebase functions:list --project campinity-app`. Note anything deployed that isn't on `main` (e.g. whether `getTurnCredentials` or the email functions are live).
- [ ] Console → Firestore → Rules → history: the live rules equal `main`'s (`git show main:firestore.rules`), or note the difference.
- [ ] Console → Storage → bucket: **location** (sets `STORAGE_TRIGGER_REGION`), soft-delete policy.
- [ ] `gcloud firestore databases describe --database='(default)' --project=campinity-app`: location (expected asia-south1), PITR, delete protection.
- [ ] Firestore console: `adminSession/config` **exists** (the Admin password set). If not, the first Admin unlock runs the one-time password setup.
- [ ] Firebase Auth → Authorized domains include the production web domain.
- [ ] Cloud Scheduler job count (free tier: 3 jobs per billing account). `scheduledRetentionCleanup` adds 1.

### 4.2 Local and configuration checks

- [ ] `node scripts/release/preflight.mjs` → 0 FAIL (2 signing WARNs are expected only until the key exists).
- [ ] The test and build matrix (§8) is green on the release commit.
- [ ] Vercel production env:
  - `VITE_FIREBASE_*` set;
  - `VITE_SUPPORT_EMAIL` once decided;
  - **unset:** `VITE_USE_FIREBASE_EMULATORS`, `VITE_TURN_*`, `VITE_ENABLE_ADS_PROTOTYPE`, `VITE_APPCHECK_*`, `VITE_CRASH_REPORTING`.
- [ ] `git diff main -- firestore.rules storage.rules` reviewed.
- [ ] Signed main bundle ready (P2); Admin bundle ready after its registration (step 7).
- [ ] Release-day window agreed: steps 2 → 2a → 2b → 3 → 3b → 4 → 5 → 6 back-to-back.
- [ ] Owner confirmed F9 (the headers) and F10 (the cleanups that go live).
- [ ] Rollback table (§7) read; the P1 export finished.

## 5. Post-deployment verification

These use the owner's test accounts only. `RELEASE_CHECKLIST.md` §4 has the detailed FCM, account-isolation, Marketplace and Google-sign-in scripts; they still apply.

1. **Web and Android:** sign in; Home, profile and Messages load. On Android, no Google button; on the web, Google sign-in works.
2. **Pushes:**
   - like, DM and call pushes arrive **once** (duplicates mean step 2a was skipped);
   - quiet hours and per-type switches work.
3. **Groups:** creating a group and adding a member works; a direct client write is refused.
4. **Profile photo:**
   - submit → Admin queue → approve or reject;
   - community, club and group pictures the same way;
   - the Admin legal-hold panel shows the state; place and release a hold on a **test** record, and check the audit log shows both.
5. **Private community:** a non-member can no longer see its older posts (step 3b worked).
6. **Private media:** a chat photo URL is short-lived (`X-Goog-Signature` or `mediaProxy`).
7. **Account deletion:** with a throwaway account. `/legal/delete-account` loads publicly.
8. **Admin:**
   - unlock on the enrolled device;
   - every queue loads;
   - the audit log records actions;
   - Admin push arrives (after step 7).
9. **Logs:**
   - no `[notifications] … failed`;
   - `scheduledRetentionCleanup` runs hourly, and its JSON result shows no `error` parts;
   - no FAILED_PRECONDITION (missing-index) errors.
10. **Headers:** `curl -I https://<domain>/` shows the six headers, and CSP is still `-Report-Only`.

## 6. Blockers and unresolved decisions

Full legal detail: `LEGAL_DECISIONS_REGISTER.md`. Nothing has been answered on your behalf.

### A. Must resolve before ANY production deployment

| # | Item | Owner of the action |
|---|---|---|
| A1 | Read-only production inventory (§4.1) | You (approve) |
| A2 | Rollback point: export + delete protection (P1) | You |
| A3 | **F3:** confirm whether production has the 3 missing indexes. Either add them to `firestore.indexes.json` (proposed fix, separate change) or accept that those features stay as they are today | You → Tech |
| A4 | Main-app **upload key** + Play app + Play App Signing + signed bundle (P2), because the backend window needs the new Android build | You |
| A5 | Approve the **cleanups that activate with step 2** (F10), especially the 180-day moderation-evidence purge, which the Privacy draft already states but `RETENTION_MATRIX.md` didn't list as decided | You |
| A6 | Decide on **HSTS** (F9): ship `max-age=63072000; includeSubDomains` as-is, or start shorter (e.g. 1 day → 1 year) until the final domain is settled | You → Tech (one-line change if shorter) |
| A7 | Admin access plan for the window: `adminSession/config` exists; owner runs `create-code` (2b) | You |
| A8 | Vercel production env vars set as in §4.2 | You |
| A9 | Release-day IAM grant (P3) approved, or Storage rules (step 8) postponed | You |

### B. Must resolve before PUBLIC launch

| # | Item |
|---|---|
| B1 | Operator legal name and address; support/privacy contact email (`VITE_SUPPORT_EMAIL`); production domain (register A1–A4) |
| B2 | Governing law, courts/jurisdiction, grievance officer, minimum age and under-age handling, legal basis and user rights (B1–B6); lawyer review of both documents (B7–B8) |
| B3 | Appeals process (D1): none exists in the app. Notice period (D2). Terms-acceptance recording (D3, a schema and rules change) |
| B4 | Retention approvals: photo-review 90 days (C1), verification documents 180 days (C2), the other data types (C4–C5), log retention check (C6), partner-college duties (A6 in the register) |
| B5 | **C9:** whether certificate preservation overrides user-initiated deletion (§6.1) |
| B6 | **D9 (new):** whether a legal hold blocks user-initiated account deletion of held records (F6) |
| B7 | **D8:** who may request a Play upload-key reset if the owner is unavailable (§6.2) |
| B8 | Publish the Terms and the Privacy Policy, each marker only when its condition is met (register §E) |
| B9 | Backups enabled + restore drill (L1) |
| B10 | Play Console declarations for the main app (`play-store/PLAY_CONSOLE.md`: Data safety, content rating matching the minimum age, app access) |
| B11 | Admin app on its private track (step 7) and its declarations / app-access answer (`ADMIN_APP_PRIVATE_TRACK.md` step 6) |

### C. Can safely remain pending during controlled testing

| # | Item | Why it's safe |
|---|---|---|
| C1 | Retention sweeps (L5) | Not wired; preflight fails if they are |
| C2 | Crash-reporting activation (L2) | Off in every build; function excluded |
| C3 | App Check enforcement (L3); Android Play Integrity plugin | Enforcement off by default (`APP_CHECK_ENFORCE` unset) |
| C4 | CSP enforcement (L4) | Report-only |
| C5 | TURN (`getTurnCredentials`), custom email verification | Excluded from the deploy |
| C6 | F4, F7, F8, F11 code improvements | Latent or low-risk (§7 of this file lists the proposed fixes) |
| C7 | Admin private track (step 7) | The enrolled Admin web/device keeps working; only Admin push is missing |

### 6.1 C9: achievement certificates and user deletion (behaviour unchanged)

**Existing behaviour, verified in the code:**

- No automatic process deletes certificates:
  - no scheduled cleanup;
  - no draft sweep;
  - no Admin review step (rejection keeps the file);
  - no moderation path.
- Two **user-initiated** paths remain:
  - (a) `deleteMyAccount` (`accountDeletion.js`) deletes `achievementCertificates/{uid}/` and the `users/{uid}` sub-collections, including `achievementSubmissions` and `verifiedAchievements`;
  - (b) `storage.rules` lets the owner delete their own certificate file. No app screen offers it.

**Consequences of changing it** (for you and the lawyer; not changed here):

- **Keep certificates after account deletion:**
  - The Privacy Policy §7 promise ("every file you uploaded … achievement certificates" are deleted) would become false, and must be rewritten **before** the change ships.
  - Keeping identity-linked documents of a person who has left needs a lawful basis and a defined period, and likely conflicts with the user's erasure rights under DPDP Act 2023 / GDPR, unless a legal obligation or a dispute applies.
  - Technically: an exception in `accountDeletion.js`, a retention marker, and a later sweep.
- **Remove the owner's ability to delete their own file:**
  - users lose direct control over their documents;
  - low practical effect, since no screen offers it;
  - technically a one-line rules change.
- **Keep as-is (current):** consistent with the published deletion promise. Preservation then means "no automatic deletion", which is what the owner's 2026-11-29 decision requires.

### 6.2 D8: upload-key reset authority

**Decision needed:** who, other than the owner, may act on the Play Console account (and so request an upload-key reset) if the owner is unavailable. Options to consider: a named trusted person given a Play Console user role; a company process; or none, accepting that releases pause until the owner is back. **No person has been chosen or recorded here.**

### 6.3 Operational and Play Console decisions still open

- **D10:** HSTS policy (A6).
- **D11:** confirm the five live cleanups (A5).
- Admin app: how to answer Play's app-access questions; whether to turn off pre-launch reports.
- Whether to track `admin-app/android/app/google-services.json` in Git (like the main app's) or keep it local.
- Whether to remove the default `campinity-app` from `.firebaserc` (F5).
- A release-notes / incident-log location for deploy records and the restore-drill log.

## 7. Security and production-safety audit

| # | Check | Result | Evidence |
|---|---|---|---|
| S1 | Admin data operations need the device-bound session | **Pass** | Every `onAdminCall` that reads or changes data calls `requireValidAdminSession`, directly or in its module (`adminControl.js`, `notices.js`, `adminDevice.js`). That check needs the session token + a fresh device signature + the same Firebase uid + an active device. The pre-session endpoints (login, enroll, capabilities, logout, legacy passcode setup) grant nothing on their own: `verifyAdminPasscode` returns only `{ ok }` and never creates a session |
| S2 | No Admin credentials or secrets exposed | **Pass** | Tracked-file scan: no private keys, service-account JSON, `.env`, keystores, Resend/Stripe/GitHub/AWS tokens. One Google API key, in `android/app/google-services.json` (public client config, tracked on `main` too) |
| S3 | Release builds fail without signing | **Pass (run)** | `bundleRelease -m` refused for both apps: "release signing is not configured" |
| S4 | Nothing destructive against production by accident | **Pass, with F5** | Every data script needs `--project`; writes need `--execute` **and** `--confirm=<same project>`; `recount-gamification` has no write mode. Tests only use `demo-` projects. No npm deploy scripts or predeploy hooks. **But** `.firebaserc` defaults to production |
| S5 | Retention sweeps unscheduled, safe by default | **Pass** | Not referenced from `index.js` (preflight); dry run by default; exact confirm phrases |
| S6 | Legal holds respected | **Pass for the sweeps; gaps F6–F8** | Sweeps skip held records, including a hold placed mid-run (tested). Account deletion and review decisions don't consult holds (F6, F7). The evidence purge doesn't re-read the hold (F8) |
| S7 | Certificates preserved from automated cleanup | **Pass (tests)** | Unit source guard + emulator test running both sweeps for real |
| S8 | Backups / crash reporting not activated | **Pass** | Nothing enables them in code; crash flag absent from every env file; Crashlytics gated (preflight) |
| S9 | App Check / CSP not enforced | **Pass, with F9** | `APP_CHECK_ENFORCE` unset; the web client is off without a site key; CSP is report-only. Other headers **are** enforced at step 5 (F9) |
| S10 | No deploy script silently destructive | **Pass** | Only manual commands, in the runbook, with approvals |

### Findings (documentation fixed in this phase where it's only documentation; code changes proposed, not made)

| # | Severity | Finding | Action |
|---|---|---|---|
| F1 | **High** (privacy) | `DEPLOYMENT_RUNBOOK.md` omitted the **private-community post backfill** and the read-only gamification recount (both in the Phase 4A deploy notes) | **Doc fixed**: steps 3b and 11 |
| F2 | **High** (ops) | Runbook omitted **Admin first-device enrollment**, and that the old Admin web panel stops working between the Functions deploy and the web deploy | **Doc fixed**: step 2b |
| F3 | Medium | `firestore.indexes.json` (here and on `main`) has no index for: `announcements(collegeId ==, createdAt desc)` (`announcementService.js`), `communities(collegeId ==, membersCount desc)` (`communityService.js`), collection-group `closeFriends.uid` (`profileService.js` `getCloseFriendsOfMe`). Live on `main` since 2026-07/09. They're used by the **campus announcement banner**, the **college page's community list** and **close-friends stories** (`storyService.js`). `announcementService.js` says its index is "auto-creatable via the console link", so production probably has hand-made indexes, which an index deploy could delete if the prompt is answered "Yes". The emulator doesn't enforce indexes, so tests can't catch this | **Proposed fix:** check the production indexes (A3). Add the two composites + one field override to the file (separate change) |
| F4 | Low | `adminListEvidence` with `targetType` needs `moderationEvidence(targetType, createdAtMs desc)`, which isn't in the file. **No screen calls it today** | Proposed: add the index with the next index change |
| F5 | Medium | `.firebaserc` default project is `campinity-app`: a command without `--project` hits production | Procedural: always pass `--project` (runbook). Proposed: remove the default (separate decision) |
| F6 | Medium (legal) | `deleteMyAccount` deletes the user's `verificationRequests` **even when on legal hold**. Holds today protect only against the retention sweeps | **Decision D9** (B6). `LEGAL_HOLD_WORKFLOW.md` corrected to state the scope |
| F7 | Low–Medium | Approve, reject and cancel delete the **private review image** at decision time regardless of a hold. A hold protects the record (decision, reason), not that image | **Doc corrected.** Proposed (optional): skip that deletion while held |
| F8 | Low | Older evidence holds (`adminSetEvidenceHold`): no reason required, the audit entry isn't atomic with the change, and `cleanupExpired` doesn't re-read the hold before deleting | Proposed: align with `legalHolds.js` (reason + transaction + re-read) |
| F9 | Medium (decision) | The web deploy **enforces** X-Frame-Options DENY, HSTS 2 years `includeSubDomains`, Permissions-Policy, COOP, Referrer-Policy and nosniff (none on `main` today). The runbook only mentioned the CSP | **Doc fixed**; decision A6 |
| F10 | Medium (decision) | Deploying `scheduledRetentionCleanup` immediately runs 5 cleanups, including the **180-day moderation-evidence purge** and stale call rings. The runbook listed only some of them | **Doc fixed**; decision A5 |
| F11 | Low | Legacy passcode endpoints (`setAdminPasscode` overwrites `adminConfig/passcode` for any platform admin; `verifyAdminPasscode`; `checkAdminPasscodeExists`). The device-bound login doesn't use them, so they grant nothing, but they're dead attack surface | Proposed: remove in a later change (they're also on `main`) |
| F12 | Info | Functions runtime Node 20 → 22 | Covered by `functions-node22.test.jsx` |
| F13 | Info | `FINAL_LAUNCH_READINESS_REPORT.md` §6 step 2 says `firebase deploy --only functions` (bare): unsafe | **Doc fixed**: marked superseded |
| F14 | Info | `LEGAL_HOLD_WORKFLOW.md` said 19 tests (now 20). The runbook said "set `STORAGE_TRIGGER_REGION` in `.env.campinity-app`", but that file doesn't exist and must be created | **Doc fixed** |
| F15 | Info | Production-state claims are **unverified** (DB asia-south1, PITR off, bucket soft delete; last read 2026-11-21) | §4.1 inventory |

## 8. Rollback and recovery by category

| Category | Rollback | Limits |
|---|---|---|
| Indexes | Keep (additive). Never confirm deletion prompts | — |
| Functions | `firebase functions:delete <name> --region us-central1 --project campinity-app` for new ones; redeploy old versions by name from a scratch checkout of `main`. To restore the old push path: redeploy the 3 deleted triggers **and** roll back the rules | Group callables / token trigger only together with a rules rollback |
| Firestore / Storage rules | Console → Rules → history → previous → Publish | Immediate |
| Web | Vercel → previous deployment → Instant Rollback, **together with** the rules | Headers roll back with it. HSTS stays cached in browsers for its max-age |
| Android (main) | Play Console: halt the rollout; ship a fixed bundle with a higher versionCode | versionCode can't go down |
| Admin app | Halt the track; Admin keeps working via the web panel and other enrolled devices; revoke devices in Admin → Devices | — |
| Admin registration | Remove the Firebase Android app; delete the local `google-services.json` | Admin push stops |
| Marketplace / private-community backfills | The scripts log changed IDs; restore the fields from the log or the P1 export | Additive / single-field changes |
| Media-token revocation | **Not reversible** | Only after testers are on the new build |
| Email migration | Per `EMAIL_MIGRATION_PLAN.md` (export first) | — |
| Data | Restore from the P1 export, or PITR / backups once enabled, into a **new** database first | Storage files are only recoverable within soft delete |
| Backups / crash reporting / App Check / CSP | Each switches off independently (console or env flag + redeploy) | — |

## 9. Tests and checks

### Actually run (2026-11-29, on `115c326`; no test was changed, skipped or weakened)

| Command | Result |
|---|---|
| `cd tests && npx vitest run --config vitest.config.mjs` | **Run 1:** 741/743. 2 **timeouts** (5 s limit) in `admin-control-ui` and `android-device-fixes`, with the machine heavily loaded (suite took 248 s instead of ~80 s). Both files then passed 3/3 alone. **Run 2:** **743/743** (51 files, 80 s) |
| `node tests/rules/run-rules-tests.mjs` (Firestore rules + Functions, emulator) | **Run 1:** 769/770. 1 failure in `story-interactions` (the reaction-uniqueness check, a known shared-emulator flake). Passed 3/3 alone. **Run 2:** **770/770** (40 files) |
| `cd tests && node storage/run-storage-tests.mjs` | **34/34** |
| Web build `npx vite build` + `npx cap copy android` + `gradlew assembleDebug` (main) | Pass: `campinity-main-prod-debug-20261129-2157.apk` (not installed) |
| Admin build `npx vite build --config admin-app/vite.config.mjs` + Admin `assembleDebug` | Pass: `campinity-admin-prod-debug-20261129-2159.apk` (not installed) |
| `node scripts/release/preflight.mjs` | 11 PASS, **2 WARN** (no signing configured, expected), 0 FAIL; 119 of 125 functions in the plan |
| `gradlew bundleRelease -m` (both apps, no keys configured) | **Refused**: "Release signing check failed … release signing is not configured" |

The first-run flakes are recorded as a test-environment risk: under load, a few UI tests come close to the 5 s timeout. That's not an app defect, but worth a longer timeout in a separate change.

### Checked by inspection or static scripts (not executed against production)

- Admin session enforcement: a scripted scan of every export in `index.js`, then manual reading of each delegated module.
- Index coverage: a scripted extraction of multi-field queries from `functions/`, `src/` and `admin-app/src`, matched against `firestore.indexes.json`, plus a manual list of every server `orderBy`/inequality query. **Regex-based:** it can miss queries built dynamically.
- Function inventory vs `main`; secrets and env usage; scripts' write gates; `vercel.json` headers vs `main`; numbers stated in the Privacy draft vs the code (evidence 180 days, stories 7 days after expiry, Radar 1 hour, quarantine 7 days, crash reports 30/hour, stale rings 2 minutes): all match.
- **Not verifiable here:** the live production state (§4.1), Play Console requirements, Google's current IAM role contents and prices.

## 10. Must NOT happen yet

- Any `firebase deploy` (indexes, functions, rules, storage), or `functions:delete`.
- Vercel production deploy or PR merge.
- Firebase app registration; fingerprint changes.
- Creating signing keys; Play Console app creation, upload or rollout.
- IAM grants; enabling backups, PITR, Crashlytics, Error Reporting.
- App Check enforcement; CSP enforcement; changing the header policy.
- Marketplace / private-community backfills, token revocation, email migration, recount corrections.
- Wiring or scheduling the retention sweeps.
- Changing certificate deletion behaviour.
- Publishing the Terms or the Privacy Policy.
- Any production data change; any change to `main` or the original worktree.
- Committing or pushing this audit before the owner has reviewed it.
