# Public-profile email exposure: findings and migration plan

**Status:** prepared, not executed. Nothing in this document has been run against production.

## Findings (code audit, 2026-11-21)

1. **Every user's profile document (`users/{uid}`) is readable by any signed-in user.** Any field stored there is effectively visible to everyone with an account. That is by design, since profiles are public inside the app.
2. **The live web app still writes the email onto every new profile.**
   - On `origin/main`, `createInitialUserDoc()` writes `email: email || ''`.
   - So the problem is still growing; it isn't only old accounts.
   - The release branch no longer writes it.
3. **Changing your email re-exposed the new address.** `ChangeEmailPage` copied the new address into the public profile whenever an old `email` field existed.
4. **The rules allowed both:**
   - creating a profile that contains your own Auth email;
   - later changing that field to your verified Auth email.
5. **Nothing actually needs the field:**
   - Sign-in, password reset and verification all use Firebase Auth's copy.
   - Admin search uses username and display name.
   - No screen reads another user's `users.email`.

## Fixed in the release branch (takes effect only when deployed)

| Change | Effect |
|---|---|
| `createInitialUserDoc` | No email on new profiles. Already in the release branch. |
| `ChangeEmailPage` | On an email change, **removes** a leftover public `email` field instead of copying the new address into it. |
| `firestore.rules`, profile create | A new profile may not contain `email` at all. |
| `firestore.rules`, profile update | An existing `email` may stay unchanged or be removed by its owner. It can never be added or changed. |

**Deploy-order requirement.** The new web build must be live **before or together with** the rules. The current production signup writes `email`, so the stricter create rule would make signup fail on the old build. Any old Android build would also fail at signup and must be updated.

Tests:
- `tests/rules/notices.emulator.test.mjs` covers the stricter rule.
- `tests/rules/email-migration-script.emulator.test.mjs` runs the real script on the emulator.

## Migration tool: `functions/scripts/migrate-public-email.cjs`

It runs in three phases, one at a time. **The default is a read-only dry run.**

| Phase | What it does when run with `--execute --confirm=<project>` |
|---|---|
| `copy` | Copies `users/{uid}.email` to `users/{uid}/private/account.email`, which only the owner can read and only the server can write. It never overwrites a different private value; that case is flagged as a conflict. |
| `remove` | Deletes `users/{uid}.email`, but only where a matching private copy exists. Without a copy, it is blocked. |
| `restore` | Rollback: puts the public field back from the private copy. |

Safety, all verified on the emulator:
- The dry run writes nothing.
- Output is counts plus the uids of flagged accounts. No email address is ever printed.
- Writing needs both `--execute` and `--confirm=<project>`.
- Re-running a phase is a no-op.

## Step 1: read-only production dry run (needs your approval)

**Prerequisite.** The new web build and the new rules are live, so no new exposures appear while the migration runs.

**Credentials.** The script uses Application Default Credentials. On the owner's laptop:

```bash
gcloud auth application-default login        # sign in as the project owner
node functions/scripts/migrate-public-email.cjs --project=campinity-app --phase=copy
```

- No `--execute` means nothing is written.
- **Cost:** about two document reads per user (the profile plus its private doc). No billing change.
- **Output to expect:**
  - `copy: N` is the number of accounts whose email is currently public.
  - `skip:no-public-email` is the number already clean.
  - Conflicts are listed by uid for manual review.

## Later steps (each needs separate approval)

1. **Backup.** Point-in-time recovery is off, so first export `users` with `gcloud firestore export gs://<bucket>/email-migration --collection-ids=users`. This uses a small amount of Cloud Storage, so approve it separately.
2. Run `--phase=copy --execute --confirm=campinity-app`, then re-run the dry run; `copy` should now be 0.
3. Dry run `--phase=remove`. Check that `blocked` is 0 and conflicts have been reviewed.
4. Run `--phase=remove --execute --confirm=campinity-app`, then re-run the dry run. Every account should report `skip:already-removed` or `skip:no-public-email`.
5. **Rollback, if anything is wrong:** `--phase=restore --execute --confirm=campinity-app`.

## Decision needed

Should the private copy be kept long term? Firebase Auth already holds every address, so the copy exists mainly to make rollback possible.

- **Option A:** keep it.
- **Option B:** delete the private copies about 30 days after a successful removal.
