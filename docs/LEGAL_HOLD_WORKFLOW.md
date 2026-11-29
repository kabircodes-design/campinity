# Legal holds: photo-review records and verification documents

**Status (Phase 2B, 2026-11-29):** implemented and tested locally. **Not deployed.**

- The retention sweeps that holds protect against are **not scheduled and not enabled**; nothing is deleted today.
- The retention periods remain **drafts pending legal approval**:
  - photo-review records: **90 days** after the final decision;
  - verification documents: **180 days** after the decision.
- See `RETENTION_DRAFT_PHOTO_AND_VERIFICATION.md`.

## What a hold does

A legal hold keeps one record, and the files it refers to, out of the **automatic retention sweeps**. Use it for an appeal, a dispute, an investigation or a legal request.

**Scope (updated in Phase 2D; `PHASE_2D_SECURITY_FIXES.md`):**
- **Account deletion now respects holds on verification records.** The held record and its files are kept, marked `ownerAccountDeletedAtMs` and audit-logged (`account_deletion_kept_for_legal_hold`). **Releasing such a hold completes the owner's deletion:** the record and its own files are deleted, and the Admin screen warns first. The legal wording (and whether to tell the user) is pending: **D9**.
- **Moderation evidence holds are now part of this workflow** (kind `evidence`, listed on the Legal holds page): reason required, atomic audit (`evidence_hold_set` / `evidence_hold_released`). The 180-day purge claims each case in a transaction, so a claimed case can't be held mid-deletion.

**What a hold still does NOT stop:**
- ~~Account deletion~~: fixed in Phase 2D (see above).
- **Decision-time deletion of the photo-review image:** approving, rejecting or cancelling a submission deletes its private review copy at once, held or not. The hold keeps the **record** (decision, reason, history), not that image. Place a hold **before** the decision only if the record alone is enough, or ask for the proposed code change (skip that deletion while held).
- ~~Separate evidence hold~~: unified in Phase 2D (see above).

| Kind | Record | Protected from |
|---|---|---|
| `photoReview` | `profilePhotoSubmissions/{id}` (decision, rejection reason, any leftover private review copy) | The 90-day photo-review sweep (`makePhotoReviewRetention`) |
| `verification` | `verificationRequests/{id}` (the uploaded ID document files) | The 180-day document sweep (`makeVerificationDocRetention`) |

Moderation evidence (`moderationEvidence`) already had its own hold (`adminSetEvidenceHold`); that is unchanged.

## Authorization

- **Admins only.** Both callables (`adminSetRecordHold`, `adminListRecordHolds`) need a valid **device-bound Admin session**: `onAdminCall` + `requireValidAdminSession`, the same check as every other Admin action.
- Requests without a session, with an unknown token, or signed by another device's key are refused. The emulator tests cover all three.
- **Clients can never set or clear a hold.** Both collections are server-written only (`firestore.rules`: `allow update, delete: if false` / `allow write: if false`). The tests confirm this, even for the record's owner.
- No new role is introduced: any enrolled Admin can place or release a hold.
  - **[DECISION]** Should only specific Admins be able to release a hold? Today the audit log shows who did what. A two-person rule would need new code.

## Audit trail

Every placement and every release:

1. requires a **reason** of 10–500 characters;
2. adds an entry to the record's `legalHoldHistory` (`placed`/`released`, time, Admin UID, reason; the last 50 entries are kept on the record);
3. writes an Admin audit-log entry to `moderationActions` (`legal_hold_placed` / `legal_hold_released`, `targetType`, `targetId`, `targetUid`, reason, `viaAdminSession: true`).

Steps 2 and 3, and the hold itself, are written in **one transaction**: a hold never changes without its audit entry.

Other safeguards:

- Placing a hold twice, or releasing a record that isn't held, is refused (`failed-precondition`) inside the transaction, so two Admins can't race.
- Missing records → `not-found`.
- Placing or releasing a hold never changes or deletes anything else on the record.

Fields on the record: `legalHold`, `legalHoldReason`, `legalHoldSetAtMs`, `legalHoldSetBy`, `legalHoldReleasedAtMs`, `legalHoldReleasedBy`, `legalHoldHistory`.

## Deletion safeguards

- Both sweeps skip `legalHold === true`.
- **A hold placed after the sweep listed a record still wins:**
  - the photo-review sweep re-checks the hold inside its delete transaction;
  - the verification sweep re-reads the record immediately before deleting its files (added in Phase 2B);
  - both are tested with a hold placed between listing and deletion.
- A released record becomes eligible again on the next run. The tests use a dry run only.
- Both sweeps still default to **dry run**. A real run needs an exact confirmation phrase and is **not wired** anywhere. The preflight fails if `retentionDraft` appears in `index.js`.

## Admin UI

- **Admin → System → Legal holds** (new page, web and Admin app):
  - all active holds (both kinds), newest first, each with *Release hold…*;
  - *Place a hold by record ID*, for decided verification requests, which no other screen lists.
- **Profile photos → submission drawer** and **Photo verification → review screen**: a *Legal hold* panel shows the state and reason, with *Place legal hold…* / *Release hold…*.
- Both queues now return `legalHold` / `legalHoldReason` for each item.

## Using it (Admin)

1. Open the record (or *Legal holds → Place a hold by record ID*).
2. Click *Place legal hold…*, write why (e.g. "Appeal received 2026-12-02, ticket #14"), then *Place hold*.
3. When the matter is closed, click *Release hold…* with a reason (e.g. "Appeal decided; decision upheld").
4. Review *Legal holds* regularly; a hold has no expiry.
   - **[DECISION]** Do you want a periodic review, e.g. every 90 days?

## Files

- Server:
  - `functions/functions/legalHolds.js`;
  - `functions/functions/index.js` (`adminSetRecordHold`, `adminListRecordHolds`; hold fields in `adminListVerificationRequests`);
  - `functions/functions/photoReview.js` (hold fields in `adminList`);
  - `functions/functions/retentionDraft.js` (re-read before deleting).
- Admin UI:
  - `src/admin/components/LegalHoldControl.jsx`;
  - `src/admin/pages/AdminLegalHoldsPage.jsx`;
  - `AdminShell.jsx` (navigation), `src/pages/AdminPage.jsx` (section);
  - `AdminProfilePhotosPage.jsx`, `VerificationReviewModal.jsx`.
- Tests:
  - `tests/rules/legal-holds.emulator.test.mjs` (20, including certificate preservation);
  - `tests/release-prep.test.jsx` (UI part).

## To go live (each needs approval)

1. Deploy the two callables with the Functions deploy. They are in the generated plan; see `DEPLOYMENT_RUNBOOK.md`.
2. Deploy the web build and the Admin app build containing the UI.
3. Only later, and separately: approve the retention periods (legal), then wire and schedule the sweeps.
