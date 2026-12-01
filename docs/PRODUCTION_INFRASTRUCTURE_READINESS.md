# Production infrastructure readiness

**Read-only.** No production setting, data, rules, function or deployment was changed in Phase 2. Facts come from read-only CLI listings (2026-12-01) and the earlier inventory.

Legend: ✅ ok · ⚠️ risk · 👤 owner decision · 🚀 needs approval (exact command given)

| Area | Current state | Action |
|---|---|---|
| Website hosting | Vercel; production `main` = `f138f7c` at `https://campinity-app.vercel.app`; previews behind Vercel login | 👤 custom domain (e.g. the `campinity.in` domain the email code references) — add it in Vercel and update DNS 🚀 |
| Custom domain for links | None. Password-reset and verification links use Firebase's hosted handler (`campinity-app.firebaseapp.com`). | 👤 optional branded `/auth/action` (another branch) + Firebase action URL change 🚀 |
| Firebase Auth email | Firebase built-in templates/sender | 👤 customize the sender name/templates; a custom SMTP domain needs DNS verification 🚀 |
| Email sender (Resend) | Functions `createEmailVerification`/`resendEmailVerification` deployed with `RESEND_API_KEY`; the default sender `verify@campinity.in` requires a verified domain at Resend | ⚠️ confirm the domain is verified, or that this path is unused (the app uses Firebase verification) |
| Firestore rules | Deployed 2026-11-15; the release package (Phase 1) tightens `verificationRequests` | 🚀 `firebase deploy --only firestore:rules,storage --project campinity-app` (after the website) |
| Storage rules | Deployed 2026-09-21; the release tightens `verificationDocuments` | same command |
| Cloud Functions | **52 deployed from two sources** (39 Node 22 from `feature/premium-website`, 13 Node 20 from main). This branch's source has 44. A **full** deploy from this branch would **delete 8**: `adminGetDashboard`, `adminGetReportContext`, `adminGetSystemHealth`, `adminGetUserDetail`, `adminSearchUsers` (feature-branch admin tools) and the 3 legacy passcode functions. | ⚠️ **Only ever deploy named functions** (`--only functions:a,functions:b`). 👤 decide the single source of truth for Functions and align the runtime (Node 22). Rollout: `ADMIN_SECURITY_AUDIT.md` §6. |
| Function secrets | `OPENAI_API_KEY`, `RESEND_API_KEY` in Secret Manager | ✅ (values never in the repo) |
| Firestore location | `asia-south1` (Mumbai) | ✅ |
| Storage bucket | `campinity-app.firebasestorage.app`, US-EAST1 | 👤 data-residency note in the Privacy Policy |
| Backups | **No point-in-time recovery, no backup schedules** | ⚠️ 🚀 recommended: `gcloud firestore databases update --database='(default)' --enable-pitr --project=campinity-app` and a daily schedule: `gcloud firestore backups schedules create --database='(default)' --recurrence=daily --retention=7d --project=campinity-app` (costs apply) |
| Crash reporting | None in the app (no Crashlytics/Sentry) | 👤 add Firebase Crashlytics (Android/iOS native) or Sentry (web + Capacitor) before launch |
| Monitoring / alerts | Cloud Logging only (30 days) | 👤 🚀 budget alerts + error-rate alerting in Cloud Monitoring; uptime check on the website |
| API key restrictions | Not verified in this phase (Console-only setting) | 👤 check the Web API key: HTTP referrers should include the production domain(s), `https://localhost/*` (Android) and the iOS origin; Android key restricted to package + SHA-1 |
| App Check | Not enforced (`verifications.app: MISSING` in emulator logs; callables accept requests without it) | 👤 consider App Check (Play Integrity / App Attest / reCAPTCHA) after launch stabilizes 🚀 |
| GitHub | Repository **public**; `main` **unprotected** | ⚠️ 👤 decide visibility; 🚀 protect `main` (require PRs, no force-push). No change was made. |
| Firebase project access | Two human `roles/owner` accounts (from the earlier inventory) | 👤 confirm both are yours/intended; use least privilege for any collaborator |
| App registrations | Firebase: **Android** (`com.campinity.app`) and **Web**. **No iOS app.** | 🚀 add an iOS app (`com.campinity.app`) when starting iOS builds; add SHA fingerprints to the Android app for Google sign-in |
| Admin owner allowlist | Requires `platformAdmins/{ownerUid}` | 👤 verify it exists before deploying the Phase 2 admin functions |

## Order of operations for launch (each step needs approval)

1. Push this branch and check the Vercel Preview.
2. Fast-forward `main` → the website deploys. Smoke test.
3. Firestore + Storage rules (Phase 1 package).
4. Admin and Radar functions, **named only** (Node runtime aligned).
5. Delete the 3 legacy passcode functions.
6. Backups + monitoring.
7. Store work: Android signing/AAB, store listings, Data Safety; iOS via a cloud Mac.
