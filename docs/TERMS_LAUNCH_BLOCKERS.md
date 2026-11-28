# Terms & Conditions — Launch Blockers

The Terms (`src/legal/terms.js` → `/legal/terms` and `docs/TERMS_AND_CONDITIONS.md`) are a **draft**. Nothing below has been invented.

- Every legal fact that couldn't be verified in the repository is shown on the page as **"To be confirmed: …"**.
- The page carries a "Draft — not yet in effect" banner.
- The Terms are **not legally reviewed** and make **no compliance claim**.

**To publish:**
1. Resolve every item below.
2. Have the full text legally reviewed.
3. In `src/legal/terms.js`, replace each `{{TBC:key}}`, set `TERMS_EFFECTIVE_DATE`, bump `TERMS_VERSION` and set `TERMS_STATUS = 'published'`.
4. Regenerate the Markdown.

The unit test `tests/terms-page.test.jsx` lists any placeholder still left.

## Decisions needed from the owner

| # | Placeholder | What's needed | Where it appears | Why it matters |
|---|---|---|---|---|
| 1 | `operator` | The **legal name** of the person or company that operates Campinity | §1 Acceptance, §13 IP, §19 Contact | The other party to the agreement and the owner of the brand and IP |
| 2 | `address` | **Registered or postal address** | §19 | Contact and legal notices |
| 3 | `contact_email` | **Support / legal contact email.** `VITE_SUPPORT_EMAIL` is not set in this build; the Privacy Policy already falls back to "Report a problem". | §19 | Users need a direct contact for legal and Terms questions |
| 4 | `grievance` | Whether Campinity must designate a **grievance officer** (name and contact), and the response timelines | §19 | Depends on the operator's legal obligations, which need legal advice |
| 5 | `min_age` | **Minimum age** to use Campinity, and whether under-18 students need guardian consent | §2 Eligibility | Age eligibility and consent rules depend on the jurisdiction and audience. The Play Store content rating must match. |
| 6 | `law` | **Governing law** | §16 Liability, §18 | Not decided anywhere in the project |
| 7 | `courts` | **Courts / jurisdiction** for disputes | §18 | As above |
| 8 | `appeals` | A **formal appeals process** for moderation decisions: channel and time limit | §14 | **No in-app appeal flow exists.** Today the only route is Settings → Help & Support → Report a problem. Don't promise a process the product doesn't have. |
| 9 | `notice` | **Notice period** for material changes to the Terms (e.g. "at least 14 days") | §17 | The in-app channel exists (the Notice Board); the period is a policy decision |
| 10 | `effective_date` | The **publication / effective date** | Page header | Set when the Terms are published |

## Related decisions (not placeholders, but needed before launch)

- **Recording acceptance.** Sign-up says "By creating an account you agree to… Terms". The app does **not** record which Terms version a user accepted.
  - If you want a per-user record (`termsVersionAccepted`, `termsAcceptedAt`), that is a schema and rules change for a later phase. It needs a `users/{uid}` rule update and a migration decision for existing users.
  - The Marketplace seller terms already have a version (`SELLER_TERMS_VERSION = 'v1'`).
- **Legal review.** The licence (§6), the disclaimers (§15) and the limitation of liability (§16) are plain-language drafts and **must** be reviewed by a lawyer for the chosen governing law.
- **Data-protection basis.** Any statement about compliance with a specific data-protection law belongs in the Privacy Policy after legal review; the Terms make none.

## Privacy Policy inconsistency — corrected (2026-11-28)

The Privacy Policy described an **automatic (OpenAI) check** of profile photos. Phase 4A replaced it with **manual Admin review of every new profile photo and campus avatar**; nothing is sent to OpenAI or any other outside service. Corrected with owner approval (mobile-auth task, Task 3):

| Where | Was | Now |
|---|---|---|
| `src/legal/policies.js` → `DOCS.privacy`, "How we use information" | "…automatically checking profile photos of not-yet-verified users for unsafe content." | "…reviewing every new profile photo and campus avatar by hand: a Campinity Admin approves or rejects it before it appears on your profile." |
| `src/legal/policies.js` → "Service providers" | OpenAI listed | Removed |
| `src/legal/policies.js` → "How long we keep information" | "Photos that fail the automatic safety check: deleted after 7 days." | Never-submitted uploads deleted after 7 days; rejected or withdrawn photos deleted at the decision (matches `photoReview.js` and `retentionCleanup.js`). |
| `docs/PRIVACY_POLICY_DRAFT.md` §4, §5 (processors), §6 (retention) | Same three statements | Same corrections. §6 adds a **[DECISION]** marker: photo-review records (decision and rejection reason) currently have no automatic deletion. |

No new privacy promise was added. The Privacy Policy still needs legal review before publication (see "Related decisions" above).
