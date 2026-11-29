# Deployment runbook (Phase 2B; supersedes `RELEASE_CHECKLIST.md` §0 and §3.3)

**Nothing in this runbook has been run against production.**

- Every step that touches GitHub, Vercel, Google Cloud / IAM, the `campinity-app` Firebase project or Play needs the owner's **explicit, separate approval**.
- The order below was re-verified against the code on 2026-11-29 (branch `feature/premium-website`).
- `RELEASE_CHECKLIST.md` remains the reference for the detailed notes per step: rules contents, post-deploy verification (§4) and the FCM test plan.
- Its §3.3 function list is **stale** (96 functions; missing 21 required ones): don't use it.

**Rule:** never run a bare `firebase deploy` or `firebase deploy --only functions`. It would deploy functions that need missing secrets, dormant ones, and steps that must come later. **Always name the project explicitly** (`--project campinity-app`, or the alias `--project prod`). Since Phase 2D, `.firebaserc` has **no default project**, so a command without `--project` fails instead of reaching production. The preflight also fails if a default is reintroduced, or if `firebase use` remembered a real project for this folder.

> **Phase 2C audit (2026-11-29):** `PHASE_2C_FINAL_RELEASE_READINESS.md` §3 has the full dependency map, with what breaks out of order, verification and approval per step. It adds a read-only production inventory (P0) and corrects this runbook. The steps that were missing are added below:
> - 5b: Admin enrollment;
> - 6b: private-community backfill;
> - 13: gamification recount;
> - step 8 also enforces six security headers;
> - the full list of cleanups that go live in step 5.

## 0. Pre-deployment checklist (all local except where noted)

- [ ] `git status` clean on `feature/premium-website`; the commit to ship is pushed. Production web, Android and Functions all come from **this one commit**.
- [ ] `node scripts/release/preflight.mjs` → no **FAIL**. Expected WARNs: no `keystore.properties` (use env vars). It checks:
  - key files are gitignored and not tracked;
  - no production env file enables emulators, crash reporting or the ads prototype;
  - no `server.url` in `capacitor.config.json`;
  - the Crashlytics collection gate;
  - client crash reporting is gated;
  - the retention sweeps are not wired;
  - the indexes file is sane;
  - **prints the generated Functions deploy command.**
- [ ] Tests green on that commit:
  - unit: `cd tests && npx vitest run --config vitest.config.mjs`;
  - Firestore rules + Functions: `node tests/rules/run-rules-tests.mjs`;
  - Storage: `tests/storage/run-storage-tests.mjs`;
  - builds: web `npx vite build`; Admin `npx vite build --config admin-app/vite.config.mjs`.
- [ ] Rules diff reviewed: `git diff main -- firestore.rules storage.rules`. Compare with the live rules (console → Rules → history; read-only).
- [ ] Read-only production data checks from `RELEASE_CHECKLIST.md` §1.4 (needs read approval).
- [ ] Vercel production env: `VITE_FIREBASE_*`, plus `VITE_SUPPORT_EMAIL` once decided.
  - **Unset:** `VITE_USE_FIREBASE_EMULATORS`, `VITE_TURN_*`, `VITE_ENABLE_ADS_PROTOTYPE`, `VITE_APPCHECK_*` (until step 12), `VITE_CRASH_REPORTING` (until activation).
- [ ] Firebase Auth → *Authorized domains* includes the production web domain (read-only check).
- [ ] Signed Android bundle for `com.campinity.app` built from the same commit (`ANDROID_RELEASE_SIGNING.md`), with a higher versionCode.
- [ ] Legal: the public pages `/legal/privacy`, `/legal/terms`, `/legal/delete-account` go live with the web deploy, as **drafts**. Nothing in `LEGAL_DECISIONS_REGISTER.md` section E may be published before its step.
- [ ] A rollback point exists (step 1) and the rollback table (§R) has been read.
- [ ] A deploy window agreed: steps 5 → 5b → 6 → 6b → 7 → 8 run back-to-back on the same day. The signed Android bundle must be **ready before** step 5.
- [ ] Read-only production inventory done (`PHASE_2C_FINAL_RELEASE_READINESS.md` §4.1): indexes, deployed functions, rules history, bucket and database regions, `adminSession/config` present.

