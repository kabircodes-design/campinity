# Legal decisions register (Phase 2B, 2026-11-29)

One list of everything still open before the Terms and the Privacy Policy can be published.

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
| D15 | **Close-friends stories (F16):** approve the proposed `firestore.rules` collection-group read rule, so friends can actually see close-friends stories (it has never worked on either branch) | `PHASE_2D_SECURITY_FIXES.md` §1 | You → Tech |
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
