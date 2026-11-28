# Final Launch Preparation — Phase 1 Report (local only)

Date: 2026-11-29 · Branch: `feature/premium-website` at `182442a` + **uncommitted local changes** (not committed or pushed, as instructed)

**Scope:** local preparation only. No production action was taken:
- nothing deployed;
- no Firebase app registered;
- Crashlytics not enabled;
- no backup resources;
- no data changed or deleted;
- no App Check or CSP change;
- no Play Store change;
- Admin authentication and device enrollment untouched.

**Not production-ready merely because local builds pass.** See §10.

**Working decisions recorded:**

| # | Decision | Status |
|---|---|---|
| 1 | Crash reporting | Yes |
| 2 | Automated database backups | Yes |
| 3 | Community / Club / Group cover images | No manual pre-approval for launch; reporting and takedown remain the safeguard |
| 4 | Photo-review records | 90 days after the final decision (**pending legal approval**) |
| 5 | Verification documents | 180 days after the decision (**pending legal approval**) |

## 1. Existing state discovered

- **Crash reporting:**
  - Nothing existed: no Crashlytics, no web reporter, no global `error` / `unhandledrejection` handlers.
  - **No React error boundary.** Any render error unmounted the whole app into a **blank screen** (reproduced on the Galaxy A15 last phase, via a Firestore SDK assertion).
  - Server logs exist (Cloud Functions → Cloud Logging).
- **Backups:**
  - `docs/BACKUP_RECOVERY_PLAN.md` already had a sound, unenabled plan: delete protection, PITR, scheduled backups, Storage versioning, pre-migration exports.
  - Production state (read-only, 2026-11-21): PITR off, delete protection off, no schedules.
  - The live Privacy Policy correctly says there are no backups.
- **Cover images:**
  - Uploaded by community owners and admins (`communities/{id}/cover-*`; verified, managers only, ≤ 15 MB; rules unchanged and sound).
  - Shown in community and club headers.
  - Groups have **no** cover image, only the reviewed group photo.
- **Reporting / takedown — two gaps found:**
  1. **Users could not report a community or club** at all. Report targets existed only for posts, users, products and app problems, although the rules already accept any `targetType`.
  2. **Admins could not remove a cover image.** "Remove content" handled only post, comment and story; for anything else it resolved the report and removed nothing. The only lever was suspending the owner, which left the image up.
- **Retention:**
  - `RETENTION_MATRIX.md` and `DATA_RETENTION_AUDIT.md` exist.
  - The hourly `scheduledRetentionCleanup` job handles stories, Radar, quarantine and evidence.
  - Moderation evidence already has a 180-day period with a `legalHold` flag, a good precedent.
  - Photo-review records and verification documents are kept **forever** today.

## 2. Already implemented vs. genuinely missing

| Area | Already there | Missing → done locally now |
|---|---|---|
| Crash reporting | Server logs only | Scrubber, off-by-default client reporter, **app error boundary**, server endpoint → Error Reporting, rate limit, gated Android Crashlytics |
| Backups | Plan document | Decision, cost model with sources, Storage strategy, restore runbooks, testing requirements, privacy interplay |
| Covers | Upload, rules, report pipeline, evidence store, audit log | **Report button** on community and club pages; **cover takedown** (evidence first; cover only, or cover + picture); Admin report context for communities; precise Admin buttons |
| Retention | Matrix, audit, cleanup job, evidence holds | Draft sweeps for both periods (dry-run only, unscheduled), an exact impact map, legal considerations |
| Privacy | Draft + live policy | Draft text for crash reports, backups, cover handling and both periods, each marked **pending activation / legal approval**; **the live in-app policy is unchanged** |

## 3. Local files changed (uncommitted)

**New:**
- `src/diagnostics/scrub.js`, `src/diagnostics/crashReporting.js`, `src/components/AppErrorBoundary.jsx`
- `functions/functions/clientErrors.js`, `functions/functions/retentionDraft.js`
- `tests/launch-prep.test.jsx`, `tests/rules/launch-prep.emulator.test.mjs`
- `docs/CRASH_REPORTING_PLAN.md`, `docs/RETENTION_DRAFT_PHOTO_AND_VERIFICATION.md`, this report

