# Campinity security risk register

**As of:** 2026-11-22, branch `release/approved-ui` (local, **not pushed, not deployed**).

**Status meanings:**
- **Fixed (local):** fixed in the release branch and tested on the emulators. Production still carries the risk until the approved deployment (`RELEASE_CHECKLIST.md`).
- **Needs prod verification:** the fix depends on something emulators can't prove; it must be checked on production after deployment.

**Severity:** Critical / High / Medium / Low, based on impact × likelihood for a student social app before launch, rated against **production as it is today**.

| ID | Risk | Severity (prod now) | Status | Mitigation / next step | Needs |
|---|---|---|---|---|---|
| R1 | Any signed-in user can read every Radar user's **exact coordinates** | **Critical** | Fixed (local): owner-only rules, server-only writes, distances in 50 m steps, anti-teleport check, 1 h retention | Deploy rules + functions + new web/Android | Deploy approval |
| R2 | **Account deletion fails** after partly deleting data | **Critical** | Fixed (local): server-side, resumable `deleteMyAccount` (policy unchanged) | Deploy function + rules + new clients | Deploy approval |
| R3 | **Public email** on profiles (older accounts and every new web sign-up) | **High** | Fixed (local) for new data. Migration script improved and tested on the emulator only; **not run** | Deploy web before/with rules; then dry run, export, copy, remove (`EMAIL_MIGRATION_PLAN.md`) | Deploy + migration approval |
| R4 | Group members can delete a group / wipe a chat; "Delete request" broken | **High** | Fixed (local) | Deploy rules | Deploy approval |
| R5 | Who viewed / liked a story readable by everyone | Medium | Fixed (local): owner and viewer/liker only; server-kept like count | Deploy rules + trigger | Deploy approval |
| R6 | Private chat/story media downloadable by path by any signed-in user | **High** | Fixed (local), Option A: Storage reads are **owner-only**; everyone else gets a 10-minute server-authorised URL. Chat **uploads** still check chat membership (cross-service rule) | Deploy storage rules + functions. Grant **"Firebase Rules Firestore Service Agent"** or chat uploads are refused | IAM approval |
| R7 | **Permanent bearer links**: a leaked private photo/story link works forever, even signed out | **High** | Fixed (local) **for new uploads**: paths stored instead of links; tokens stripped on upload (`onPrivateMediaFinalized`); short-lived URLs via `getPrivateMediaUrls` (V4 signed URL if signing works, else HMAC `mediaProxy`). **Old files keep their links** until `revoke-media-tokens.cjs` runs | Deploy; verify token stripping on **one** production object; then run the revoke script (dry run first) | Approval to run the revoke script; IAM optional (signing) |
| R8 | **Blocked users** could get story media, public stories included | Medium | Fixed (local): blocks enforced both ways in `getPrivateMediaUrls`, story rules (public too) and the feed | Deploy | Deploy approval |
| R9 | Admin-hidden listings / removed Lost & Found readable by anyone; photos public | Medium | Fixed (local): hidden listings move to server-only `hiddenProducts`; removed items owner-only; photos copied to evidence | Deploy rules + functions | Deploy approval |
| R10 | Admin-removed story media left behind with a live link | Medium | Fixed (local): `onStoryDeletedCleanup` + evidence copy | Deploy | Deploy approval |
| R11 | No **moderation evidence** for appeals/legal requests | Medium | Fixed (local): private evidence (180 days, legal hold, admin-only viewing with audit); disclosed in the Privacy Policy draft | Deploy; publish the policy text | Deploy + policy approval |
| R12 | Old likes/views without an owner field | Low | Decided: **no migration** (M0); they age out with the stories (7 days after expiry) | — | — |
| R13 | `moderateProfilePhoto` fails in production (no signing permission) | Medium | Fixed (local): no URL signing (photo bytes to the provider; token URL for the approved avatar) | Deploy; **verify one upload on production** | Deploy approval |
| R14 | OpenAI photo moderation unverified; photos go to a third party | Medium | Open (decision) | Keep or remove; disclosed in the draft | Decision |
| R15 | **No App Check**: scripted abuse with any valid account | Medium | Prepared (local): web client monitor-only (off without a site key); server switch `APP_CHECK_ENFORCE` (off); Android provider not installed | `APP_CHECK_ROLLOUT.md`: register providers, monitor 1–2 weeks, then enforce | Decision + possible billing |
| R16 | **No backups** (PITR off, no exports, no delete protection) | Medium | Plan ready (`BACKUP_RECOVERY_PLAN.md`), nothing enabled | Delete protection (free) now; PITR/backups need billing | Billing approval |
| R17 | Admin password exposure: rotation pending | Medium | Tool ready and tested | Owner runs it | Owner action |
| R18 | Verification documents kept forever | Medium (privacy) | Open | Choose a period, add to the hourly job | Decision |
| R19 | Retention gaps: reports, audit log, **notifications**, XP log, calls, listings, Lost & Found | Low–Medium | Partly fixed (stories, Radar, quarantine, evidence, stale call rings). Others: proposal (`RETENTION_MATRIX.md`) | Approve periods | Decision |
| R20 | **Deploy-order breakage** between new rules/functions and old clients | High (if mis-ordered) | Documented with exact order (`RELEASE_CHECKLIST.md` §3) | Follow the order; web first; Android update promptly | Process |
| R21 | Cross-service Storage rule bills a Firestore read per chat upload | Low (cost) | Accepted: only uploads (not downloads) use it now | — | — |
| R22 | TURN not configured: calls can fail on strict networks | Low | Prepared function, secrets not set | Cloudflare TURN secrets | Billing decision |
| R23 | Privacy Policy incomplete / inaccurate | High (compliance, Play Store) | Draft updated for this release; open **[DECISION]** items remain | Owner + legal review; publish only after deploy | Owner |
| R24 | Dependency vulnerabilities | Medium | Audited: app 20 → 8, functions 15 → 10 (no high/critical left in functions). Remaining need major upgrades | Plan the major upgrades separately | Approval for breaking upgrades |
| R25 | Short-lived URLs can be shared during their 10-minute life | Low | Accepted (design) | Short TTL; re-authorised on every request; proxy key rotation revokes all | — |
| R26 | **Forged notifications**: any signed-in user could write any notification (fake name/photo/text/link) into anyone's inbox; system types (badge/level/streak) spoofable; notification block check never worked | **High** | Fixed (local): clients can't create notifications; the server engine creates them from real data, checks blocks both ways, deleted/suspended accounts, preferences; links computed locally, never trusted from the document | Deploy rules + functions + web together (old clients' writes then fail silently, as designed) | Deploy approval |
| R27 | Notification **spam/duplicates** (like/unlike, retries, mass announcements by any member) | Medium | Fixed (local): grouping + deterministic ids (idempotent retries); community announcements only by owner/admins (rules + server check); muted communities respected | Deploy | Deploy approval |
| R28 | Push privacy: message text and caller names on the lock screen | Low | Mitigated: "Show message previews" off removes text from pushes; quiet hours | — | — |
| R29 | Notification **preferences on the public profile** (quiet hours/time zone readable by all) | Low | Fixed (local): new settings stored owner-only (`users/{uid}/settings/notifications`); old switches still honoured | Deploy rules | Deploy approval |
| R30 | Call decline link abuse | Low | Mitigated: HMAC token bound to call + callee, 2-minute expiry, only moves a *ringing* call to declined | Key in `serverSecrets/callActions` (rotate to revoke) | — |
| R31 | **FCM/production push untested**: emulators can't send real pushes; Android incoming-call ring not yet tested on a device | Medium (functionality) | **Needs prod verification** | Device test steps in the final report; test with two real test accounts after deploy | Approval to deploy + device time |
| R32 | Android platform limits for calls: no push after **force-stop**; full-screen alert needs user permission on Android 14+; heavy battery savers can delay pushes | Medium (functionality) | Documented; heads-up fallback; settings link via the JS bridge | Explain in onboarding/FAQ | — |
| R33 | Web push not implemented (browser users only get in-app notifications) | Low | Documented | Future: service worker + VAPID key | Decision |
| R34 | Old in-app notifications written by clients before the release (could contain forged text) | Low | Rendered with locally computed links; owners can delete them | Optional cleanup with the retention job | Decision |
