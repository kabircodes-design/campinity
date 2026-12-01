# Legal and privacy launch readiness

**Not legal advice; nothing here claims compliance.** The Terms and Privacy Policy in this branch are **drafts**: version 0.1-draft, labelled "Draft — Not Yet Effective", with no effective date. They are at `/legal/terms` and `/legal/privacy`.

Legend: ✅ done · 👤 needs an owner decision · ⚖️ needs legal review · 🚀 needs production approval

## What this branch contains (slice 2, owner-approved)

- The reviewed draft documents from `release/id-verification`:
  - ID-only verification wording;
  - the owner's identity wording: "Campinity is founded, owned and operated by Kabir Saiyed";
  - contact `ofciamkabirsaiyed@gmail.com`.
- Links from the footer, Settings → About, the marketing site and the sign-in screens. The sign-in screens say "Read our draft Terms and Privacy Policy" rather than claiming agreement to a document that isn't in effect.
- **No residential or postal address is published anywhere.** A test asserts this (`legal-pages.test.jsx`: "the owner-supplied address is NOT published anywhere in the source" — passes).

**Not included** (needs a separate decision):
- the consent foundation (explicit Terms acceptance on sign-up, a consent record, a rules change);
- the branded email-action page `/auth/action`.

## Unresolved decisions (from `src/legal/legalMeta.js` → `PENDING`)

| Decision | Status |
|---|---|
| Effective date of both documents | 👤 |
| Minimum age, and what happens to under-age accounts (students under 18 need particular care; this also affects Play/App Store content ratings) | 👤 ⚖️ |
| Governing law and courts/jurisdiction | 👤 ⚖️ |
| Grievance officer: whether one is designated, name, contact, response time (Indian IT Rules context) | 👤 ⚖️ |
| Public contact address: **owner confirmation required before publishing**; a residential address must not be published by default | 👤 |
| Privacy rights committed to and response times; how a request is made (email today) | 👤 ⚖️ |
| Retention periods for notifications, reports, story views, chats, listings, team-action logs | 👤 |
| **Retention of student-ID photos** (the proposed 180 days after review is not implemented) | 👤 |
| Legal basis / consent model under applicable data-protection law (e.g. India's DPDP Act) | ⚖️ |
| Appeals process for moderation decisions; notice period for changes | 👤 |
| Where OpenAI processes profile-photo moderation images and for how long | 👤 (check the OpenAI data controls on the account) |
| Terms acceptance + Privacy acknowledgement on sign-up (consent foundation exists on another branch) | 👤 🚀 |

## Actual behaviour vs. the drafts

| Topic | Draft says | Actual behaviour | Gap |
|---|---|---|---|
| Account deletion | In-app, best effort; lists exactly what is and isn't deleted; email for the rest; Google-only accounts must email | Matches the code (`src/firebase/accountService.js`) | ✅ accurate. But: **Play and App Store require in-app deletion for every account type and a web deletion link.** Google-only accounts can't delete in-app. 👤 (server-side deletion exists on the feature branch, not reviewed or deployed) |
| ID photos | Kept for review; retention pending | Kept indefinitely; not deleted by account deletion | 👤 retention decision, then implement |
| Radar | Location stored until Radar is hidden or the account is deleted; others see a distance | Phase 2: **opt-in (off by default)**, server-side distance only, rounded to 50 m; hiding deletes the stored location | ✅ consistent (draft mentions "Hidden") |
| Automatic deletion jobs | "Does not currently run any" | True (no scheduled cleanup deployed) | ✅ |
| Backups | Point-in-time recovery off; no backup schedules | True per the earlier read-only inventory | ✅ disclosed. 👤 decide on backups (see infrastructure) |
| Processors | Firebase/Google (Firestore asia-south1, Storage US, Functions US), OpenAI, Resend | Matches the deployed configuration as inventoried | ✅ (re-verify before publishing) |

## Store-side legal requirements (must be ready before submission)

- A **public Privacy Policy URL** (the draft must be finalized and published first). Both stores require it.
- **Play Data Safety** and the **App Store privacy label** must match the published Privacy Policy and actual behaviour (see `ANDROID_RELEASE_READINESS.md`).
- **Account deletion:** in-app for all users plus a web link (Play). App Store guideline 5.1.1(v) requires in-app deletion.
- Age rating questionnaires: they depend on the minimum-age decision.