**Modified:**
- `src/main.jsx` (error boundary; reporting init, a no-op by default)
- `src/pages/CommunityDetailPage.jsx`, `src/pages/ClubDetailPage.jsx` (Report button)
- `src/admin/pages/AdminModerationPage.jsx` (community takedown options)
- `functions/functions/contentModeration.js` (`removeCommunityImages`)
- `functions/functions/index.js` (`adminModerateContent` supports community; `exports.reportClientError`)
- `functions/functions/adminControl.js` (community report context)
- `functions/functions/rateLimit.js` (`clientError` limit)
- `android/build.gradle`, `android/app/build.gradle`, `android/app/src/main/AndroidManifest.xml` (gated Crashlytics; collection flag `false`)
- `tests/functions-node22.test.jsx` (77 callables)
- `docs/BACKUP_RECOVERY_PLAN.md`, `docs/PRIVACY_POLICY_DRAFT.md`, `docs/RETENTION_MATRIX.md`

**Diff:** 15 modified files (+261 / −48) and 10 new files. No rules changed: `firestore.rules` and `storage.rules` are untouched in this phase.

## 4. Tests and build results

| Suite / build | Result |
|---|---|
| Unit / UI (vitest) | **723 / 723** (50 files; +13 new in `launch-prep.test.jsx`) |
| Firestore rules + Functions (emulator) | **750 / 750** (39 files; +15 new). One full run showed a single **flaky** failure in `story-interactions` (unrelated; parallel files share one emulator). It passed 3 / 3 alone, and the full re-run was clean. |
| Storage rules (emulator) | **34 / 34** |
| Web production build | ✅ |
| Admin production build | ✅ |
| Main Android debug, default | ✅ — no Crashlytics classes; manifest `firebase_crashlytics_collection_enabled=false` |
| Main Android debug, `-PcampinityCrashlytics=true` | ✅ — Crashlytics included; collection still `false` (verified in the merged manifest); default rebuilt afterwards |
| Admin Android debug (production config) | ✅ `campinity-admin-prod-debug-20261129-0022.apk` — **not installed** |

**Not done in this phase:** no device installs, by design (local preparation; nothing user-visible needed physical testing beyond the new Report button and error boundary, which are covered by tests).

## 5. Crash-reporting recommendation

Details: `CRASH_REPORTING_PLAN.md`.

- **Web + the Android WebView (JavaScript):** `reportClientError` → Cloud Logging → **Google Cloud Error Reporting**.
  - No new vendor.
  - Two-stage scrubbing (device + server).
  - Allow-listed fields only, no user id, rate-limited.
- **Native Android:** **Firebase Crashlytics**. Compatible with Capacitor 8 / AGP 8.13 / Firebase BOM 34 (verified by a local build). Shipped *off*; turned on by Gradle property.
- **Not recommended now:** Sentry (a new processor); the Crashlytics JavaScript bridge plugin (a redundant dependency).
- **Required externally (approval):**
  - Crashlytics enabled in the Firebase console;
  - `reportClientError` deployed;
  - builds with `VITE_CRASH_REPORTING=on` and `-PcampinityCrashlytics=true -PcampinityCrashlyticsCollection=true`;
  - alert channels;
  - the Privacy Policy paragraph published first.

## 6. Backup architecture and cost

Details: `BACKUP_RECOVERY_PLAN.md`.

**Recommended:**
- delete protection;
- **PITR (7 days)**;
- **daily scheduled backups kept 14 days** (+ optional weekly kept 8 weeks);
- **Storage soft delete, 7 days**;
- an export before every migration or backfill.

