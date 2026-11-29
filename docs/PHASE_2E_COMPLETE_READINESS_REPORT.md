# Phase 2E: complete pre-deployment readiness report

**Date:** 2026-11-29. **Branch:** `feature/premium-website`.

**Scope:** local code, configuration, tests and documentation only.

- Nothing was deployed, registered, uploaded or published.
- Production was neither read nor modified.
- No key was created; no cleanup, backfill or migration was run.
- The Android APK startup issue is **out of scope** (a separate task).

## 1. Executive verdict

| Question | Verdict |
|---|---|
| Is the **code** ready for a controlled deployment? | **Yes.** Every technically actionable finding is fixed and tested; no known open code defect blocks deployment |
| Can a **controlled deployment** (the owner's testers) start now? | **Not yet: blocked only on owner actions** (§12): credentials (upload key), production verification (the read-only inventory), and three owner decisions that gate specific steps (D10 HSTS before the web deploy, D11 before the cleanup step, D16 Admin password before the Functions deploy) |
| Is the project **ready for public launch**? | **No.** Legal blockers remain: operator details, governing law, minimum age, grievance officer, appeals, retention approvals, D9, and publishing the Terms and Privacy Policy. Plus backups with a restore drill, and the Play declarations |

## 2. Repository and commit state

| Check | Result |
|---|---|
| Branch / starting HEAD | `feature/premium-website` @ `991f7b8` (= `origin`), working tree clean at start |
| `main` | Untouched (only read with `git show main:…`) |
| Original `campinity` worktree | Untouched (its 135 uncommitted changes preserved) |
| Phase 2E commit | Reported in the final message after the push |

## 3. Every previous finding: final status

### Phase 2C / 2D findings

| # | Finding | Final status |
|---|---|---|
| F1 | Runbook missed the private-community backfill and the recount | **Fixed** (docs, 2C) |
| F2 | Runbook missed Admin enrollment and the web-panel outage window | **Fixed** (docs, 2C) |
| F3 | Three indexes missing from the file | **Fixed** (2D, file only; deploy pending) |
| F4 | `moderationEvidence(targetType, createdAtMs desc)` missing (latent) | **Fixed** (2E, additive) |
| F5 | `.firebaserc` defaulted to production | **Fixed** (2D) |
| F6 | Account deletion ignored legal holds | **Fixed** (2D); re-audited in 2E (§7); legal wording **D9** pending |
| F7 | Photo-review decisions deleted the review image despite a hold | **Fixed** (2E): approve / reject / Admin cancel / user withdraw / replace keep a held submission's image |
| F8 | Legacy evidence hold: no reason, non-atomic audit, purge race | **Fixed** (2D) |
| F9 | Web deploy enforces six headers incl. two-year HSTS `includeSubDomains` | **Owner decision D10** (analysis in `PHASE_2D_SECURITY_FIXES.md` §5; re-checked in 2E: only `campinity-app.vercel.app` in use); `vercel.json` unchanged |
| F10 | Cleanups would start on the Functions deploy; stale-call notification flood | **Fixed** (2D: step 5c + preview + silent close); confirmation **D11** |
| F11 | Legacy admin passcode endpoints (dead, overwritable) | **Fixed** (2E): removed from code; deleted from production after the deploy (generated command) |
| F12 | Node 20 → 22 | Covered by `functions-node22.test.jsx` |
| F13–F14 | Stale doc statements | **Fixed** (2C) |
| F15 | Production-state claims unverified | **Open: needs production verification** (§8, P0) |
| F16 | Close-friends query refused by the rules | **Fixed** (2E, §4); review with the rules deploy (**D15**) |

### `FINAL_LAUNCH_READINESS_REPORT.md` (P0/P1/P2)

| # | Item | Final status |
|---|---|---|
| P0-1 | Server/rules changes are local only | Deploy per §9 (approval) |
| P0-2 | Terms placeholders + legal review | Legal: register A/B (§7) |
| P0-3 | No release signing key | **Credentials** (owner creates the keys); config ready and enforced |
| P0-4 | No production smoke test | Post-deployment (§10) |
| P1-1 / P1-2 | No crash reporting / no backups | Prepared and off; activation L1 / L2 (approval) |
| P1-3 / P1-4 | App Check / CSP not enforced | Deferred (L3/L4); Android Play Integrity plugin not built |
| P1-5 | Admin app not registered | Owner action (step 13, private track) |
| P1-6 | Backfill + recount pending | Steps 6b and 13 of the runbook (approval) |
| P1-7 | Android API key unrestricted | Owner action after the fingerprints (§9 item 8) |
| P1-8 | Community covers not pre-approved | **Decided** (2026-11-29: no pre-approval; report → evidence-first takedown) |
| P1-9 | Photo-review retention | C1 (legal) |
| P2 | Admin versionCode fixed at 1 | **Fixed** (2E): Gradle property |
| P2 | R8 off; robots/sitemap; old community picture files; no audit entry when an entity picture is removed; unused imports; test-timeout flake under load | **Deferred, not blocking** (§12, "deferred") |

### `SECURITY_RISK_REGISTER.md`

R1–R13, R15–R44 are as recorded there. Refreshed in Phase 2E:

- R14 resolved;
- R24 re-audited;
- R44 config ready;
- new rows R45–R54 (§4).

## 4. New findings in Phase 2E (all fixed unless stated)

| ID | Severity | Finding | Fix | Tests |
|---|---|---|---|---|
| F16 | Medium (functionality) | Close-friends stories never reached friends. The collection-group query had no matching rule (**permission-denied, verified on the emulator**). A plain rule would also have let a blocked user learn they're still on the blocker's list, and the stories query lacked its composite index | Recursive **read-only** rule allowing only entries with `uid == caller`; create requires `{uid == friendUid, addedAt}` and no self-entry; new trigger `onBlockCreatedCloseFriends` removes the blocked user from the blocker's list; index `stories(userId, visibility, expiresAt)` | `tests/rules/phase2e-close-friends.emulator.test.mjs` (8): authorized; unauthorized; unfiltered; anonymous; removed; owner-only writes and shape; end-to-end stories query; blocks both ways; block trigger |
| S1 | **High** (privacy) | `xpLog` entries were readable by **every** signed-in user. Their ids/`dedupeKey` embed chat and message ids, followed users, saved/liked posts and joined communities, with timestamps | Owner-only read. Every client read is the user's own; the badge check returns early for others; public totals stay in `userProgress` | `phase2e-security` (S1) |
| S2 | Medium | A community admin could demote or delete the **owner's** membership | The owner's membership doc can only be changed by the owner; admins still manage everyone else; ownership transfer and mute unchanged | `phase2e-security` (S2) |
| S3 | Medium (privacy) | Storage `read` includes **list**: anyone signed in could list another user's `postImages/`, `products/`, `lostFound/`, avatars and community folders, exposing images of followers-only or private-community posts. **Verified on the emulator** | `get` stays signed-in; `list` owner-only (community folders: nobody). The app never lists; the server uses the Admin SDK | `tests/storage/phase2e-listing.test.mjs` (13) |
| S4 | Low | The draft verification sweep re-read records instead of claiming them | Claim transaction (`purgeStartedAtMs`); holds refused mid-purge; claim cleared afterwards | `phase2e-security` (S4) |
| S5 | Medium (if no password yet) | First-time Admin password setup: read-then-write, so two simultaneous first setups could overwrite each other | Create-only write. The "first caller sets it" design is unchanged; **decision D16** | `phase2e-security` (S5) |
| R49 | Low (reporting off) | Crash scrubbing missed Firebase uids (28 chars), Firestore auto-ids (20) and `documents/…` paths in SDK errors | Client and server scrubbers redact 20–31-char ids that mix letters and digits, and document paths; plain text unchanged | `tests/phase2e.test.jsx` |
| F11 | Low | (see §3) | Removed; the preflight now derives the **obsolete-functions delete command** from `main` (6: 3 push triggers + 3 passcode endpoints) | `phase2e.test.jsx`, `functions-node22.test.jsx` |
| D19 | Low | `npm audit --omit=dev`: app 6 (4 high through `@grpc/grpc-js` inside the Firebase JS SDK; not used in browser/WebView transport), functions 10 moderate | No change (npm's "fix" is a downgrade to Firebase 9); schedule an SDK upgrade | — |
| D17 | Design | Community admins can manage other admins | Unchanged; owner to confirm | — |

**Leakage check for F16:**

- A closeFriends entry holds only `{uid, addedAt}`.
- The "who added me" result reveals only owners who listed the caller, which is the feature's intent.
- After a block, the blocked user's entry is removed from the blocker's list, and story reads re-check blocks in both directions.
- No notification is generated for close-friends changes. `privateMedia.js` re-checks close-friend membership for media.

## 5. Fixes implemented in Phase 2E (files)

| Area | Files |
|---|---|
| Firestore rules | `firestore.rules`: F16 recursive close-friends read + entry shape; S1 `xpLog` owner-only; S2 owner membership |
| Storage rules | `storage.rules`: S3 get/list split on 8 folders |
| Indexes | `firestore.indexes.json` (additive: 60 → 62; `stories(userId, visibility, expiresAt)`, `moderationEvidence(targetType, createdAtMs desc)`) |
| Functions | new `blockEffects.js` + export `onBlockCreatedCloseFriends`; `photoReview.js` (F7); `retentionDraft.js` (S4 claim); `index.js` (legacy passcode block removed; `setAdminPassword` create-only; block trigger); `clientErrors.js` (scrub) |
| Client | `src/diagnostics/scrub.js` |
| Android | `admin-app/android/app/build.gradle` (`campinityAdminVersionCode` / `campinityAdminVersionName`, defaults unchanged) |
| Tooling | `scripts/release/preflight.mjs`: obsolete-function list and delete command; new required indexes |
| Tests (new) | `tests/phase2e.test.jsx`; `tests/rules/phase2e-close-friends.emulator.test.mjs`; `tests/rules/phase2e-security.emulator.test.mjs`; `tests/storage/phase2e-listing.test.mjs` |
| Tests (updated, not weakened) | `functions-node22.test.jsx` (export list/counts: −3 callables, +1 trigger); `phase2d.test.jsx` (index count 60 → 62); `rules/legal-holds.emulator.test.mjs` (its race test double forwards `runTransaction`, which the claim needs) |
| Docs | this report; `DEPLOYMENT_RUNBOOK.md`; `LEGAL_DECISIONS_REGISTER.md` (consolidated); `SECURITY_RISK_REGISTER.md`; `LEGAL_HOLD_WORKFLOW.md`; `RETENTION_DRAFT_PHOTO_AND_VERIFICATION.md`; `RETENTION_MATRIX.md`; `ANDROID_RELEASE_SIGNING.md` (release checklist); `play-store/ADMIN_APP_PRIVATE_TRACK.md`; `FINAL_LAUNCH_READINESS_REPORT.md` (superseded banner) |

## 6. D11: the five scheduled jobs (consolidated owner approval table)

**Trigger for all five:** one Cloud Scheduler job, `scheduledRetentionCleanup`, `every 60 minutes`, `us-central1`.

- Parts run in sequence; one failing part doesn't stop the others.
- **Not in the default deploy** (runbook step 5c).
- **Production has never run them**, so the first runs work through the backlog since launch.

| | stories | radar | quarantine | evidence | staleRings |
|---|---|---|---|---|---|
| Records/files | `stories/{id}` + `comments`; `storyViews`, `storyLikes`, `storyReactions`; media under `stories/{owner}/` only | `radarLocations/{uid}` | Storage `quarantine/profilePhotos/**` | `moderationEvidence/{caseId}` + `moderationEvidence/{caseId}/**` | `calls/{id}` (update only) |
| Condition | `expiresAt` + 7 days; a story with a **pending report** is kept | `updatedAt` older than 1 hour | file created more than 7 days ago | `retainUntilMs` passed (capture + 180 days), not held | `status == ringing` for more than 2 minutes → `missed` |
| Legal holds | n/a (report check instead) | n/a | n/a | **Yes**: claim transaction; held/claimed can't interleave | n/a |
| Idempotent | Yes (deleting deleted docs is a no-op) | Yes (update-time precondition keeps a refreshed location) | Yes | Yes (a claimed case is retried) | Yes |
| Concurrency | Safe to run concurrently | Precondition | Safe | Transaction claim | Single update per call |
| Per-run bound | 500 stories | 2,000 | 2,000 files | 200 | 500 |
| First-run effect | Deletes every story that expired more than 7 days ago, since launch, **with media (irreversible)** | Trivial | Leftovers of the old automatic check | Nothing for 180 days (new feature) | Closes old stuck calls; **no "Missed call" for calls more than 1 hour old** (2D fix) |
| Recovery | Firestore docs: PITR/backup **if enabled first** (L1); media: Storage soft delete (7 days) **if enabled** | PITR | Soft delete | Soft delete + PITR | Revert the status field from PITR |
| Verify before | `node functions/scripts/retention-preview.cjs --project=campinity-app` (**read-only**; production read needs approval): counts per job, incl. kept-for-report, held evidence, notify vs silent | same | same | same | same |
| Owner approves | ☐ | ☐ | ☐ | ☐ | ☐ |

**Local previews run (safe):**

- The preview was exercised against seeded **emulator** data (`phase2d.emulator.test.mjs`): exact counts, no writes.
- Nothing was run against production.

**Recommendation:** enable backups (L1) before step 5c, so the first story purge is recoverable for 7 days.

## 7. Retention, legal holds, certificates and account deletion: every automated deletion path

| Path | Trigger | Deletes | Respects legal holds | Touches certificates |
|---|---|---|---|---|
| `scheduledRetentionCleanup` (5 parts) | Hourly (after step 5c) | §6 | Evidence: yes | **No** |
| `onPost/Message/Product/LostFound/StoryDeletedCleanup` | Parent doc deleted | That item's media (own paths only) | n/a (user/Admin deletion) | **No** |
| Photo-review decisions (`photoReview.js`) | Admin decision / user withdraw / replace | Private review copy | **Yes (2E F7)** | No |
| Photo-review submit | Submit | The quarantine upload after copying | n/a | No |
| Content moderation (`contentModeration.js`) | Admin removal | Original content, **after** an evidence copy | Evidence held separately | No |
| Account deletion (`accountDeletion.js`) | The user | The user's data (policy in the file) | **Yes for verification records (2D F6)**; evidence and audit log are never deleted by it | **Yes (user-initiated)**: decision **C9** |
| Legal-hold release (`legalHolds.js`) | Admin | A held verification record + own files, **only** if its owner deleted their account | n/a (it *is* the release) | No |
| Retention draft sweeps (`retentionDraft.js`) | **Not wired** (preflight FAILs if wired) | Photo-review records 90 days / verification files 180 days | **Yes (claim/transaction)** | **No** (test-enforced) |

**Retries and concurrency:**

- Account deletion is resumable. Each verification record is decided in its own transaction, and its audit entry is written once (tested).
- Hold placement refuses a record whose purge has started.
- Releasing a hold after account deletion keeps files that another still-held record shares (tested).

**Conclusion:** no automated process deletes preserved achievement certificates. Cleanup remains unscheduled.

## 8. Security audit (current implementation)

| Area | How it was checked | Result |
|---|---|---|
| Firebase Auth, signup, login, email verification, recovery | Firebase built-in (custom email verification dormant and excluded); unit suites for the auth UI, account switching, Google switch | No new findings. Account recovery = Firebase password reset |
| Device-bound Admin sessions, authorization, revocation | Scripted scan of every export + module reading; `requireValidAdminSession` (token + fresh device signature + same uid + active device; nonces); revoke disables pushes | Pass. Legacy passcode endpoints removed (F11); first-password race fixed (S5); R40 (enrollment retry) unchanged by design |
| Firestore rules | Lint for broad grants; field-level review of `users`, communities, members, xpLog, closeFriends; 798 emulator tests | **S1, S2, F16 fixed**; others confirmed by design (public profiles, follows, usernames, communities, brands/sellers) |
| Storage rules | Lint + new listing tests | **S3 fixed**; private media owner-only + short-lived proxy (R6/R7) |
| Cloud Functions authorization | Every callable / HTTP endpoint: auth checks in modules; `callAction` and `mediaProxy` tokens are HMAC, constant-time, expiring | Pass |
| Chats, groups, blocking, reporting | Existing rules tests (1:1 deterministic ids, server group callables, block checks); reports create-only | Pass |
| Stories / close friends | F16 work above | Fixed |
| Communities / clubs / groups | S2; private-community content; bans | Fixed / pass |
| Marketplace | Rules tests (seller status, brand evidence private, hidden listings server-only) | Pass |
| Media | Owner-only Storage; type/size caps; token stripping (step 9) | Pass |
| Notifications, FCM tokens | Server-only notifications (R26); token reassignment trigger | Pass |
| Account deletion, retention | §7 | Pass |
| XP, levels, badges, achievements | Server-authoritative (clients can't write XP/badges); **S1** | Fixed |
| Legal holds, audit logs | Atomic hold + audit; unified kinds; system audit entry renders | Pass |
| Crash reporting privacy | Scrubber review + tests; activation off (preflight) | **R49 fixed** |
| Destructive scripts | All need `--project`; writes need `--execute` + `--confirm` (regression-tested) | Pass |

**Not possible without production access:**

- the live rules history;
- deployed functions;
- existing indexes;
- regions;
- whether `adminSession/config` exists;
- App Check metrics;
- real FCM delivery.

## 9. Exact production deployment order (all 19 areas)

`DEPLOYMENT_RUNBOOK.md` holds the commands. Every row needs the owner's explicit approval at that moment, and every command names `--project campinity-app`.

| # | Area | Depends on | Main risk | Verify | Rollback / recovery |
|---|---|---|---|---|---|
| 1 | **Inventory** (read-only): `firebase functions:list`, `firestore:indexes`, rules history, DB and bucket regions, `adminSession/config` | — | Acting on assumptions | Saved inventory | n/a |
| 14a | **Backups (minimum):** export + delete protection | 1 | No undo for later steps | Export done; `databases describe` | n/a |
| 9 | **IAM:** Firebase Rules Firestore Service Agent | 1 | Storage rules refuse uploads | IAM console | Remove the grant |
| 12 | **Signing:** upload keys, Play apps, Play App Signing, signed main bundle | — | Old Android build breaks after 5 | `keytool -printcert -jarfile` | Upload-key reset |
| 2 | **Indexes** (62 + 3) | 1 | Answering "Yes" deletes hand-made indexes | All *Enabled* | Keep (additive) |
| 3 | **Functions** (116) + delete the **6 obsolete** (generated command) | 2; D16 | Rules before functions break group/photo/XP; duplicate pushes if the old triggers remain | `functions:list`; Eventarc in asia-south1; logs | Delete new / redeploy old from `main` with the rules |
| 3b | Admin first-device enrollment | 3; D16 | No Admin access in the window | `admin-device-owner.cjs list` | Revoke |
| 18 | **Scheduled cleanups** (5c) | 3; D11 after the preview; ideally 14 first | Irreversible backlog purge | Hourly log, no `error` parts | Delete the function; restore from PITR/soft delete |
| 6 | **Marketplace backfill**, then the private-community backfill | 3 | Listings vanish / private posts stay public | Dry run = 0 | Restore fields from the log/export |
| 4 | **Firestore rules** (incl. F16, S1, S2; review **D15**) | 3, 6 | Old clients break (go together with 11) | Rules suite; smoke test | Console → previous version |
| 11 | **Web** (Vercel) + **env vars** (10) | 4; **D10**; A3 | Header enforcement (HSTS cached) | `curl -I`; smoke test | Instant rollback (HSTS stays cached) |
| 12b | **Main Android** bundle → internal testing | 4, 11 | — | Install from Play | Halt rollout; higher versionCode |
| 13 | **Admin app:** register `com.campinity.admin` (8) → `google-services.json` → bundle → **private testing track** → enroll the Play install | 3b | No Admin push if built before registration | Admin push arrives | Remove the registration / halt the track |
| 8 | **Fingerprints** (Play app-signing + upload, both apps) + restrict the Android API key | 12b, 13 | Later App Check lock-out | Firebase settings | Edit |
| 5 | **Storage rules** (S3 listing) + `onPrivateMediaFinalized` (check `STORAGE_TRIGGER_REGION`) | 9, testers on the new build | Old builds lose uploads/media | One upload of each kind; token stripped | Console → previous rules; delete the function |
| 7 | **Media URL revocation** | 5 | **Irreversible** | Dry run = 0 | None |
| — | Email migration; gamification recount (read-only) | 11 | — | Counts | Per plan |
| 14 | **Backups full:** PITR + daily schedule + soft delete; restore drill | 14a | — | First backup next day; drill logged | Disable |
| 15 | **Crash reporting**: publish the Privacy paragraph → deploy `reportClientError` → `VITE_CRASH_REPORTING=on` (+ Gradle flags) | 11, 12b | Collecting before disclosure | Scrubbed test error | Rebuild without the flags |
| 16 | **App Check**: providers → monitor → enforce per product | 8; Android Play Integrity plugin (not built) | Lock-out | Verified-request ratio | Unenforce |
| 17 | **CSP enforce** (+ HSTS policy D10) | 11; soak (D20) | Broken scripts | No violations | Revert header |
| 18b | **Retention sweeps** (90/180 days) | Legal C1/C2, D9 | Deleting what must be kept | Dry-run report | Restore from backups |
| 19 | **Terms + Privacy publication** | All legal items (§7 register), E-markers true | Inaccurate promises | Lawyer sign-off | Republish the previous version |

## 10. Rollback and recovery plans

Per category, as in the table above. Details: `DEPLOYMENT_RUNBOOK.md` §R, `BACKUP_RECOVERY_PLAN.md` (restore runbooks, required IAM), `ANDROID_RELEASE_SIGNING.md` §7–8 (key loss/compromise).

**Irreversible:** media-token revocation (7), the first cleanup purge (18) without backups, and HSTS caching.

**Post-deployment smoke test** (owner's test accounts):

1. Sign-in (web, Android).
2. Pushes arrive once.
3. Group create.
4. Photo submit → approve.
5. A close friend sees a close-friends story, and a non-friend doesn't (F16).
6. Another user can't open your XP history (S1).
7. A private-community non-member can't see older posts.
8. A chat photo URL is short-lived.
9. Account deletion with a throwaway account.
10. Admin unlock, queues, audit log, legal hold place/release on a test record, Admin push.
11. No missing-index errors in the logs.
12. Headers match `vercel.json`.

## 11. Production actions that remain prohibited

Until each is separately approved:

- any `firebase deploy` / `functions:delete`;
- Vercel deploy or PR merge;
- Firebase app registration or fingerprint changes;
- creating keys; Play Console uploads or rollouts;
- IAM grants;
- enabling backups/PITR, Crashlytics, Error Reporting;
- App Check or CSP enforcement; changing HSTS;
- deploying or running cleanups;
- Marketplace / private-community backfills, token revocation, email migration, recount corrections;
- wiring retention sweeps;
- changing certificate deletion behaviour;
- publishing the Terms or Privacy Policy;
- any production read or write;
- any change to `main` or the original worktree.

## 12. Final readiness matrix

| Status | Items |
|---|---|
| **Ready for controlled deployment** (code, tests, docs) | All Functions (116) and the obsolete-function deletion; Firestore rules (incl. F16/S1/S2); Storage rules (S3); indexes (62+3); web build; both Android builds (debug verified; release builds enforce signing); preflight; runbook; legal holds; account deletion; crash scrubbing; backfill and preview scripts |
| **Blocked pending owner decision** | D10 HSTS (before web deploy); D11 cleanup jobs (before 5c); D16 first Admin password (before Functions); D15 review of the rules; D18 second enrolled Admin device; D14 Play declarations; D8 key-reset authority; D13; D17; D19–D21 (later) |
| **Blocked pending legal approval** | A1–A7 information; B1–B8; C1/C2 retention periods; C3; C8/C9 certificates; D1 appeals; D2 notice period; D3 acceptance recording; D9 hold vs deletion wording; publishing the Terms / Privacy Policy |
| **Blocked pending credentials** | Upload keys (main + Admin); Play Console apps; Admin Firebase registration (`google-services.json`); TURN secrets (optional) |
| **Blocked pending production verification** | The read-only inventory (existing indexes, deployed functions, rules history, regions, `adminSession/config`, PITR/delete-protection state, log retention C6) |
| **Deferred to post-deployment testing** | Real FCM delivery and Android call ringing (R31); App Check metrics; CSP soak (D20); restore drill; Admin push on a device; Play-installed Admin enrollment; full smoke test (§10) |

## Test results (run 2026-11-29/30 on the final Phase 2E tree; nothing skipped or weakened)

| Command | Run | Result |
|---|---|---|
| `cd tests && npx vitest run --config vitest.config.mjs` (unit / UI / tooling, incl. `phase2e.test.jsx`, `phase2d.test.jsx`, `release-prep.test.jsx`, `functions-node22.test.jsx`) | 1 | **779 / 779** (53 files) |
| `node tests/rules/run-rules-tests.mjs` (Firestore rules + Functions on the emulator, incl. `phase2e-close-friends`, `phase2e-security`) | 1 | 797 / 798. One failure: `story-interactions` "one reaction per person per story" (a second create resolved). That is the **known shared-emulator flake** also seen in Phase 2C; it doesn't involve any rule changed here |
| same | file alone ×3 | 25 / 25 each time |
| same | 2 (full) | **798 / 798** (43 files) |
| `cd tests && node storage/run-storage-tests.mjs` (incl. `phase2e-listing.test.mjs`) | 1 | **47 / 47** |
| Web build + main Android debug build (`build-main.sh prod`) | 1 | Pass: `campinity-main-prod-debug-20261129-2355.apk` (not installed) |
| Admin web build + Admin Android debug build (`build-admin.sh prod`) | 1 | Pass: `campinity-admin-prod-debug-20261129-2356.apk` (not installed) |
| Admin versionCode property | 1 | With `-PcampinityAdminVersionCode=7 -PcampinityAdminVersionName=9.9.9-test`, `aapt2` showed `versionCode='7'`; rebuilt with defaults: `versionCode='1' versionName='1.0-debug'` (unchanged) |
| `node scripts/release/preflight.mjs` | 1 | **14 PASS, 2 WARN** (no signing configured: expected), **0 FAIL**; plan 116 of 123; 6 obsolete functions listed |
| `gradlew bundleRelease -m` (both apps, no keys) | 1 | **Refused**: "Release signing check failed … not configured" |
| `npm audit --omit=dev` (app, functions) | 1 | App 6 (4 high via `@grpc/grpc-js` in the Firebase SDK), functions 10 moderate (D19) |

**Not possible without production access or credentials:** real FCM delivery, signed release bundles, Play installs, production index/rules/function inventory, App Check metrics, backup and restore drills.