## Dependency order

| Step | What | Depends on | Why this order |
|---|---|---|---|
| 1 | Rollback point: Firestore export + **delete protection** (`BACKUP_RECOVERY_PLAN.md` #1, #5) | — | No backups exist today |
| 2 | IAM: grant the **Firebase Rules Firestore Service Agent** (needed by step 9) | — | Without it, chat uploads are refused after the Storage rules deploy |
| 3 | Firebase config: register the **Admin app** (§3 below) | — | Admin push (FCM) can't initialise without it; independent of the rest |
| 4 | **Firestore indexes** (`firebase deploy --only firestore:indexes`); wait for all *Enabled* | — | Functions query them (`onDeviceTokenWritten` → `devices.fcmToken`; the photo-review queue → `profilePhotoSubmissions(status, createdAt)`; Marketplace) |
| 5 | **Cloud Functions**: the generated command, then delete the three replaced triggers | 4 | The new rules (7) refuse client writes that these callables now perform (group creation, photo submission, notifications) |
| 5b | **Admin first-device enrollment:** `node functions/scripts/admin-device-owner.cjs create-code --project=campinity-app --email=<owner> --confirm=campinity-app`, then enroll the Admin device (`admin-app/README.md`) | 5; `adminSession/config` exists (read-only check) | The device-auth functions go live in 5. **The old Admin web panel stops working** until step 8's web build is deployed and that browser is enrolled |
| 5c | **Scheduled cleanups** (`scheduledRetentionCleanup`), a separate deploy since Phase 2D. First run the read-only `node functions/scripts/retention-preview.cjs --project=campinity-app` and confirm D11 with its numbers. Then `firebase deploy --only functions:scheduledRetentionCleanup --project campinity-app` (or the preflight with `--include-retention-cleanup`) | 5; owner confirmation D11 | Deploying it starts hourly deletions that production has never run, so the first runs clear the backlog since launch. Ideally the same day as 5: it also contains the stale-call backstop. Calls stuck for more than 1 hour are now closed **without** a "Missed call" notification (`PHASE_2D_SECURITY_FIXES.md` §4) |
| 6 | Marketplace backfill (dry run → execute) | 5 | Each write fires `onMarketplaceListingWritten` |
| 6b | **Private-community post backfill:** `node functions/scripts/backfill-private-community-posts.cjs --project=campinity-app` (dry run) → review → `--execute --confirm=campinity-app` | 5 | **Privacy:** posts made before Phase 4A in private communities are still `public`, readable by every signed-in user, until this runs. It only changes `public → members` |
| 7 | **Firestore rules** | 5, 6, 6b | Old clients break against the new rules, so 7 and 8 go together |
| 8 | **Production web** (merge → Vercel) + **Android bundle** to Play internal testing; Admin web build + Admin bundle to its **private Play testing track** (`play-store/ADMIN_APP_PRIVATE_TRACK.md`). **The web deploy also starts enforcing six security headers** from `vercel.json` (X-Frame-Options DENY, HSTS 2 years `includeSubDomains`, Permissions-Policy, COOP, Referrer-Policy, nosniff; none on `main` today). Only the CSP stays report-only | 7; the signed Android bundle must be **ready before step 5** | Same commit; the old web build is incompatible with the new rules. HSTS stays cached in browsers for its max-age even after a rollback (owner decision; `PHASE_2C_FINAL_RELEASE_READINESS.md` A6) |
| 9 | **Storage rules** + `onPrivateMediaFinalized` (token stripping) | 2, 8 (testers on the new Android build) | Old Android builds rely on permanent links |
| 10 | Revoke old permanent links (dry run → execute) | 9 | Cancels existing links |
| 11 | Email migration (`EMAIL_MIGRATION_PLAN.md`) | 8 | — |
| 13 | **Gamification recount** (`node functions/scripts/recount-gamification.cjs --project=campinity-app`; **read-only**, it has no write mode) → review the report; any correction is a separate approved write | 5, 7 | Confirms the counters after server-authoritative XP |
| 12 | Security settings, **each separately**: App Check monitor → enforce (`APP_CHECK_ROLLOUT.md`); CSP *Report-Only* → enforcing (`vercel.json`) after a clean report window; PITR / scheduled backups (`BACKUP_RECOVERY_PLAN.md`); crash-reporting activation (`CRASH_REPORTING_PLAN.md`) | 8 | Each is reversible on its own |
| — | **Not in this release:** retention sweeps (pending legal approval); TURN (`getTurnCredentials`); custom email verification | — | — |

## Step details

### 1. Rollback point

Use `BACKUP_RECOVERY_PLAN.md` commands #1 (delete protection, free) and #5 (export before a migration). Export storage is billed (small).

### 2. IAM

See `RELEASE_CHECKLIST.md` §2. The Firebase CLI offers to grant the service agent when `storage.rules` reads Firestore. Confirm in the IAM console afterwards. The optional `roles/iam.serviceAccountTokenCreator` is for V4 signed URLs; without it, the `mediaProxy` fallback works.

### 3. Firebase config and Admin app registration

- **Main app:** `android/app/google-services.json` (`com.campinity.app`) is tracked, as on `main`. It holds public client config only.
- **Admin app:** **not registered** (no `admin-app/android/app/google-services.json`), so the Admin app has no FCM, and Admin push notifications can't be delivered. With approval:
  1. Firebase console → Project settings → *Add app* → Android `com.campinity.admin` (release). Add `com.campinity.admin.debug` only if debug builds should also receive pushes.
  2. Download `google-services.json` → `admin-app/android/app/google-services.json`. If two packages are registered, the file contains both clients.
     - **Decision:** track it in Git like the main app's (public config), or keep it local.
  3. Add the SHA-1/SHA-256 fingerprints once the Admin signing key exists (`ANDROID_RELEASE_SIGNING.md` §7).
  4. Rebuild the Admin app. On a device, the Admin unlocks once and allows notifications; `adminRegisterPushDevice` registers it.
- Web config (`VITE_FIREBASE_*`) is unchanged.

### 4. Indexes

```bash
firebase deploy --only firestore:indexes --project campinity-app
```

The file has 58 composite indexes and 2 field overrides. It is additive: indexes that exist in production but are missing from the file are **not** deleted unless you confirm the CLI prompt. Answer **No**.

**Phase 2D:** the three entries below are now **in the file** (additive). Still compare with production first: if hand-made copies exist, the deploy simply finds them present. Never answer "Yes" to deleting indexes.

**Before this step (Phase 2C F3):** run `firebase firestore:indexes --project campinity-app` (read-only) and compare. Three queries that have been on `main` since July–September 2026 have **no index in this file**:

- `announcements(collegeId, createdAt desc)`;
- `communities(collegeId, membersCount desc)`;
- the collection-group field override `closeFriends.uid`.

If production has them (created by hand), they must survive. Answering "Yes" to the prompt would delete them. If production lacks them, those features fail today. Adding them to the file is a separate, proposed change.

### 5. Cloud Functions

```bash
node scripts/release/preflight.mjs      # copy the generated "firebase deploy --project campinity-app --only functions:…" line
<paste the generated command>
firebase functions:delete sendPushForNotification createCallPushNotification createGroupCallPushNotifications --region us-central1 --project campinity-app
```

- The plan is **derived from `functions/functions/index.js`**: every export except the deliberate exclusions in `scripts/release/preflight.mjs` (`EXCLUDED_FUNCTIONS`). Since Phase 2D that is **118 of 125**: `scheduledRetentionCleanup` is its own step, 5c.
- **Excluded**, with reasons:
  - `getTurnCredentials` (no TURN secrets);
  - `createEmailVerification`, `resendEmailVerification`, `verifyEmailVerificationToken` (dormant);
  - `onPrivateMediaFinalized` (step 9);
  - `reportClientError` (crash-reporting activation; `--include-crash-reporting` adds it).
- **Included** (the old list had missed them):
  - photo review ×5;
  - Admin push ×7;
  - gamification ×9;
  - Phase 2B legal holds: `adminSetRecordHold`, `adminListRecordHolds`.
- `scheduledRetentionCleanup` is **excluded since Phase 2D (step 5c)**. **Deploying it starts, hourly, exactly these five cleanups (owner to confirm before deploying):**
  - expired stories, 7 days after expiry, with their media;
  - Radar locations, 1 hour after the last update;
  - quarantined uploads, 7 days;
  - **moderation evidence, 180 days after capture, unless on legal hold;**
  - unanswered call rings older than 2 minutes.

  It does **not** run the draft 90/180-day sweeps, and never touches achievement certificates.
- After deploying, check that each Firestore trigger's Eventarc trigger is in **asia-south1** (the database's region). If the CLI reports a region mismatch: stop.
- Check `STORAGE_TRIGGER_REGION` before step 9 (`RELEASE_CHECKLIST.md` §3.6). No `functions/functions/.env.*` file exists today, so the default is `us-central1`. If the bucket is elsewhere, **create** `functions/functions/.env.campinity-app` containing `STORAGE_TRIGGER_REGION=<bucket region>`. That's a plain setting, not a secret.