**Cost** (converted from Google's per-GiB-hour list prices; confirm on the live price list):
- backups about **$0.03 / GiB-month**;
- PITR about **$0.15 / GiB-month**;
- restores about **$0.20 / GiB**.

At current scale that's cents to a few dollars a month, growing linearly with data.

**Limitations:**
- Firestore backups don't include Storage files, Auth accounts or logs.
- Restores go into a **new** database.
- RPO is about 1 minute (PITR) or about 24 hours (backups); RTO is hours.
- Deleted data persists in backups for up to 14 days, and the Privacy Policy must say so when backups are enabled.

**Testing:** a restore drill before launch, then quarterly (runbook in the plan).

## 7. Cover-image safety findings

- **Decision honoured:** covers stay without pre-approval. Profile pictures keep manual Admin review (unchanged).
- **Rules:** cover upload and storage rules are unchanged and adequate (managers only, verified, size and type checked). Nothing weakened.
- **Gaps fixed locally** (they ship with the Functions deployment):
  1. **Report:** a Flag button on community pages (non-owners) and club pages. Creates `reports` with `targetType: 'community'` (the existing rule allows it; tested).
  2. **Takedown:** `adminModerateContent` with `content_removed` on a community report:
     - preserves **evidence first** (name, description and image files, private, 180 days, legal-hold capable);
     - then clears the **cover** (or, if chosen, **cover + profile picture**);
     - deletes only that community's own files;
     - writes the existing audit log.

     Name, description, members and posts are untouched; the owner can be restricted or suspended with the same report.
  3. **Admin context:** the report panel shows the community type (community or club), visibility, cover, picture and owner.
  4. **Admin UI:** community reports offer "Remove cover image" or "Remove cover image and profile picture", each with an explicit confirmation.
- **Remaining (P2):**
  - an Admin takedown *without* a report (from the Communities page);
  - name / description text moderation for communities (today: restrict or suspend the owner).

## 8. Retention proposal and legal dependencies

Details: `RETENTION_DRAFT_PHOTO_AND_VERIFICATION.md`.

- **Photo-review records (90 days):**
  - deletes the submission record and its status doc (all three entity types plus user photos);
  - **never** the published picture or pending items;
  - the audit log is separate.
- **Verification documents (180 days):**
  - deletes the uploaded files and their references;
  - **keeps the decision**, so the verified status stays provable.
- **Prepared code** (`retentionDraft.js`):
  - dry run by default; confirmation phrase required;
  - skips legal holds;
  - **not scheduled, not imported** (asserted by a test).
- **Legal dependencies:**
  - lawyer approval of both periods (DPDP / GDPR purpose limitation);
  - an appeal window shorter than the periods, or holds for open appeals;
  - an **Admin legal-hold control** for these records (doesn't exist yet);
  - whether **account deletion** should also remove photo-review records immediately (today it doesn't; it does remove verification documents);
  - a decision on achievement certificates;
  - deciding the audit-log period alongside.
- **Privacy:** draft text prepared and marked *pending legal approval*. Nothing published.

## 9. Production actions that need explicit approval

1. Deploy Functions (incl. `reportClientError`, community takedown, report context) — with the existing §6 plan of `FINAL_LAUNCH_READINESS_REPORT.md`.
2. Enable Crashlytics in the console; ship builds with reporting on (after the Privacy Policy update).
3. Enable delete protection, PITR, scheduled backups and Storage soft delete; run the first restore drill.
4. Publish the Privacy Policy update: crash reports, backups, cover handling, retention (the latter only after legal approval).
5. Add and deploy the retention sweeps to the schedule (after legal approval and the legal-hold control); run a production dry run first.
6. Everything already listed in `FINAL_LAUNCH_READINESS_REPORT.md` §6:
   - indexes; private-community backfill; rules; gamification recount;
   - web; signed AAB; Admin app registration and push;
   - Storage rules; App Check; CSP; smoke test.

## 10. Remaining launch blockers

- **P0:** nothing deployed; Terms placeholders + legal review; no release signing key; no production smoke test (unchanged from the previous report).
- **New or updated in this phase:**
  - crash reporting and backups are *prepared but inactive*: activation + Privacy Policy publication + a restore drill are required before launch;
  - the retention periods await legal approval and a legal-hold control;
  - the community report and takedown fix must be deployed before launch, because the "no pre-approval for covers" decision depends on it.
- **P1 (unchanged):** App Check and CSP enforcement; Admin app registration (push); Android API key restriction; backfill and recount approvals.

## Activation checklist

**Crash reporting**
- [ ] Publish the crash-report Privacy Policy paragraph.
- [ ] Deploy `reportClientError`.
- [ ] Enable Crashlytics in the console.
- [ ] Build with `VITE_CRASH_REPORTING=on` and `-PcampinityCrashlytics=true -PcampinityCrashlyticsCollection=true`.
- [ ] Set up alerts.
- [ ] Test a crash end to end; confirm it arrives scrubbed.

**Backups**
- [ ] Re-check the current state (read-only).
- [ ] Approve the cost.
- [ ] Enable delete protection → PITR → daily backups (14 days) → Storage soft delete (7 days).
- [ ] Next day: confirm the first backup exists.
- [ ] Restore drill into a scratch database; record the time; delete the drill database.
- [ ] Publish the backup paragraph in the Privacy Policy.

**Covers**
- [ ] Deploy the Functions + web + app containing the Report button and takedown.
- [ ] Smoke test: report a test community → Admin "Remove cover image" → evidence case created, cover gone, audit entry present.

**Retention** (after legal approval)
- [ ] Add the Admin legal-hold control.
- [ ] Run a production dry run (read-only); review the counts.
- [ ] Schedule both sweeps.
- [ ] Publish the retention paragraphs.
- [ ] Decide account-deletion handling of photo-review records.

**Git** (when authorized)
- [ ] Review the diff.
- [ ] Commit to `feature/premium-website`.
- [ ] Push; verify the remote head.
