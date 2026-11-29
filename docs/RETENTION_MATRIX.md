# Retention matrix: decisions needed

**Status:** proposal. None of the periods below is implemented. Each needs the owner's decision first; once a period is approved it can join the existing hourly `scheduledRetentionCleanup` job at no extra scheduler cost.

**Already decided and prepared (not deployed):**
- Expired stories: deleted 7 days after expiry.
- Radar locations: deleted 1 hour after the last update.
- Moderation-quarantine photos: deleted after 7 days.
- Media files: deleted when their message, post, listing or Lost & Found item is deleted.
- Account deletion: as described in `functions/functions/accountDeletion.js`.
- **Also in the same hourly job** (Phase 2C audit; owner to confirm as decided, D11): moderation evidence deleted **180 days** after capture unless on legal hold; unanswered call rings expired after 2 minutes.

**Proposed (2026-11-29), pending legal approval; prepared but not scheduled:** photo-review records 90 days after the final decision, and verification documents 180 days after the decision. See `RETENTION_DRAFT_PHOTO_AND_VERIFICATION.md`.

**Phase 2E re-audit of every automated deletion path:** `PHASE_2E_COMPLETE_READINESS_REPORT.md` §7. No automated path deletes achievement certificates; legal holds are respected by every cleanup that can touch held records.

**Preserved, pending legal approval (owner decision, 2026-11-29): achievement certificates.**
- What: the files under `achievementCertificates/{uid}/…`, and their records in `users/{uid}/achievementSubmissions` and `users/{uid}/verifiedAchievements` (pending, approved and rejected alike).
- Rule: **kept until legal review approves a retention policy.**
  - No automatic deletion exists, none is scheduled, and none may be added without that approval.
  - Certificates are **not** part of the 90-day (photo-review) or 180-day (verification-document) draft sweeps.
  - An Admin rejection doesn't delete the file either.
- Test-enforced: `tests/release-prep.test.jsx` (no retention module references certificates) and `tests/rules/legal-holds.emulator.test.mjs` (both draft sweeps run for real and leave certificates untouched).
- Still user-initiated (unchanged; decision C9 in `LEGAL_DECISIONS_REGISTER.md`):
  - account deletion removes the user's certificates (`accountDeletion.js`);
  - Storage rules allow the owner to delete their own certificate file. No app screen offers this.

Legal note: India's DPDP Act 2023 (and the GDPR, if EU users are expected) favours keeping personal data only as long as needed for its purpose. Moderation and security records can justify longer periods. Confirm the chosen periods with legal advice before publishing them in the Privacy Policy.

| Data | Today | Option A (shorter) | Option B (recommended) | Option C (longer) | What "expire" does | Notes |
|---|---|---|---|---|---|---|
| **Reports**: resolved / dismissed | Forever | 6 months after resolution | **12 months after resolution** | 24 months | Delete the report doc; the admin audit-log entry stays | Pending reports are never auto-deleted. Repeat-offender history lives in the audit log and on the user's moderation status. |
| **Admin audit log** (`moderationActions`) | Forever | 12 months | **24 months** | 5 years | Delete entries older than the period | Security and accountability record. Contains uids and actions, no message content. |
| **Notifications** (`users/{uid}/notifications`) | Forever | 30 days | **90 days** | 1 year | Delete notifications older than the period | Read and unread alike. Unread counts adjust automatically. |
| **Points / XP log** (`xpLog/{uid}/entries`) | Forever | 90 days | **12 months** | Keep | Delete entries older than the period. Totals, levels and badges in `userProgress` / `userBadges` are kept. | Entries only serve daily caps and dedupe, so old ones aren't needed. |
| **Call records**: 1:1 (`calls`) and group (`groupCalls`) | Forever after the call ends | 24 hours after end | **7 days after end** | 30 days | Delete signalling docs and sub-collections | Chat "call" bubbles are separate messages and stay with the chat. |
| **Marketplace listings** | Forever; no sold state | 60 days after posting | **90 days after posting, owner can renew** | 180 days | Hide on expiry; delete 30 days later (its photo is removed by the delete trigger) | Needs a small UI change: an "expires in N days, renew" notice. |
| **Lost & Found items** | Forever | 30 days | **60 days after posting, or 14 days after "resolved"** | 120 days | Same as Marketplace | Same UI note. |

## Implementation notes (once periods are approved)

- Each item is a small module in `retentionCleanup.js` with an emulator test, run by the existing hourly job.
- New queries on timestamp fields (`createdAt`, `resolvedAt`, `endedAt`) use single-field indexes, which Firestore creates automatically, so no new composite indexes are needed.
- Notifications and XP-log cleanup cut across all users (collection-group queries), so each needs one index override, deployed with the indexes.
- Cost: reads and deletes proportional to the expired data, inside the free tier at the current scale. No new scheduler jobs.
