# Backup and recovery plan (prepared, not enabled)

**Current state (checked 2026-11-21, read-only):**
- Firestore `(default)` is in **asia-south1**.
- **Point-in-time recovery: disabled.**
- **Delete protection: disabled.**
- Scheduled backups: none configured to our knowledge.
- Cloud Storage: no object versioning confirmed.

**Consequence:** an accidental bulk delete, a bad migration, or a compromised admin credential could destroy data permanently.

Nothing below has been enabled. Items marked 💲 add cost and need the owner's billing approval.

## Recommended setup

| # | Measure | What it protects against | Cost | Command (owner runs, after approval) |
|---|---|---|---|---|
| 1 | **Delete protection** on the database | Someone deleting the whole Firestore database | Free | `gcloud firestore databases update --database='(default)' --delete-protection --project=campinity-app` |
| 2 | 💲 **Point-in-time recovery (PITR)**, 7-day window | Recover any document as it was at any minute in the last 7 days (bad deploy, bad script, mass deletion) | Billed as storage for the retained versions; roughly the size of the database again, at the current small scale | `gcloud firestore databases update --database='(default)' --enable-pitr --project=campinity-app` |
| 3 | 💲 **Scheduled backups**, daily with 14-day retention (weekly with 8 weeks as an alternative) | Longer-term recovery, and disasters beyond 7 days | Billed backup storage, small at current scale | `gcloud firestore backups schedules create --database='(default)' --recurrence=daily --retention=14d --project=campinity-app` |
| 4 | 💲 **Cloud Storage object versioning** with a lifecycle rule that keeps noncurrent versions for 30 days | Recovering accidentally deleted or overwritten files | Storage for old versions, 30 days | `gcloud storage buckets update gs://<default-bucket> --versioning` plus a lifecycle JSON (`daysSinceNoncurrentTime: 30` → Delete) |
| 5 | Before **every** migration: a one-off **export** of the affected collections | Precise rollback of a single operation | Small temporary storage | `gcloud firestore export gs://<bucket>/pre-<name>-<date> --collection-ids=users --project=campinity-app` |

**Retention interplay:** PITR, backups and versioning keep deleted data for their window. The Privacy Policy must say that deleted data can remain in backups for up to that period, for example "up to 14 days in encrypted backups".

## Recovery runbooks

- **Single document or collection mistake (with PITR):** read at a past timestamp using the Admin SDK `readTime`, or export at a point in time with `gcloud firestore export --snapshot-time=...`. Then re-import only the affected documents.
- **Whole-database disaster (with backups):** `gcloud firestore backups list`, then `gcloud firestore databases restore --source-backup=... --destination-database=restored`. Restoring always goes into a **new** database. Verify it, then switch over, or copy data back with a script.
- **Storage file deleted (with versioning):** `gcloud storage ls -a gs://.../path` to list versions, then `gcloud storage cp` the old generation back.
- **Test the plan:** restore a backup into a scratch database once per quarter and record how long it took.

## What changes in the app

Nothing; this is infrastructure only. No code depends on these settings.
