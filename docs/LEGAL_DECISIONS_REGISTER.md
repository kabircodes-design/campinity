# Decisions register — legal, owner and operational (consolidated in Phase 2E, 2026-11-29)

**This is the ONE register of every unresolved decision** from Phases 2B–2E and the earlier reports (`FINAL_LAUNCH_READINESS_REPORT.md`, `SECURITY_RISK_REGISTER.md`, `TERMS_LAUNCH_BLOCKERS.md`, `PRIVACY_POLICY_DRAFT.md`).

- The consolidated table comes first.
- The detail sections A–E further down keep their original IDs and explanations.
- Nothing has been decided, invented or approved on your behalf.

## Consolidated register

**Gate:**

- **Controlled** = blocks controlled deployment (owner's testers).
- **Launch** = blocks public launch only.
- **Later** = can stay open after launch.

| ID | Item | Current implementation (verified in code) | Decision needed | Why it matters | Can proceed without it | Must stay blocked until decided | Gate |
|---|---|---|---|---|---|---|---|
| A1–A2 | Operator legal name; registered/postal address | `{{TBC:operator}}`, `{{TBC:address}}` in `src/legal/terms.js`; Privacy draft placeholders | Provide them | The contracting party in the Terms; legal notices | Deploy; controlled testing | Publishing the Terms and Privacy Policy; Play production listing | Launch |
| A3 | Support / privacy contact email | `VITE_SUPPORT_EMAIL` unset; pages fall back to "Report a problem" | Provide it (then set it in Vercel) | Users' legal contact; Play requires a developer contact | Deploy; testing | Publishing; Play listing | Launch |
| A4 | Production domain | Only `campinity-app.vercel.app` is used anywhere | Keep it, or choose a custom domain | HSTS scope (D10); policy URLs; App Check site key domains | Deploy on vercel.app | Custom-domain HSTS, App Check web key | Launch |
| A5 | Effective date / Terms version | `TERMS_STATUS='draft'`, `TERMS_VERSION='0.1-draft'` | Set when publishing | — | Everything else | Publishing | Launch |
| A6 | Partner-college data duties (keeping IDs or certificates longer) | None known | Confirm there are none, or name them | Verification and certificate retention (C2, C8) | Deploy | Approving C2 / C8 | Launch |
| A7 | Audience (India only, or also EU/other) | — | Decide | Which laws apply (DPDP Act 2023; GDPR) | Deploy | B5, B6 wording | Launch |
| B1–B2 | Governing law; courts / jurisdiction | `{{TBC:law}}`, `{{TBC:courts}}` | Lawyer + you | Enforceability of the Terms | Deploy | Publishing the Terms | Launch |
| B3 | Grievance officer (needed? who? response time) | `{{TBC:grievance}}` | Lawyer + you | Possible statutory duty in India | Deploy | Publishing | Launch |
| B4 | Minimum age; under-age accounts | `{{TBC:min_age}}`; no age gate in the app | Lawyer + you | Consent rules; the Play content rating must match | Deploy; testing with adult testers | Publishing; Play production rating | Launch |
| B5–B6 | Legal basis / consent model; user rights and response time | The Privacy draft makes no compliance claim | Lawyer | DPDP / GDPR compliance | Deploy | Publishing the Privacy Policy | Launch |
| B7–B8 | Liability, disclaimer and licence wording; full review | Plain-language drafts | Lawyer review | Enforceability | Deploy | Publishing | Launch |
| C1 | Photo-review records: 90 days after the final decision | Draft sweep prepared, dry-run by default, **not wired** (preflight FAILs if wired) | Lawyer approval of the period | Data minimisation | Deploy (records are simply kept) | Wiring the sweep | Later |
| C2 | Verification documents: 180 days after the decision | Same; claim-based and hold-aware since Phase 2E | Lawyer approval (+ A6) | Identity documents are sensitive | Deploy (documents kept) | Wiring the sweep; the Privacy §6 sentence | Launch (policy wording) |
| C3 | Should account deletion also remove photo-review records at once? | Not removed today; outlive the account until C1 runs | Lawyer + you | Erasure completeness | Deploy | Changing `accountDeletion.js` | Launch |
| C4–C5 | Retention for notifications, reports, audit log, XP log, calls, listings, Lost & Found | Kept forever (`RETENTION_MATRIX.md` options A/B/C) | Choose the periods | Data minimisation | Deploy | Adding those cleanups | Later |
| C6 | Cloud Logging retention (30 days by default?) | Unverified | Read-only console check | The Privacy §6 statement must be true | Deploy | That Privacy sentence | Launch |
| C7 | Moderation evidence: 180 days, longer only on hold | Implemented (purge in the scheduled job, hold-aware) | Confirm the wording (and D11) | Stated in the Privacy draft | Deploy, if D11 confirmed | — | Launch |
| C8 | Achievement certificates: preserved until legal review | No automated deletion anywhere (test-enforced) | Lawyer: approve a period, or keep preserving | Unbounded retention of certificates | Everything | Adding any certificate cleanup | Later |
| C9 | Does certificate preservation override the user's own deletion? | Account deletion deletes certificates; Storage rules let the owner delete their own file (no UI) | Lawyer + you | Erasure right vs preservation; Privacy §7 promise | Everything (behaviour unchanged) | Changing deletion behaviour | Launch |
| D1 | Appeals process | **None in the app**; "Report a problem" only | You (+ lawyer) | Terms §14 must not promise one that doesn't exist | Deploy | Publishing §14 | Launch |
| D2 | Notice period for Terms changes | `{{TBC:notice}}` | You | — | Deploy | Publishing | Launch |
| D3 | Record which Terms version each user accepted | Not recorded | You + lawyer → tech (schema, rules, migration) | Proof of acceptance | Deploy | — | Launch |
| D4–D5 | Confirm the reporter stays hidden; confirm no ads / analytics | Reporter hidden (reports are create-only for clients); ads prototype off (preflight-enforced) | Confirm | Privacy statements | Everything | Those Privacy sentences | Launch |
| D6 | Who may release a legal hold; periodic hold review | Any enrolled Admin; no expiry | You (+ lawyer) | Hold integrity | Everything | — | Later |
| D8 | Who may request a Play upload-key reset if the owner is unavailable | Not decided; no person recorded | Name a person/process, or accept a release pause | Business continuity | Everything | — | Launch |
| D9 | Legal hold vs the user's own account deletion | Held verification records are **kept** at deletion and **deleted when the hold is released**; the user's app isn't told (Phase 2D, re-audited in 2E) | Lawyer: (a) a hold may override erasure until released; (b) whether to tell the user; (c) Privacy §7 wording (draft marked pending) | Erasure vs litigation hold | Deploy (no holds exist in production) | **Placing holds on verification records** of users who might delete their account; publishing §7 | Launch |
| D10 | HSTS policy | `vercel.json`: `max-age=63072000; includeSubDomains` (unchanged) | You. Recommended: `max-age=31536000`, no `includeSubDomains`, no `preload` (`PHASE_2D_SECURITY_FIXES.md` §5) | Browsers cache it for the max-age even after a rollback | — | **The web deploy** (it enforces the header) | Controlled |
| D11 | The five scheduled jobs | Excluded from the default deploy (step 5c); read-only preview script ready | You, after the preview numbers (`PHASE_2E_COMPLETE_READINESS_REPORT.md` §6) | Irreversible deletions of the production backlog | Deploying everything else | Deploying `scheduledRetentionCleanup` | Controlled (5c) |
| D13 | Track `admin-app/android/app/google-services.json` in Git? | Not present | You | Public client config, but a repo choice | Everything | — | Later |
| D14 | Play declarations: main app (Data safety, content rating, app access); Admin app (app access, pre-launch reports) | `play-store/PLAY_CONSOLE.md`, `ADMIN_APP_PRIVATE_TRACK.md` (nothing pre-filled) | You | Play review | Internal testing may need some of them | Play production / testing releases | Controlled (Play) |
| D15 | F16 close-friends read rule | **Implemented in Phase 2E** (read-only, entries naming the caller, + block trigger, + shape check); emulator-tested | Review it with the rules deploy (step 7) | Widens one read path, narrowly | — | Deploying `firestore.rules` without having reviewed it | Controlled |
| D16 | The first Admin password in production | `setAdminPassword` lets ANY signed-in user set it while none exists (by design); now create-only (no race) | Confirm `adminSession/config` exists in production (read-only), or set it yourself **before** the Functions deploy | Someone else could set it first and lock you out (no access: enrollment still needs an owner-issued code) | Everything else | Step 5 (Functions), if it doesn't exist | Controlled |
| D17 | Community admins can add/remove other admins and moderators | Existing design (rules + UI); the owner's own membership is now protected (Phase 2E S2) | Confirm the design, or restrict admin management to the owner | Trust model for community staff | Everything | — | Later |
| D18 | Admin enrollment and recovery practice | One enrolled device is a single point of failure; recovery via the owner CLI (`admin-device-owner.cjs`) | Keep **two** enrolled devices (phone + laptop browser), and know the CLI recovery path | Losing the only device locks Admin out until the CLI is run | Everything | — | Controlled |
| D19 | Firebase JS SDK upgrade (`@grpc/grpc-js` advisories inherited through `firebase`) | Not exploitable in the browser/WebView (WebChannel transport); npm's suggested "fix" is a downgrade | Schedule an SDK upgrade task | Hygiene | Everything | — | Later |
| D20 | CSP reporting endpoint | Report-only CSP has no `report-uri` | You → tech, or a manual soak on your devices | "Clean soak" can't be measured centrally | Deploy (report-only) | CSP enforcement (L4) | Later |
| D21 | TURN for calls on strict networks (R22); web push (R33); optional cleanup of old client-written notifications (R34) | Not configured / not built / not run | Billing and product decisions | Call reliability; browser notifications | Everything | — | Later |

**Everything not listed is decided and implemented** (see the Phase 2B–2E reports): D7 (Admin app on a private Play track), D12 (no default Firebase project), certificate preservation (C8 behaviour), legal-hold workflow, evidence-hold unification, cleanup as its own deploy step.

---

The sections below are the original Phase 2B detail, kept for their explanations. Their IDs match the table above.

- **Nothing here has been decided or invented for you.**
- Nothing has been published. The Terms page shows "Draft — not yet in effect"; the Privacy Policy is a draft.
- This is not legal advice: items marked **Lawyer** need a qualified lawyer for your chosen governing law.

Sources:

- `TERMS_LAUNCH_BLOCKERS.md`;
- `PRIVACY_POLICY_DRAFT.md` (`[DECISION]`, `[CHECK]`, `[PENDING ACTIVATION]` and `[DEPLOY FIRST]` markers);
- `src/legal/terms.js` (`{{TBC:…}}`);
- `RETENTION_MATRIX.md`, `RETENTION_DRAFT_PHOTO_AND_VERIFICATION.md`;
- `CRASH_REPORTING_PLAN.md`, `BACKUP_RECOVERY_PLAN.md`, `LEGAL_HOLD_WORKFLOW.md`, `APP_CHECK_ROLLOUT.md`.

**Who acts:**

- **You**: facts only you can supply.
- **Lawyer**: needs legal approval.
- **Tech**: a code or config change, after the decision.

## A. Information you must provide

| # | Item | Where it goes | Who | Tech follow-up |
|---|---|---|---|---|
| A1 | **Operator**: your legal name or company name | Terms §1, §13, §19 (`operator`); Privacy "Who we are" | You | Fill `{{TBC:operator}}` |
| A2 | **Registered / postal address** | Terms §19 (`address`); Privacy contact | You | Fill `{{TBC:address}}` |
| A3 | **Support / privacy contact email** | Terms §19 (`contact_email`); Privacy §1, §8, end | You | Set `VITE_SUPPORT_EMAIL` in the production build (today the pages fall back to "Report a problem") |
| A4 | **Production domain** (Vercel URL or your own) | Privacy §1; Play listing | You | Update `PRIVACY_POLICY_DRAFT.md` / `policies.js` |
| A5 | **Publication / effective date** | Terms header (`effective_date`); Privacy "Last updated" | You (when publishing) | `TERMS_EFFECTIVE_DATE`, `TERMS_VERSION`, `TERMS_STATUS = 'published'` |
| A6 | **Partner-college or contractual duties** to keep identity documents (none known) | Retention of verification documents | You | Affects C2 |
| A7 | **Expected audience**: India only, or also EU / other countries? | Decides which laws apply (DPDP Act 2023; GDPR if EU users) | You | — |

## B. Decisions that need a lawyer

| # | Decision | Context | Who |
|---|---|---|---|
| B1 | **Governing law** (`law`) | Terms §16, §18; not decided anywhere | Lawyer + You |
| B2 | **Courts / jurisdiction** (`courts`) | Terms §18 | Lawyer + You |
| B3 | **Grievance officer** (`grievance`): needed? name, contact, response time | Terms §19; Privacy §1 "grievance / privacy contact" | Lawyer + You |
| B4 | **Minimum age** (`min_age`), and what happens to accounts below it (guardian consent?) | Terms §2; Privacy "Children"; the Play content rating must match | Lawyer + You |
| B5 | **Legal basis / consent model** (DPDP Act 2023, GDPR if relevant), and whether to state it | Privacy §3; the draft makes **no** compliance claim | Lawyer |
| B6 | **User rights and response time** you commit to (access, correction, deletion) | Privacy §8 | Lawyer + You |
| B7 | **Licence, disclaimers, limitation of liability** wording | Terms §6, §15, §16 (plain-language drafts) | Lawyer |
| B8 | Full review of both documents before publication | — | Lawyer |

## C. Retention periods (pending legal approval)

| # | Data | Proposed | Status | Who |
|---|---|---|---|---|
| C1 | Photo-review records (decision, rejection reason) | **90 days** after the final decision (owner, 2026-11-29) | **Pending legal approval.** Code prepared, dry run only, **not scheduled** | Lawyer |
| C2 | Verification documents (uploaded ID files; the decision itself is kept) | **180 days** after the decision (owner, 2026-11-29) | **Pending legal approval.** Same | Lawyer (+ A6) |
| C3 | Should **account deletion** also remove photo-review records at once? Today they outlive the account until C1 runs | — | Undecided | Lawyer + You → Tech (small change) |
| C4 | Notifications | 90 days recommended (`RETENTION_MATRIX.md`) | Undecided; Privacy §6 `[DECISION]` | You (+ Lawyer) |
| C5 | Reports, Admin audit log, XP log, call records, Marketplace and Lost & Found listings | Option B per row in `RETENTION_MATRIX.md` | Undecided. Decide the audit-log period together with C1/C2 | You (+ Lawyer) |
| C6 | Log retention: confirm the project's Cloud Logging period (30 days by default) before stating it | Privacy §6 `[CHECK]` | Unverified (needs a console look; read-only) | You → Tech |
| C7 | Moderation evidence: 180 days, longer only under a legal hold | Already in the draft | Confirm wording | Lawyer |
| C8 | **Achievement certificates** (files in `achievementCertificates/{uid}/…`, records in `users/{uid}/achievementSubmissions` and `verifiedAchievements`) | **None. PRESERVED until legal review approves a retention policy** (owner decision, 2026-11-29) | **Pending legal approval; preservation required until then.** No automatic deletion exists or is scheduled, and certificates are **not** part of the 90/180-day draft sweeps (test-enforced: `tests/release-prep.test.jsx`, `tests/rules/legal-holds.emulator.test.mjs`) | Lawyer → then You |
| C9 | Does certificate preservation override the **user's own deletion**? Today, (a) account deletion deletes the user's certificate files and records (`accountDeletion.js`; Privacy §7), and (b) Storage rules let an owner delete their own certificate file (no app screen offers it). Unchanged; both are user-initiated, not retention | Undecided | Lawyer + You → Tech if it changes (it affects the deletion promise in Privacy §7) |

## D. Product and process decisions with legal impact

| # | Decision | Context | Who |
|---|---|---|---|
| D1 | **Appeals process** (`appeals`): channel and time limit | Terms §14. **No in-app appeal flow exists**; don't promise one. If one is added, its window must end before C1/C2, or open appeals must get a legal hold | You + Lawyer → Tech |
| D2 | **Notice period** for material Terms changes (`notice`), e.g. 14 days | Terms §17; the Notice Board is the channel | You (+ Lawyer) |
| D3 | **Recording Terms acceptance** per user (`termsVersionAccepted`, `termsAcceptedAt`)? | Today sign-up doesn't record which version was accepted | You + Lawyer → Tech (schema + rules + migration) |
| D4 | Confirm the **reporter's identity stays hidden** from the reported person | Privacy §4 table `[DECISION: confirm]` | You |
| D5 | Confirm **no advertising / third-party analytics**: the ads prototype stays off | Privacy §3 `[DECISION]`; the preflight fails if `VITE_ENABLE_ADS_PROTOTYPE=true` | You |
| D6 | Who may **release a legal hold** (any Admin today), and a periodic hold review | `LEGAL_HOLD_WORKFLOW.md` | You (+ Lawyer) |
| D7 | ~~Admin app distribution~~: **decided 2026-11-29, private Google Play testing track** (no sideload, never production) | `play-store/ADMIN_APP_PRIVATE_TRACK.md`, `ANDROID_RELEASE_SIGNING.md` §2 | Done (You). Play declarations for it are still open there |
| D8 | Who may request a Play upload-key reset if the owner is unavailable (business continuity) | `ANDROID_RELEASE_SIGNING.md` §8 | You |

### Added by the Phase 2C audit (2026-11-29)

| # | Decision | Context | Who |
|---|---|---|---|
| D9 | **Legal hold vs the user's own account deletion.** **Implemented since Phase 2D (safe default, pending legal confirmation):** held verification records and their files are kept at account deletion; releasing the hold completes the deletion; the user's app isn't told. **Lawyer to confirm:** (a) a hold may override erasure until released; (b) whether and how the user is informed; (c) the Privacy Policy §7 wording (draft added, marked pending) | `PHASE_2D_SECURITY_FIXES.md` §3 | Lawyer + You |
| D10 | **HSTS policy** for the web deploy. **Recommended (Phase 2D §5):** `max-age=31536000` without `includeSubDomains` while only `campinity-app.vercel.app` is used; ramp `includeSubDomains` up once a custom domain's subdomains are all HTTPS; no `preload` yet. `vercel.json` is unchanged until you decide | Browsers cache it for its max-age even after a rollback | You → Tech (one line) |
| D11 | Confirm the **five scheduled jobs** before their own deploy step (runbook 5c): stories 7 days after expiry, Radar 1 hour, quarantine 7 days, **moderation evidence 180 days** (hold-aware), stale-call backstop. Run `functions/scripts/retention-preview.cjs` first for the first-run numbers | `PHASE_2D_SECURITY_FIXES.md` §4 | You |
| D12 | ~~Remove the default project from `.firebaserc`~~: **done in Phase 2D** (aliases `prod`, `e2e`; preflight-enforced) | — | Done |
| D13 | Track `admin-app/android/app/google-services.json` in Git (like the main app's public config) or keep it local | Admin app registration | You |
| D15 | ~~Approve the close-friends rule~~: **implemented in Phase 2E** (see the consolidated table); review it with the rules deploy | `PHASE_2E_COMPLETE_READINESS_REPORT.md` §4 | You (review) |
| D14 | Play: the Admin app's app-access answer and pre-launch report setting; the main app's Data safety and content rating (must match B4) | `play-store/` | You |

**C9 consequences** (behaviour unchanged): see `PHASE_2C_FINAL_RELEASE_READINESS.md` §6.1. **D8 options** (no person chosen): ibid. §6.2.

## E. Statements that become true only after a technical step (no lawyer needed, but don't publish early)

| # | Statement | True after | Who |
|---|---|---|---|
| E1 | Crash and error reports paragraph (§3.2, §6) | Crash-reporting activation (`CRASH_REPORTING_PLAN.md`); publish **before** collection starts | Tech (approval) |
| E2 | Backups paragraph (§6) | Backups enabled (`BACKUP_RECOVERY_PLAN.md`) | Tech (approval) |
| E3 | reCAPTCHA / Play Integrity as processors (§5) | App Check enabled (`APP_CHECK_ROLLOUT.md`) | Tech (approval) |
| E4 | Server-side account deletion (§7), private story viewers, Radar privacy, short-lived media links (`[DEPLOY FIRST]`) | The release deploy (`DEPLOYMENT_RUNBOOK.md`) | Tech (approval) |
| E5 | Verification documents deleted after 180 days (§6) | C2 approved **and** the sweep scheduled | Lawyer, then Tech |

## How to publish (once A–D are resolved)

1. A lawyer reviews the final text of both documents (B8).
2. In `src/legal/terms.js`:
   - replace every `{{TBC:key}}`;
   - set `TERMS_EFFECTIVE_DATE`, bump `TERMS_VERSION`, set `TERMS_STATUS = 'published'`;
   - regenerate `TERMS_AND_CONDITIONS.md`.
3. `tests/terms-page.test.jsx` lists any placeholder still left: it must be empty.
4. Bring `src/legal/policies.js` in line with the approved `PRIVACY_POLICY_DRAFT.md`, removing each marker only when its condition (section E) is met.
5. Deploy with the web release. Publishing is itself an approval step.
