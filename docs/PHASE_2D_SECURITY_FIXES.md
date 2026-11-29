# Phase 2D: pre-deployment safety fixes

**Date:** 2026-11-29. **Base:** `115c326`, with the uncommitted Phase 2C documentation.

**Local only:** nothing deployed, no production read or write, nothing committed. Finding numbers refer to `PHASE_2C_FINAL_RELEASE_READINESS.md` §7.

## Summary

| Finding | Status | What changed |
|---|---|---|
| F3 missing indexes | **Fixed (file only, not deployed)** | `firestore.indexes.json`: +2 composite indexes, +1 collection-group override, all additive (58 → 60, 2 → 3; nothing removed or changed). The preflight now fails if any required index is missing |
| F16 (new) `closeFriends` query denied by rules | **Found, not fixed: needs your approval** | Verified on the emulator: the query is refused with `permission-denied` even with the index. See §1 |
| F5 production-default project | **Fixed** | `.firebaserc` has no default (aliases `prod`, `e2e`). The preflight fails on a default, or on a remembered `firebase use` project for this folder. Regression tests cover every script's `--project`, `--execute` and `--confirm` gates |
| F6 account deletion vs legal holds | **Fixed (safe behaviour); legal wording pending (D9)** | Held verification records and their files are kept, marked and audit-logged; releasing the hold completes the deletion. See §3 |
| F8 legacy evidence holds | **Fixed** | Evidence holds now go through `legalHolds.js`: reason required, hold + history + audit in one transaction. The purge claims each case in a transaction, and a claimed case can't be held. The Admin evidence panel uses the shared control |
| F10 automatic cleanup at Functions deploy | **Fixed (deploy strategy + one bug)** | `scheduledRetentionCleanup` is now its own approved deploy step. A read-only preview script was added. A notification flood on its first run was **found and fixed**. See §4 |
| F9 HSTS / headers | **Analysed; recommendation only** (`vercel.json` unchanged) | §5 |
| (minor) audit-log labels | Fixed | Labels for `legal_hold_placed`, `legal_hold_released` and `account_deletion_kept_for_legal_hold` |
| (minor) CSP report-only has no report endpoint | Documented | §5 |

## 1. F3: indexes

| Query | Code | Index added |
|---|---|---|
| `announcements` where `collegeId ==` (incl. `null`) order by `createdAt desc` | `src/firebase/announcementService.js` `getActiveAnnouncements` (campus announcement banner) | `announcements (collegeId ASC, createdAt DESC)`, collection scope. It also covers community `announcements` sub-collections, which share the name; harmless |
| `communities` where `collegeId ==` order by `membersCount desc` | `src/firebase/communityService.js` `getCollegeCommunities` (college page) | `communities (collegeId ASC, membersCount DESC)` |
| collection group `closeFriends` where `uid ==` | `src/firebase/profileService.js` `getCloseFriendsOfMe` (close-friends stories) | field override `closeFriends.uid` with `COLLECTION_GROUP` ASC, keeping the collection-scope defaults |

**Do equivalent indexes already exist?**

- None is in this repository's index file, on this branch or on `main`.
- No document records them.
- `announcementService.js` says its index is "auto-creatable via the console link", so **production may have hand-made copies**. These definitions match exactly what such a link creates, so the deploy would find them already present.
- **Not verifiable without the read-only production inventory** (`firebase firestore:indexes --project campinity-app`).

**F16 (new): close-friends stories are blocked by the rules, not only by the index.**

