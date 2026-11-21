# Campinity security risk register

**As of:** 2026-11-21, branch `release/approved-ui` (local, not deployed). **"Fixed (local)"** means it is fixed in the release branch and tested on emulators, but **not yet live**: production still carries the risk until the approved deployment.

**Severity:** Critical / High / Medium / Low, based on impact × likelihood for a student social app before launch.

| ID | Risk | Severity (now in prod) | Status | Mitigation / next step | Needs |
|---|---|---|---|---|---|
| R1 | Any signed-in user can read every Radar user's **exact coordinates** (`radarLocations` readable by all) | **Critical** | Fixed (local): owner-only rules; server-only writes; distances rounded to 50 m; jump check; 1 h retention | Deploy rules + functions + new web/Android build | Deploy approval |
| R2 | **Account deletion fails for every user** after partly deleting their data | **Critical** | Fixed (local): server-side, resumable `deleteMyAccount` | Deploy function + index + rules + new clients | Deploy approval |
| R3 | **Public email** on profiles: older accounts, **and every new sign-up** on the live web build | **High** | Fixed (local) for new data; migration prepared, **not run** | Deploy new web **before or with** the rules; then dry run, copy, remove (`EMAIL_MIGRATION_PLAN.md`) | Deploy + migration approval |
| R4 | Group members can delete a group or remove every other member; one side can wipe a 1:1 chat; "Delete request" broken | **High** | Fixed (local) | Deploy rules | Deploy approval |
| R5 | Who viewed a story / who liked it readable by everyone | Medium | Fixed (local): owner and viewer/liker only; server-kept like count | Deploy rules + trigger; old records: see R12 | Deploy approval |
| R6 | Private chat media and Close Friends story media downloadable by path by any signed-in user | **High** | Fixed (local) with cross-service Storage rules | Deploy needs the "Firebase Rules Firestore Service Agent" role, **or** replace with the design's Option A (owner-only paths) | IAM approval |
| R7 | **Bearer download URLs**: a leaked link to a private photo or story works forever, for anyone, signed out | **High** | Design (Option A: signed URLs + token removal) | `SECURITY_HARDENING_DESIGN.md` §1 | IAM: Token Creator; phased rollout |
| R8 | **Blocked users** can still get story media (public story in Firestore; any story through old links) | Medium | Design (§2) | Block check in `getPrivateMediaUrls`; optional public-story block filter | Decision + R7 |
| R9 | Admin-hidden listings and removed Lost & Found items are still readable by any signed-in user; their photos still public | Medium | Design (§4.3) | Rules + move photo to evidence | Approval |
| R10 | Admin-removed story media left behind with a live link | Medium | Design (§4.2 / F6) | `onStoryDeletedCleanup` + evidence | Approval |
| R11 | No **moderation evidence** retention: removed content is gone (appeals and legal requests can't be answered) | Medium | Design (§4) | Private evidence store with retention and audit | Retention-period decision + Privacy Policy |
| R12 | Old likes and views without an owner field; like counts on pre-deploy stories | Low | Plan (§3, M0 = no migration) | Ages out within 24 h of visibility; cleanup after 7 days | Decision (M0/M1) |
| R13 | `moderateProfilePhoto` likely **fails in production** (no signing permission); unverified users' photo uploads stuck in REVIEW | Medium (functionality and moderation gap) | Open | Token Creator grant (same as R7), or switch to byte download; verify on the device | IAM approval or code change |
| R14 | OpenAI photo moderation has never been verified end-to-end; photos are sent to a third party | Medium (privacy/compliance) | Open | Decide keep or remove; disclose in the Privacy Policy | Decision |
| R15 | **No App Check**: callables and Firestore usable by scripted clients with any valid account (abuse, cost, scraping) | Medium | Open | Add App Check: Play Integrity (Android, free) + reCAPTCHA Enterprise (web; free tier, then billed). Monitor first, then enforce | Decision (billing for web attestation) |
| R16 | **No backups**: point-in-time recovery off, no scheduled exports, delete protection off | Medium (availability/integrity) | Open | Enable PITR (billed storage) or scheduled exports; enable delete protection (free) | Billing approval |
| R17 | Admin password exposure incident: rotation pending | Medium | Tool ready and tested (`rotate-password`, devices preserved) | Owner runs it on their laptop | Owner action |
| R18 | Verification documents kept forever after review | Medium (privacy) | Open | Retention period, then scheduled deletion | Decision (period) |
| R19 | Other retention gaps: reports, audit log, notifications, XP log, calls, listings, Lost & Found | Low–Medium | Proposal (`RETENTION_MATRIX.md`) | Approve periods, then add to the hourly job | Decision |
| R20 | **Deploy-order breakage**: the new rules refuse the old web build's sign-up (email) and likes (owner field); old Android builds lose Radar distances, likes and new story uploads | High (if mis-ordered) | Documented | Ship web first or together; Android update before or with; checklist order | Process |
| R21 | Cross-service rules (if kept) bill a Firestore read per private-media download | Low (cost) | Documented | Option A removes it | Decision |
| R22 | TURN not configured: calls can fail behind strict networks (availability, not security) | Low | Prepared function, secrets not set | Cloudflare TURN secrets (paid beyond free tier) | Billing decision |
| R23 | Privacy Policy incomplete: currently a summary that is inaccurate in places | High (compliance, Play Store) | Draft, Phase C pending | Finish after the decisions above | Owner + legal review |
| R24 | Dependency vulnerabilities not audited for this release | Unknown | Open | `npm audit` (app, functions, admin app) before release; review | Approval to run |
| R25 | Signed URLs (Option A) can be shared during their 10-minute lifetime | Low | Accepted risk (design) | Short TTL; no persistence; re-check on each request | — |
