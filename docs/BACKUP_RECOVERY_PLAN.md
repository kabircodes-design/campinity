# Backup and recovery plan (decided; prepared, NOT enabled)

**Decision 2026-11-29: automated database backups — yes.** Nothing has been created or enabled. Every command below is for the owner to run **after explicit approval**.

**Current production state** (last checked read-only on 2026-11-21; re-check before enabling):
- Firestore `(default)` in **asia-south1**.
- PITR **off**, delete protection **off**, no scheduled backups.
- Cloud Storage default bucket: object versioning not confirmed. Soft-delete status not confirmed (new buckets get a 7-day soft-delete policy by default).

**Consequence today:** an accidental bulk delete, a bad migration or backfill, or a compromised Admin credential could destroy data permanently.

## Recommended configuration

| # | Measure | Protects against | Setting | Cost driver |
|---|---|---|---|---|
| 1 | **Delete protection** on the database | Deleting the whole database by mistake or by a compromised account | on | Free |
| 2 | 💲 **Point-in-time recovery (PITR)** | Bad deploys, bad scripts (e.g. the private-community backfill), mass deletion: recover any document as of any minute in the last **7 days** | 7-day window (fixed) | PITR storage, about **$0.15 / GiB-month** of retained versions |
| 3 | 💲 **Scheduled backups** | Problems found after more than 7 days; disaster recovery | **Daily, keep 14 days** (+ optional weekly, keep 8 weeks) | Backup storage, about **$0.03 / GiB-month**; each restore about **$0.20 / GiB** |
| 4 | 💲 **Cloud Storage soft delete** (versioning only if needed) | Accidentally deleted files (photos, documents) | Soft delete **7 days** | Storage of deleted objects for the window |
| 5 | Before **every** migration or backfill: a one-off **export** of the affected collections | An exact rollback of a single operation | `gcloud firestore export … --collection-ids=…` | Small, temporary |

**Prices** are converted from Google's published per-GiB-hour rates (× 730 hours). Google's pages state units inconsistently, so **confirm on the live price list before approving**: [Firestore pricing](https://cloud.google.com/firestore/pricing), [Firestore Enterprise pricing](https://cloud.google.com/firestore/enterprise/pricing), [PITR overview](https://firebase.google.com/docs/firestore/pitr).

**At Campinity's current, small scale** (a database well under 1 GiB): items 2–4 come to **cents to a few dollars per month**. They grow linearly with data size.
- PITR (7-day window): roughly the database size × $0.15/GiB-month.
- Daily backups kept 14 days: up to about 14 × the database size × $0.03/GiB-month; each backup is billed by its retained size.

**Not recommended now:**
- Nightly full copies of Storage to a second bucket. They double storage cost and keep **deleted private media** for longer, which conflicts with the deletion promises. Soft delete covers accidental deletion. Revisit when a regional-disaster requirement exists.

### Why Storage is handled separately
- Firestore backups and PITR contain **documents only, not Storage files**.
- Files are recoverable only through Storage soft delete or versioning, for the configured window.
- A restored database can therefore reference files deleted more than 7 days earlier. The app already handles missing media (default avatars, the "unavailable" placeholder).

## Commands (owner runs them after approval; `PROJECT=campinity-app` — confirm the id)

```bash
# 1 Delete protection
gcloud firestore databases update --database='(default)' --delete-protection --project=$PROJECT
# 2 PITR (7 days)
gcloud firestore databases update --database='(default)' --enable-pitr --project=$PROJECT
# 3 Scheduled backups: daily, 14 days (and optional weekly, 8 weeks)
gcloud firestore backups schedules create --database='(default)' --recurrence=daily --retention=14d --project=$PROJECT
gcloud firestore backups schedules create --database='(default)' --recurrence=weekly --day-of-week=SUN --retention=8w --project=$PROJECT   # optional
# 4 Storage soft delete (confirm the bucket name)
gcloud storage buckets update gs://<default-bucket> --soft-delete-duration=7d
# 5 Before a migration
gcloud firestore export gs://<backup-bucket>/pre-<name>-<date> --collection-ids=<ids> --project=$PROJECT
```

**IAM:** scheduled backups need no new service account. Whoever runs restores needs `roles/datastore.owner` (or Backup and Restore Admin) on the project. Don't grant it broadly.

## Restore runbooks

- **A document or collection mistake within 7 days (PITR):**
  - Read at a past time with the Admin SDK (`readTime`), or `gcloud firestore export --snapshot-time=<RFC3339, whole minute> gs://…`.
  - Re-import **only** the affected documents with a reviewed script.
  - Never restore over the live database blindly.
- **Disaster, or a problem older than 7 days (backups):**
  - `gcloud firestore backups list --location=asia-south1`
  - `gcloud firestore databases restore --source-backup=<backup> --destination-database=restored-<date>`
  - A restore **always creates a new database**. Verify it, then copy the needed data back with a script, or switch the app over (a config change and a release, so a planned outage).
- **A deleted Storage file (soft delete):**
  - `gcloud storage ls --soft-deleted gs://<bucket>/<path>`
  - `gcloud storage restore gs://<bucket>/<path>#<generation>`
- **Afterwards, every time:** record what happened, the time to restore, and what was lost.

## Limitations and recovery objectives

- **RPO** (data loss): about 1 minute within 7 days (PITR), otherwise up to 24 hours (daily backup).
- **RTO** (time to recover): hours, mostly verification and copying back.
- Backups don't include Firebase Auth accounts (managed by Google), Storage files (see above), Cloud Logging, or Functions code (that's in Git).
- **Privacy interplay:**
  - Deleted user data stays in PITR, backups and soft-deleted files for up to their window (**up to 14 days** with the setup above).
  - The Privacy Policy text is prepared (`PRIVACY_POLICY_DRAFT.md` §6, marked *pending activation*). It must be published **when** backups are enabled.
  - The live in-app policy still correctly says there are no backups today.

## Testing requirements (before launch, then quarterly)

1. **After enabling:** `gcloud firestore backups schedules list`; confirm the first backup exists the next day.
2. **Restore drill:** restore the latest backup into `restore-drill-<date>`, spot-check about 10 known documents, record the time taken, then **delete the drill database** (it's billed while it exists).
3. **PITR drill:** in a scratch collection, write → delete → recover the document from 5 minutes earlier.
4. **Storage drill:** delete a test file and restore it from soft delete.
5. Record the results below.

**A local rehearsal** of the procedure is possible with `firebase emulators:export` / `--import`. It does not test Google's backup service.

## Appendix: drill log

_(none yet)_