- `firestore.rules` has no recursive (`{path=**}`) match for `closeFriends`. A collection-group query therefore matches no rule, and Firestore refuses it.
- **Verified on the emulator:** `permission-denied`.
- `main` has the same gap (0 recursive matches). The feature has never worked for viewers on either branch.
- **Proposed rules change** (needs your approval; it widens a read path, so it wasn't made):

  ```
  match /{path=**}/closeFriends/{friendUid} {
    allow read: if isSignedIn() && resource.data.uid == request.auth.uid;
  }
  ```

  It allows exactly what the existing comment in `firestore.rules` intends: a user can find the close-friends entries naming **them**, nothing else. It would ship with its own emulator test.

## 2. F5: project targeting

- **`.firebaserc`:** the `default: campinity-app` entry is replaced by explicit aliases, `prod` (`campinity-app`) and `e2e` (`demo-campinity-e2e`).
  - Any `firebase` command now **fails unless it names a project** (`--project campinity-app`, `--project prod` or `--project e2e`).
  - Local workflows are unaffected: the E2E emulators already pass `--project demo-campinity-e2e`, the Storage tests pass `--project`, and the rules tests run the emulator JAR directly.
- **Preflight checks added:**
  - FAIL if `.firebaserc` sets a default;
  - FAIL if the Firebase CLI remembers a non-`demo-` project for this folder (`firebase use`). Only the `activeProjects` key of the CLI's settings file is read; that file also holds login tokens, which are neither used nor printed.
  - Today: none remembered.
- **Scripts:** every data script already required `--project` and refused writes without `--execute` + `--confirm=<same project>`; `recount-gamification` and the new `retention-preview` refuse `--execute` outright. All of them refuse **before** connecting anywhere. This is now a regression test (`tests/phase2d.test.jsx`), covering:
  - `backfill-marketplace-listings`, `backfill-private-community-posts`;
  - `migrate-public-email`, `revoke-media-tokens`;
  - `recount-gamification`, `retention-preview`;
  - `admin-device-owner` (`revoke-all`, `rotate-password`, `create-code`).

## 3. F6: account deletion and legal holds

**Before:** `deleteMyAccount` deleted every `verificationRequests` doc of the user and the whole `verificationDocuments/{uid}/` + `studentIds/{uid}` folders, **even when an Admin had placed a legal hold**.

**Now (`accountDeletion.js`):**

1. Each of the user's verification records is checked and deleted **in its own transaction**. A held record is **kept**, so a hold placed while the deletion is running still wins (tested with a hold placed after the listing).
2. A kept record is marked `ownerAccountDeletedAtMs`, with **one** audit-log entry, `account_deletion_kept_for_legal_hold` (not repeated on retries; tested).
3. The files referenced by held records are excluded from the folder deletion. Everything else of the user is deleted exactly as before. With no hold, behaviour is identical to before (tested).
4. The server-only `accountDeletions/{uid}` record lists the kept record IDs. **The response to the user's app does not name them**; whether to tell the user is a legal decision (D9).
5. **When the hold is released** (`legalHolds.js`), the owner's deletion request is completed:
   - the record and its own files are deleted;
   - the audit entry carries `completedAccountDeletion: true`;
   - a file another still-held record uses (e.g. `studentIds/{uid}`) stays until that one is released too (tested).
6. The Admin UI warns before such a release: "The owner has deleted their account. Releasing this hold completes that deletion…".

**Still needed from you and the lawyer (D9):**

- confirm that a legal hold may override a user's erasure request until it is released;
- decide whether and how the user is told;
- approve the Privacy Policy §7 wording (draft added, marked pending).

**Until then, don't place holds on verification records of users who might delete their account,** unless the hold is legally required anyway.

## 4. F10: the five jobs in `scheduledRetentionCleanup`

**Trigger:** Cloud Scheduler, `every 60 minutes`, `us-central1`; one function, five parts run in sequence. A failing part is logged and doesn't stop the others.

**Production has never run any of them** (the function isn't on `main`), so the first runs work through the whole backlog since launch.

| Part | Cutoff | Affects | Action | Legal holds | Per-run bound | First-run note |
|---|---|---|---|---|---|---|
| `stories` | `expiresAt` + 7 days | `stories/{id}` + `comments` sub-collection, `storyViews`, `storyLikes`, `storyReactions`, media under `stories/{owner}/` | **Delete** (irreversible). Stories with a **pending report** are kept | No hold concept; the report check is the safeguard | 500 stories | Deletes every story that expired more than 7 days ago, since launch |
| `radar` | `updatedAt` + 1 hour | `radarLocations/{uid}` | **Delete**; a location refreshed meanwhile is kept (update-time precondition) | n/a | 2,000 | Trivial; Radar keeps only the last position |
| `quarantine` | file created + 7 days | Storage `quarantine/profilePhotos/**` | **Delete** files | n/a | 2,000 files | Removes leftovers of the old automatic photo check |
| `evidence` | `retainUntilMs` (capture + 180 days) | `moderationEvidence/{caseId}` + `moderationEvidence/{caseId}/**` files | **Delete**, unless held | **Yes.** Now claim-based (F8): re-read in a transaction; a claimed case can't be held | 200 | Nothing for 180 days (the feature is new) |
| `staleRings` | `calls.status == 'ringing'` for > 2 minutes | `calls/{id}` | **Update** to `missed` (no deletion) | n/a | 500 | **Bug found and fixed:** each update fired a "Missed call" notification and push, even for calls stuck since long before this release. Calls older than 1 hour are now closed **silently** (`MISSED_CALL_NOTIFY_MAX_AGE_MS`; tested) |

**Safe deployment strategy (implemented):**

1. `scheduledRetentionCleanup` is **excluded from the default deploy plan**. `node scripts/release/preflight.mjs` prints it under "Excluded" with the reason; the plan is now **118 of 125**.
2. **Before deploying it** (owner, read-only, approval for the production read):

   ```
   node functions/scripts/retention-preview.cjs --project=campinity-app
   ```

   It counts what the first runs would affect: stories due and those kept for a pending report; Radar; evidence (expired / held); stale rings, and how many would notify vs close silently; quarantine files. It never writes.
3. You confirm D11 for the five parts, with those numbers.
4. **Runbook step 5c:** `node scripts/release/preflight.mjs --include-retention-cleanup` prints the plan with it, or deploy it alone:

   ```
   firebase deploy --only functions:scheduledRetentionCleanup --project campinity-app
   ```

   Ideally the same day as step 5, because the stale-ring backstop is call functionality, not just retention. Until 5c, a call whose caller's app died can stay "ringing" in the database (the phone's own ring times out).

**Not done:** nothing deployed or executed. No part was disabled or changed in behaviour, apart from the stale-ring notification fix.

## 5. F9: HSTS and the other headers

**Current domain use** (verified in code and config):

- one web host, `campinity-app.vercel.app`;
- Vercel previews (`campinity-app-<hash>-….vercel.app`) are **sibling** hosts, not subdomains;
- no custom domain, no Android App Links (`autoVerify`) in the manifest;
- Firebase Auth's handler runs on `campinity-app.firebaseapp.com`, a separate site whose headers `vercel.json` doesn't affect.

**What `max-age=63072000; includeSubDomains` does once deployed:**

- Every browser that visits will refuse plain HTTP for that host **for 2 years**, cached in the browser. **A Vercel rollback doesn't remove it.**
- `includeSubDomains` extends this to every `*.campinity-app.vercel.app`. There are none, so **no practical effect today**.
- **The risk comes with a custom domain.** If the same deployment is attached to, say, `example.org`, the header makes *every* subdomain of `example.org` HTTPS-only for 2 years. That includes subdomains you haven't created yet, or ones hosted elsewhere (a mail or marketing provider without HTTPS).
- `preload` isn't set, which is good: preload-list submission is close to permanent.

**Recommendation (decision D10):**

- **Now, on `vercel.app` only:** `max-age=31536000` (1 year), **without `includeSubDomains`**, no `preload`. It still blocks HTTP downgrades for the app itself.
- **Later, when a custom domain is added:** after confirming that every subdomain serves HTTPS, ramp `includeSubDomains` up: 1 day → 1 week → 1 month → 1 year. Consider `preload` only once the domain setup is final.
- The one-line change, for when you approve:

  ```
  "value": "max-age=31536000"
  ```

  Not applied: `vercel.json` is unchanged.

**The other headers enforced with the web deploy:**

| Header | Effect | Risk |
|---|---|---|
| X-Frame-Options `DENY` + CSP `frame-ancestors` | The site can't be embedded in frames | None found: no part of the app embeds itself |
| COOP `same-origin-allow-popups` | Keeps the Google sign-in popup working | Chosen for that in Phase 4A. `tests/phase4a-security-headers.test.jsx` checks the header value; the popup itself should be checked in the post-deploy smoke test |
| Permissions-Policy | camera, microphone and geolocation allowed for the site itself (calls, Radar); payment and USB off | — |
| Referrer-Policy `strict-origin-when-cross-origin`; `nosniff` | Standard | — |

**CSP report-only:** the policy has **no `report-uri` / `report-to`**, so violations appear only in each visitor's browser console. A "clean soak" before enforcing can't be measured centrally. Proposed (separate change): a reporting endpoint, or a manual soak on the owner's devices across every screen.

## 6. Files changed in Phase 2D

| Area | Files |
|---|---|
| Config | `firestore.indexes.json` (additive), `.firebaserc` (no default) |
| Functions | `functions/functions/legalHolds.js` (evidence kind, purge claim, account-deletion completion), `accountDeletion.js` (keeps held records and files), `moderationEvidence.js` (claim-based purge; old non-atomic `setHold` removed), `index.js` (`adminSetEvidenceHold` → unified path; bucket for holds), `notifications/triggers.js` (no "Missed call" for old calls) |
| Scripts | `scripts/release/preflight.mjs` (required-index list, project-safety checks, cleanup exclusion + `--include-retention-cleanup`), **new** `functions/scripts/retention-preview.cjs` (read-only) |
| Admin UI | `LegalHoldControl.jsx` (deleted-owner warning), `AdminLegalHoldsPage.jsx` (evidence kind), `EvidencePanel.jsx` (shared control), `auditLogFormat.js` (labels) |
| Tests | **new** `tests/phase2d.test.jsx`, **new** `tests/rules/phase2d.emulator.test.mjs`; `tests/release-prep.test.jsx` (the exclusion list deliberately grows to 7); `tests/rules/moderation-evidence.emulator.test.mjs` (places its hold through the unified path; assertions unchanged) |
| Docs | this file; `DEPLOYMENT_RUNBOOK.md`, `LEGAL_HOLD_WORKFLOW.md`, `LEGAL_DECISIONS_REGISTER.md`, `PRIVACY_POLICY_DRAFT.md` (draft marker), `PHASE_2C_FINAL_RELEASE_READINESS.md` (status pointer) |
