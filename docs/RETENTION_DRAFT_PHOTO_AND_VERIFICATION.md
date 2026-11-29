# DRAFT retention: photo-review records and verification documents

**Status:**
- **Pending legal approval.** These are proposed operational decisions (owner, 2026-11-29), not legally approved policies.
- Nothing is scheduled; nothing has been deleted.
- **Current behaviour is unchanged:** everything below is kept indefinitely today.

| Data | Proposed period | Starts at |
|---|---|---|
| Photo-review records | **90 days** | the **final** review decision |
| Verification documents | **180 days** | the verification **decision** |

## Exactly what each period would affect

### Photo-review records (90 days after the final decision)

| Record | Location | Affected? |
|---|---|---|
| Submission record: decision, date, rejection reason, sizes; covers user photos, campus avatars and community / club / group pictures | Firestore `profilePhotoSubmissions/{id}` with status `approved` / `rejected` (`reviewedAt`) or `cancelled` (`closedAt`) | **Deleted** |
| The user's current-status doc, if it still points at that submission and isn't pending | `profilePhotoStatus/{uid}_{target}`; `{communities\|chats}/{id}/photoReview/status` | **Deleted** (the old "wasn't approved" notice disappears) |
| Private review copy | Storage `photoReviews/{uid}/{id}.jpg` | Already deleted at the decision; any leftover is removed |
| Pending / under-review submissions | — | **Never** |
| **Published pictures** (users' avatars, community icons, group photos) | `campusAvatars/…`, `communityIcons/…`, `chatMedia/…/groupAvatar…` | **Never.** They live as long as they're in use. |
| Admin audit-log entries (`profile_photo_approved` / `profile_photo_rejected`) | `moderationActions` | **Not affected.** Separate period (24 months proposed in `RETENTION_MATRIX.md`). |
| Never-submitted uploads | `quarantine/profilePhotos/` | Already deleted after 7 days (existing job) |

### Verification documents (180 days after the decision)

| Record | Location | Affected? |
|---|---|---|
| The uploaded ID document | Storage `verificationDocuments/{uid}/{requestId}/…` | **Deleted** |
| Legacy student-ID upload | Storage `studentIds/{uid}` (via `idCardUrl`) | **Deleted** |
| The request's document references | `verificationRequests/{id}`: `documentPath`, `idCardUrl` | **Removed**; `documentsDeletedAt` is added |
| **The decision itself** (status, date, college, reviewer) | `verificationRequests/{id}` and the user's verified status | **Kept.** "Verified" stays valid and provable. |
| Pending requests | — | **Never** |
| Achievement certificates | Storage `achievementCertificates/…` | **Not included.** A separate decision is needed. |

## Implementation (prepared, NOT active)

> **Out of scope: achievement certificates.** They are preserved until legal review (owner decision, 2026-11-29). Neither sweep selects them: the verification sweep only removes `verificationDocuments/{uid}/…` and `studentIds/{uid}` paths, even if a record pointed elsewhere. Don't add them to either sweep (`RETENTION_MATRIX.md`, `LEGAL_DECISIONS_REGISTER.md` C8).
>
> **Phase 2E:** the verification sweep now **claims** each record in a transaction (`purgeStartedAtMs`) before deleting its files, the same pattern as the evidence purge. A hold can't be placed mid-purge, and the claim is cleared once the documents are gone, so the decision record can still be held afterwards. Photo-review submissions on hold also keep their review image through every decision (F7).
>
> **Legal holds (Phase 2B):** Admins can now place and release holds on both record types, with a required reason and an atomic audit entry (`LEGAL_HOLD_WORKFLOW.md`). The verification sweep re-reads each record right before deleting its files, so a hold placed mid-run still wins. The sweeps remain unscheduled and the periods pending legal approval.

- **Module:** `functions/functions/retentionDraft.js`
  - `makePhotoReviewRetention`, `makeVerificationDocRetention`.
  - **Dry run by default:** they return the list of what *would* be affected and change nothing.
  - A real run requires `{ dryRun: false, confirm: 'DELETE-PHOTO-REVIEW-RECORDS' }` or `'DELETE-VERIFICATION-DOCUMENTS'`.
  - It is **not** imported by `index.js` and **not** part of `scheduledRetentionCleanup` (a test asserts this).
- **Safeguards:**
  - only final decisions;
  - `legalHold === true` is always skipped;
  - only the user's own paths;
  - transactional, re-checking the record before deleting;
  - idempotent (`documentsDeletedAt`);
  - batches of at most 500.
- **Tests:** `tests/rules/launch-prep.emulator.test.mjs`, 6 tests — dry run, the confirmation guard, exact eligibility, legal hold, the published picture kept, the decision kept, idempotency, not wired.

**Activation, after legal approval:**
1. Add an Admin control to set or clear `legalHold` on a submission or verification request (today only moderation evidence has holds).
2. Run a **dry run** against production (read-only) and review the counts.
3. Add both sweeps to `scheduledRetentionCleanup` with the confirmation constants, and deploy.
4. Publish the Privacy Policy text (`PRIVACY_POLICY_DRAFT.md` §6, marked *pending legal approval*).

## Legal and policy considerations (for the lawyer)

- **Purpose limitation** (India DPDP Act 2023; GDPR if EU users): both periods must be justified by purpose.
  - Photo-review records: handling questions about a rejection and spotting repeat abuse.
  - Verification documents: answering challenges to a decision.
- **Appeals and disputes:**
  - There's no formal in-app appeal flow yet (`TERMS_LAUNCH_BLOCKERS.md` #8).
  - If one is added, its window must end **before** these periods, or open appeals must set a legal hold.
- **Legal hold:** records tied to an investigation, legal request or dispute must be excluded (built in through the `legalHold` flag; it needs the Admin UI above).
- **Account deletion** (`accountDeletion.js`, checked in code):
  - It **does** delete verification documents (`verificationDocuments/{uid}/`, `studentIds/{uid}`) and `verificationRequests` immediately.
  - It does **not** delete photo-review records (`profilePhotoSubmissions`, any leftover `photoReviews/` copy, `profilePhotoStatus`): today they outlive the account. The 90-day sweep would end that eventually.
  - **Decision for you / the lawyer:** whether account deletion should also remove them at once (a small, separate code change; not made here, so existing behaviour is unchanged).
- **Backups:** deleted items remain in backups for up to 14 days (`BACKUP_RECOVERY_PLAN.md`). The policy wording covers this.
- **Regulatory or contractual duties** to keep identity documents longer (e.g. with a partner college): none known; confirm.
- **Audit-log period** (separate) should be decided together, so the records stay consistent.