### 6–11

These are as in `RELEASE_CHECKLIST.md` §3.3b, §3.4, §3.5, §3.6, §3.7 and §3.8. The commands there are current. Only the §3.3 function list is stale.

For step 8 (Android), follow `ANDROID_RELEASE_SIGNING.md` §5. Upload to the **internal testing** track first.

## §R. Rollback plan

| What | How | Notes |
|---|---|---|
| Web | Vercel → previous production deployment → *Instant Rollback* | Roll back **together with** the rules (old web build vs new rules) |
| Firestore / Storage rules | Console → Rules → history → previous version → *Publish* | Immediate |
| Functions (new ones) | `firebase functions:delete <name> --region us-central1 --project campinity-app` | Delete group-chat callables and the token trigger **only** together with a rules rollback (`RELEASE_CHECKLIST.md` §6) |
| Functions (changed ones) | Redeploy the old version by name from a scratch checkout of `main` | To restore the old push path, redeploy the three deleted triggers from `main` **and** roll back the rules |
| Legal-hold callables | `firebase functions:delete adminSetRecordHold adminListRecordHolds …` | Holds already set stay on the records (harmless, since nothing sweeps them) |
| Token stripping | `firebase functions:delete onPrivateMediaFinalized` | Already-stripped files stay link-less; new clients don't need links |
| Revoked links (step 10) | **Not reversible**; old Android builds stop loading private media | Only after testers have the new build |
| Indexes / Marketplace backfill | Keep (additive, harmless) | — |
| Admin app registration | Firebase console → remove the Android app; delete the local `google-services.json` | Admin push stops; nothing else is affected |
| Android | Play Console → halt the rollout / release the previous bundle; testers reinstall | versionCode can't go down: ship a fixed bundle with a higher one |
| Data | Firestore restore from the step-1 export / PITR / backup (`BACKUP_RECOVERY_PLAN.md` restore runbooks) | Last resort; the restore goes to a **new** database first |

After a rollback: record what happened and why in the release notes. Re-run the preflight and the tests before trying again.
