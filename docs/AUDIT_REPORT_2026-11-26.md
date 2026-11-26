# Campinity — A-to-Z product, security and release audit

| | |
|---|---|
| **Date** | 26 November 2026 |
| **Workspace** | `C:\Users\Admin\Campinity\campinity-ui-restore` (Git worktree) |
| **Branch / HEAD** | `feature/premium-website` @ `7e2d5f8` — 79 commits ahead of `main` (`d75b360`), 0 behind. Nothing pushed. |
| **Method** | Audit only. The current code, rules and functions were read directly. Every test suite was run sequentially, and abuse cases were reproduced on the **local emulators** with test accounts. No application code, production data, configuration or credentials were changed, and nothing was deployed. |
| **Status of this report** | Findings and recommendations only. **No fixes have been made.** Awaiting approval. |

**How to read the evidence column:**
- **Confirmed (emulator):** reproduced against the real `firestore.rules` and the real Cloud Functions triggers in the local emulator.
- **Code:** established by reading the code.
- **Prod:** needs checking in production, which this audit didn't touch.

---

## A. Overall status

**What is complete (locally, not deployed):**
- **Public website:** premium, light/dark, SEO tags.
- **Authentication:** premium email/password auth, Firebase built-in email verification and password reset.
- **Social features:** stories with reactions and private replies, 1:1 and group messaging, voice/video calls, communities, Lost & Found, Notice Board and achievements.
- **Campus Marketplace:** student and verified brand sellers.
- **Admin Control Center:** device-bound sessions and an audit log.
- **Hardened backend:** the server-side notification engine, private media with short-lived links, account deletion and retention jobs.

The automated suites are green:
- unit: 414
- Firestore rules: 484
- Storage rules: 30
- desktop E2E: 39/46, where all 7 failures are the outdated product flow (P1-14)
- Marketplace live E2E: 41/41
- Admin browser review: 19/19 + 9/9
- routes: 27/27
- responsive and theme sweep: 250/250
- builds: web, admin and Android debug pass

**What remains:**
1. **Production is still running the older backend.** None of the hardening on this branch, or on `release/approved-ui`, is deployed. By the existing risk register, production today exposes **exact Radar coordinates to every signed-in user**, lets any client **forge notifications**, keeps **permanent media links**, and has **no Storage upload limits** (P0-1).
2. **Green tests don't mean safe.** The rules suites pass while the rules still allow:
   - block bypass,
   - forged "liked your post" / "pinned your comment" / "badge unlocked" notifications that impersonate real users,
   - a silent followers-only story leak,
   - message-request bypass,
   - private-community join bypass,
   - gamification and counter forgery.

   All were **confirmed on the emulator**. The risk register currently marks forged notifications (R26) as "Fixed", which is not fully true.
3. **Compliance and launch material is incomplete:**
   - no age requirement or age gate;
   - Terms are a five-line summary, with no Marketplace or seller terms and no grievance officer;
   - the Privacy Policy has open **[DECISION]** items;
   - no support email is configured;
   - no signing key;
   - the Android bundle holds a stale web build (24 Nov);
   - the deploy checklist omits 12 new functions.
4. **Nothing has been verified on a real device or in production for this branch.** That covers Android, FCM delivery, Google sign-in, real email delivery and production deploys. The A15 device tests in `RELEASE_CHECKLIST.md` were done on `release/approved-ui` on 24 Nov, before the website, auth, Stories and Marketplace work.

---

## B. Critical issues (P0): security vulnerabilities and launch blockers

### P0-1 · Production runs the pre-hardening backend (existing exposure)
- **Evidence:** `docs/SECURITY_RISK_REGISTER.md` (R1, R6, R7, R26, R35 are rated "against production as it is today"). The production rules were **not re-verified** (forbidden in this audit).
- **Impact today:**
  - any signed-in user can read every Radar user's exact coordinates;
  - any client can write fake notifications into anyone's inbox;
  - private chat and story media stay downloadable through permanent links;
  - Storage accepts arbitrary uploads (multi-GB files, HTML/SVG served from your bucket).
- **Fix:**
  1. Fix P0-2…P0-4 first.
  2. Then deploy the hardened backend in the order given in §G.
  3. If the full deploy will take more than a few days, consider an **emergency, separately approved, rules-only change for `radarLocations`** (owner-only read, as on this branch, `firestore.rules:1474-1482`).
  4. Before any deploy, compare the live rules in the console with `main`.

### P0-2 · Block bypass: group chats, multi-person "direct" chats and in-app calls *(Confirmed — emulator)*
Priya blocked Bob. The control case, a 1:1 chat from Bob to Priya, was correctly refused. But:
- **Group chats.** Bob created a **group** with Priya and Alice, then messaged it (`F-BLOCK-GROUP`).
  - `firestore.rules:650-654`: group creation skips `chatIsBlocked`, and creators can add anyone without consent.
  - `firestore.rules:768-772`: messages in groups skip the block check.
- **Multi-person "direct" chats.** Bob created a `type:'direct'` chat with **three** participants including Priya, and messaged it (`F-BLOCK-3`).
  - Creation only checks `participants[0]` and `participants[1]`.
  - Message creation skips the block check whenever the participant count isn't exactly 2.
  - Nothing enforces `participants.size() == 2` for direct chats, or the `{uidA}_{uidB}` ID.
- **Calls.** Bob created a ringing `calls` document to Priya that her app can read (`F-CALL`).
  - `firestore.rules:840`: call creation has no block, chat or verification check.
  - The push path does check blocks (`notifications/engine.js:283`), but the in-app listener does not (`src/firebase/callService.js:173`). A blocked user can make the victim's open app ring.

**Fix:**
- Direct chats: require `participants.size() == 2` and the deterministic ID.
- Group creation: block-check the creator against every participant. Better still, create groups through a callable that checks blocks pairwise.
- Message creation in groups: refuse the sender if any participant has blocked them, or drop blocked members.
- Calls: require an existing accepted direct chat between caller and callee, plus `!chatIsBlocked`, plus `notSuspended()`. Filter blocked callers in `subscribeToIncomingCalls` as defence in depth.
- Add emulator tests for each case.

### P0-3 · Forged notifications that impersonate real users *(Confirmed — emulator)*
- **Forged likes (`F-LIKE`).** Bob wrote `likedBy:['priya']` on Alice's post. The server trigger then delivered **"Priya Nair liked your post"** to Alice, though Priya never acted.
  - `firestore.rules:302` allows any user to rewrite `likedBy`/`likesCount`.
  - `functions/functions/notifications/triggers.js:51-53` trusts every uid added to `likedBy`.
  - Comment likes have the same problem: `firestore.rules:336`, `triggers.js:86-88`.
- **Forged pins (`F-PIN`).** Bob set `pinned:true` on Rohan's comment on Alice's post. Rohan received **"Alice Mehta pinned your comment"**.
  - `firestore.rules:337` lets anyone toggle `pinned`.
  - `triggers.js:89-92` attributes the pin to the post owner.
- **Forged badges (`F-BADGE`).** Bob created `userBadges/alice/earned/early_bird`, and Alice received **"Badge unlocked"**.
  - `firestore.rules:1542-1550`: anyone can create badges for anyone.
  - `triggers.js:328-345` sends badge, level-up and streak notifications from those client writes.

**Impact:** social engineering and harassment using real people's names, and fake achievements. This defeats the purpose of R26.

**Fix:**
- **Likes:** only allow `likedBy` to change by adding or removing **the caller's own uid**: diff = `{request.auth.uid}`, and `likesCount` changes by exactly ±1 in step. Do the same for comments.
- **Pinning:** only the **post owner** may toggle `pinned` (`get(post).userId == request.auth.uid`).
- **Badges and progress:** make `userBadges`, `userProgress` and `xpLog` writable only by the server (see P1-4). At minimum, owner-only.

Update R26 in the risk register to "partially fixed".

### P0-4 · Followers-only stories readable by a "covert" follower *(Confirmed — emulator)*
- **What happened:** Bob created `follows/bob_alice` with `followingId:'bob'` and could then read Alice's **followers-only** story (`F-COVERT`).
- **Why the owner can't tell:**
  - Alice's follower list (`followingId == alice`) never shows Bob.
  - She gets no notification, because the trigger sees `followerId === followingId` and stops.
- **Root cause:** the rules check access by **document ID**:
  - `firestore.rules:415`, `432`, `507`
  - `functions/functions/privateMedia.js:113`, so story **media** leaks too.

  But follow creation only checks `followerId` (`firestore.rules:610`) and never ties the ID or `followingId` together.
- **Fix:** follow create must require `followId == request.auth.uid + '_' + request.resource.data.followingId` and `followingId != request.auth.uid`. Also refuse when either side has blocked the other. Add emulator tests. Existing production `follows` documents should be checked for an ID/field mismatch with a read-only script (dry run) before launch.

### P0-5 · Legal and compliance blockers for a public launch in India
- **No age requirement or age gate anywhere.**
  - Signup has no date-of-birth or age confirmation.
  - The Terms only say "Campinity is for students" (`src/legal/policies.js:130-140`).
  - First-year students can be 17. The **DPDP Act 2023** requires verifiable parental consent to process children's data, and Play's recommended answer in `docs/play-store/PLAY_CONSOLE.md` §4 is "18 and over".
- **The Terms are only a summary.** They contain no:
  - Marketplace or seller terms (seller responsibility, prohibited items, no payments, no buyer protection, brand obligations);
  - limitation of liability;
  - governing law or disputes clause;
  - termination or appeal process;
  - **grievance officer**. The IT (Intermediary Guidelines) Rules 2021 require one for a platform that hosts user content.
- **The Privacy Policy draft has open [DECISION] items:** operator identity and address, contact, legal basis, and bucket location (`docs/PRIVACY_POLICY_DRAFT.md:9-116`).
- **The public pages are not yet accurate:**
  - Radar is described as "only if you turn Radar on", but it's visible by default (see P1-3).
  - Brand applications (business documents, business email), Marketplace enquiries and listing views aren't described.
- **No support email is configured.** `VITE_SUPPORT_EMAIL` is unset, so the legal pages and footer show no contact (`src/legal/policies.js:13`).
- **Fix:** add age confirmation at signup (18+, or a parental-consent flow), full Terms with a Marketplace section and a grievance officer, finalise the Privacy Policy, and set the support email. This needs legal review.

### P0-6 · Release engineering blockers
- **The deploy checklist is out of date** (`docs/RELEASE_CHECKLIST.md` §3.3).
  - Its function list **omits 12 exported functions**:
    - `notifyOnStoryReaction`;
    - all **10 Marketplace functions**: `onMarketplaceListingWritten`, `onMarketplaceSaveWritten`, `notifyOnBrandApplication`, and the seven `admin*Brand*` / `admin*Seller*` callables.
  - It still names branch `release/approved-ui`.
  - It has no Marketplace backfill step. Following it as written would ship a Marketplace with no screening, counters, brand review or enquiry records, and silent story reactions.
- **The Android app bundles a stale web build.** `android/app/src/main/assets/public` is dated **24 Nov**, before the website, auth, Stories and Marketplace work. A release needs `npm run build && npx cap sync android` with production environment variables.
- **No upload or signing key exists (R44),** so no AAB can be produced.
- **Production configuration is missing:**
  - no `functions/functions/.env.campinity-app` (`STORAGE_TRIGGER_REGION`);
  - the `OPENAI_API_KEY` secret is still undecided (R14);
  - the IAM grants are undecided (`RELEASE_CHECKLIST.md` §2).
- **No backups exist (R16).** No export, no PITR, no delete protection, so there's no rollback point for data.

---

## C. High priority (P1)

| ID | Issue | Evidence | Recommended fix |
|---|---|---|---|
| P1-1 | **Message-request and messaging-privacy bypass.** A client can create a 1:1 chat directly as `status:'accepted'`, skipping message requests and the recipient's "who can message me" setting. The decision happens only in the client (`src/firebase/chatService.js:251-255`). | Confirmed (emulator) `F-REQ`; `firestore.rules:650-654` | Decide pending/accepted on the server: create chats through a callable, or have the rules require `status=='pending'` unless a mutual follow exists and the recipient's setting allows it. |
| P1-2 | **A verified student can switch college and stay verified.** Edit Profile writes `collegeId` freely (`src/pages/EditProfilePage.jsx:380`), and `verifiedCampus` stays true. Campus notices, "from your campus", Marketplace student identity (`firestore.rules:1235`) and the verified badge all trust it. | Confirmed (emulator) `F-COLLEGE`; `firestore.rules:179-182` | Store `verifiedCollegeId` on the server at approval. The rules should either freeze `collegeId` while verified, or reset `verifiedCampus` to false on a change that needs re-verification. |
| P1-3 | **Radar is visible by default, and any account can query it.** `radarEnabled = radarVisible !== false` (`src/pages/RadarPage.jsx:72`): opening Radar shares your location. `radarNearby` doesn't require campus verification and doesn't refuse suspended callers (`functions/functions/radar.js:181-200`). The Privacy Policy and Play declaration say "opt-in" / "only if you turn Radar on". | Code | Make Radar visibility **opt-in** (explicit toggle and consent). Require `verifiedCampus` and not suspended. Consider same-campus-only results. Re-check the 50 m steps against repeated queries from a moving real device (residual trilateration risk). |
| P1-4 | **Gamification and counters are forgeable.** Anyone can create `userProgress` for anyone and raise it in unlimited steps, write `xpLog` entries and create badges (`firestore.rules:1524-1555`). Anyone can set `followersCount`/`followingCount` (`:183`), post `likesCount`/`commentsCount`/`shareCount`/`communityDeleted` (`:302-305`), comment `replyCount`, and community `membersCount` (`:986`). | Confirmed (emulator) `F-XP`, `F-COUNT`, `F-COUNT2`, `F-MEMBERS` | Move XP, badges and progress awards to Cloud Functions (server-authoritative). Make counters server-maintained, triggered from the underlying docs as `onStoryLikeWritten` already does, or limit them to exactly ±1 tied to a matching doc. Restrict `communityDeleted` to the server. |
| P1-5 | **Private-community approval exists only in the client.** A user can write their own `communityMembers` doc for a **private** community with any `role` (`firestore.rules:1041-1047`); the check is in `src/firebase/communityService.js:293`. | Confirmed (emulator) `F-PRIVATE-JOIN` | The rules should allow self-join only when `privacy=='public'` and `role=='member'`; approvals by owner/admin only. Fix the doc ID (`{communityId}_{uid}`). |
| P1-6 | **Admin Marketplace lists can show the wrong data, so an Admin can act on the wrong target.** Switching quickly from Brand stores to Student sellers left the brand *Chai Collective* in the Student sellers list with a **Suspend** button. A slower earlier response overwrites the newer one, because the loaders have no stale-response guard (`src/admin/pages/AdminMarketplacePage.jsx:98, 234, 356, 414, 500`). If the brand owner is also a student seller, Suspend would hit their **student** account. | Confirmed (real browser, emulator) | Add a request counter or cancelled flag in each loader, as `MarketplaceHome.jsx` `Results` already does. Clear rows on filter change. Introduced by the Marketplace work. |
| P1-7 | **`javascript:` URLs are accepted in chat file messages and rendered as links.** Message rules don't validate `fileUrl`/`imageUrl` (`firestore.rules:759-779`), and `usePrivateMediaUrl` passes non-storage values through unchanged (`src/media/privateMedia.jsx:100`). In desktop Chrome the script **did not run** (`target=_blank` with `noopener`). The **Android WebView and other browsers were not tested.** | Confirmed render (browser); execution not reproduced | Allowlist `https:` (Firebase Storage or your proxy) or storage paths for every URL field, in the rules and when rendering. Add a CSP (P1-10). |
| P1-8 | **Profile-photo moderation can be bypassed.** `moderateProfilePhoto` returns `finalUrl`, but the **client** writes `users.photoURL`, and the owner may set any URL or upload straight to `profileImages/` (`storage.rules:53-57`). | Confirmed (emulator) `F-PHOTO`; `functions/functions/index.js:180-214` | Have the function write `photoURL` itself, make `photoURL` (and `profileImages/` writes) server-only, or restrict `photoURL` to the moderated path pattern. Decide on R14 (OpenAI). |
| P1-9 | **No rate limiting or abuse throttling** on messages, follows, comments, reports, college requests or verification requests. App Check is prepared but off (R15). `collegeRequests` accepts any shape (`firestore.rules:1133`). | Code | Enable App Check (monitor, then enforce). Add per-user counters in rules or functions for high-volume writes. Shape-check `collegeRequests`/`verificationRequests`. |
| P1-10 | **No web security headers.** `vercel.json` has only a rewrite: no CSP, no `frame-ancestors`/`X-Frame-Options`, no `Referrer-Policy`/`Permissions-Policy`. `/admin` is served from the same origin. | Code | Add headers in `vercel.json`: CSP (default-src 'self' plus Firebase, Storage and Functions hosts), `frame-ancestors 'none'`, `Referrer-Policy: strict-origin-when-cross-origin`, and a camera/mic/geolocation Permissions-Policy limited to self. |
| P1-11 | **First-run Admin password can be claimed by anyone.** `setAdminPassword` lets **any signed-in user** set the Admin password when none exists (`functions/functions/index.js:545-600`). Production most likely already has one (R17). The device-bound login still requires an enrolled device. | Code | Require a `platformAdmins` grant or an owner-script bootstrap; refuse when no password exists. Admin-auth change, so it needs separate approval. |
| P1-12 | **The rules test suite doesn't cover abuse paths.** 484 rules tests pass despite P0-2…P0-4 and P1-1…P1-5. | Evidence above | Turn `scratchpad/audit/probes.mjs` into committed emulator tests (one per finding), so regressions fail the build. |
| P1-13 | **Unverified accounts can do most things.** They can post stories, comment, follow, call and appear on Radar, while the website says "for verified college students" and "**Verified from your first login**" (`src/marketing/MarketingSite.jsx:273`). | Code | Correct the copy, or gate more features on verification. |
| P1-14 | **The E2E coverage of the Marketplace is outdated.** The `product` flow in `tests/e2e/driver.mjs:136-157` targets the removed "Add Product" form (7/7 failures). The 41-step Marketplace live test exists only in the session scratchpad and **is not in the repo**. | Test run | Replace the `product` flow with the Marketplace live test, committed as `tests/e2e/marketplace.mjs`. |

---

## D. Medium priority (P2)

| ID | Issue | Evidence / file | Fix |
|---|---|---|---|
| P2-1 | Sellers can read **who** viewed their listings (`viewerUid`). The UI shows only counts, and it isn't disclosed. | Confirmed `F-VIEWS`; `firestore.rules:1383` (Marketplace work) | Viewer-only read; give sellers counts through a server field or aggregate. |
| P2-2 | Poll votes (who voted for what) are readable by any signed-in user. | `firestore.rules:386-391` (documented trade-off) | Count server-side; make votes owner-only. |
| P2-3 | Account deletion leaves remnants: the user's `pollVotes` on others' posts, their entries in **others'** `closeFriends`, `communityBans`, `profilePhotoReviews/{uid}`, `collegeRequests`, and comment `likedBy`. | `functions/functions/accountDeletion.js` (coverage check) | Add steps (collectionGroup queries) and tests. |
| P2-4 | Retention gaps: notifications (incl. deleted users' names), `productViews`, `marketplaceEnquiries`, call signalling (`calls/*/candidates`), expired email-verification tokens, Admin auth challenges/attempts, orphan listing photos, archived listings, reports, audit log (R19). | `functions/functions/index.js:2861-2872` | Approve periods (`RETENTION_MATRIX.md`) and add them to the hourly job. |
| P2-5 | **Legacy Marketplace listings** must be backfilled *after* functions and *before* rules, or they disappear from status-filtered queries and become uneditable. | `docs/MARKETPLACE.md`, `functions/scripts/backfill-marketplace-listings.cjs` | Follow §G; run the dry run in production first (read-only, needs approval). |
| P2-6 | Listing photos aren't moderated. Prohibited-item screening is a keyword list: it misses evasive wording and can flag innocent text ("weed-free"). Search is title-prefix only. | `functions/functions/marketplace/policy.js` | Image moderation for listings (same provider decision as R14); reports; Admin review queue for flagged items. |
| P2-7 | `profileImages/` and `campusAvatars/` accept any non-web file type (not only photos). | `storage.rules:53-57, 94-98` | Add `isPhoto()`. |
| P2-8 | Main web entry chunk is **1,035 kB** (280 kB gzip). | Build log | Split vendor chunks (Firebase, framer-motion), lazy-load the marketing site. |
| P2-9 | Release documents are stale: the risk register (R26 "Fixed"; nothing on the Marketplace, Stories or website work), the release checklist branch and function list (P0-6), and the Play data-safety and target-audience answers (brand business documents, enquiries, listing views, Radar default). | `docs/*` | Update after the fixes. |
| P2-10 | Dormant custom email-verification functions (`createEmailVerification`, `resendEmailVerification`, `verifyEmailVerificationToken`) are in the deploy list though the app uses Firebase built-in verification. | `src/firebase/emailVerificationService.js:12-16` | Don't deploy them until switched on (less surface). |
| P2-11 | Dependency vulnerabilities not re-audited for this branch (last: app 8, functions 10, R24). | — | Run `npm audit` with approval (sends the dependency list to the npm registry); plan the major upgrades. |
| P2-12 | Message previews are on by default in pushes (R28). | — | Consider defaulting previews off for the lock screen. |
| P2-13 | No `robots.txt` or `sitemap.xml` for the public site. | `public/` | Add both (disallow `/admin`, app routes). |
| P2-14 | Test-environment flakiness: the Functions emulator times out loading definitions at 60 s under load, and the first logins on a cold Vite reload. | This audit | Use `FUNCTIONS_DISCOVERY_TIMEOUT=240`, warm-up steps, and `about:blank` before clearing storage in the harnesses. |

## E. Low priority (P3)

- `storage.rules:188` comment says brand evidence uses "signed URLs"; the code returns a server-fetched data URL.
- `setAdminPassword` has step-by-step `console.log` debug lines (no secrets).
- Firebase Android API key: add API-key restrictions (package + SHA) in Google Cloud Console.
- R8/minify is off in release builds (`android/app/build.gradle:54`); consider enabling with Capacitor keep rules.
- Username and community-handle squatting (unlimited reservations per user).
- Website: the `og:description` and long marketing claims should match the final verification policy (P1-13).
- Admin Marketplace History reads 200 audit entries per page and filters on the client; add a server-side `targetType` filter later.

---

## F. Feature-by-feature checklist

**PASS** = works and is secure enough for closed testing on the evidence shown. **FAIL** = at least one P0/P1 defect. **NOT TESTED** = not exercised in this audit. **BLOCKED** = can't be verified yet.

"Device / prod" is **NOT TESTED** for every feature on this branch.

| # | Feature | Status | Automated / emulator evidence | Real device / prod |
|---|---|---|---|---|
| 1 | Public website & SEO | **PASS** (with P1-10, P1-13, P2-13) | Routes 27/27, website responsive sweep, build; SEO tags + `%SITE_URL%` substituted | NOT TESTED |
| 2 | Login, signup, Google | **PASS** (email/password) / **NOT TESTED** (Google OAuth) | Unit (auth-redesign), E2E login | NOT TESTED; Google hidden in the Android app (R39) |
| 3 | Email verification & password reset | **PASS** (logic) / **NOT TESTED** (real email delivery) | Unit (email-verification-ui, verification-return); neutral reset errors | NOT TESTED |
| 4 | Profiles & account settings | **FAIL** | College switch keeps verification (P1-2); counters forgeable (P1-4); photo moderation bypass (P1-8) | NOT TESTED |
| 5 | Posts & feed | **FAIL** | Forged likes/pins → notifications (P0-3); counters (P1-4) | NOT TESTED |
| 6 | Stories, views, likes, reactions, replies | **FAIL** (followers-only leak, P0-4) | E2E story/storyview pass; unit + rules pass | NOT TESTED |
| 7 | 1:1 messaging & requests | **FAIL** | E2E chat + media pass; request bypass (P1-1); `javascript:` file links (P1-7) | NOT TESTED |
| 8 | Group messaging | **FAIL** | Block bypass and adding members without consent (P0-2) | NOT TESTED |
| 9 | Voice/video calls & call notifications | **FAIL** | Blocked caller rings in-app (P0-2) | NOT TESTED on this branch (A15 call tests on `release/approved-ui`, 24 Nov) |
| 10 | Communities & roles | **FAIL** | Private-join and role spoofing (P1-5); `membersCount` (P1-4) | NOT TESTED |
| 11 | Radar & location privacy | **FAIL** (privacy default) | Rules owner-only (CTRL-RADAR protected); E2E radar renders; default-visible, unverified callers (P1-3) | NOT TESTED |
| 12 | Lost & Found | **PASS** (rules/emulator) | Rules tests; not driven in the browser this run | NOT TESTED |
| 13 | Notice Board | **PASS** | 48 emulator tests; Admin review delivered a notice | NOT TESTED |
| 14 | Achievements & gamification | **FAIL** | Badges/XP/progress forgeable (P0-3, P1-4); verified achievements are server-only (OK) | NOT TESTED |
| 15 | Marketplace: student sellers | **PASS** (identity via P1-2) | 39 rules tests, live E2E 41/41, 130/130 responsive (earlier) | NOT TESTED |
| 16 | Marketplace: brand applications & storefronts | **PASS** | Live E2E (apply → evidence → approve → storefront); evidence private; brand docs hold no contact email | NOT TESTED |
| 17 | Marketplace: listings, enquiries, Admin moderation | **FAIL** (Admin race P1-6; viewer exposure P2-1) | Live E2E; Admin Marketplace screen 9/9 in a real browser, race reproduced | NOT TESTED |
| 18 | Notifications & preferences | **FAIL** (forgery P0-3) | E2E notifications pass (grouping, prefs, read state); direct client writes refused (CTRL-NOTIF) | FCM delivery NOT TESTED |
| 19 | Account deletion & cleanup | **PASS** (with P2-3 remnants) | Emulator tests; resumable job | NOT TESTED |
| 20 | Admin auth, device sessions, every Admin action | **PASS** (P1-11 first-run) | All Admin callables check the device-bound session; login binds the device to the owner and locks out after 5 failures; Admin review 19/19 | NOT TESTED |
| 21 | Android app & platform integrations | **BLOCKED** | Debug Gradle build succeeds; bundled web is stale (P0-6); target SDK 36, `allowBackup=false` | No signing key; not device-tested on this branch |
| 22 | Legal pages & privacy disclosures | **FAIL** | Pages render; content gaps (P0-5) | — |

---

## G. Production deployment requirements (order)

Each step needs separate approval. **Never run a bare `firebase deploy`.** Do this only after the P0 fixes are merged and re-tested.

1. **Backups:** Firestore export of all collections, plus **delete protection** (R16). Note the current live rules (console → history) and compare them with `main`.
2. **IAM:** grant the "Firebase Rules Firestore Service Agent" role, which the Storage rules need for their Firestore checks. Signed URLs are optional (`RELEASE_CHECKLIST.md` §2).
3. **Configuration:**
   - create `functions/functions/.env.campinity-app` with `STORAGE_TRIGGER_REGION` set to the bucket's region;
   - decide on the `OPENAI_API_KEY` secret (R14);
   - set the web environment variables (`VITE_SUPPORT_EMAIL`, `VITE_PUBLIC_APP_URL`, Firebase config). Leave the emulator, TURN and ads flags unset.
4. **Indexes:** `firebase deploy --only firestore:indexes` (additive, 26 new Marketplace indexes). Wait until all are **Enabled**.
5. **Functions:** deploy by explicit name. Use the §3.3 list **plus** `notifyOnStoryReaction`, `onMarketplaceListingWritten`, `onMarketplaceSaveWritten`, `notifyOnBrandApplication`, `adminListBrandApplications`, `adminGetBrandApplication`, `adminGetBrandEvidence`, `adminReviewBrandApplication`, `adminSetBrandStatus`, `adminSetSellerStatus` and `adminListMarketplaceSellers`. Exclude `getTurnCredentials` (no secrets) and the dormant email functions (P2-10). Then delete the three replaced triggers (`sendPushForNotification`, `createCallPushNotification`, `createGroupCallPushNotifications`).
6. **Marketplace backfill:**
   - `node functions/scripts/backfill-marketplace-listings.cjs --project=campinity-app` (dry run, read-only);
   - review the flagged list;
   - re-run with `--execute --confirm=campinity-app`.

   This must run after step 5 (the screening trigger) and before step 7.
7. **Firestore rules:** `firebase deploy --only firestore:rules`. Do this back-to-back with step 5, as in the existing checklist, because old clients' notification writes fail from here on.
8. **Web, same day:** merge, then Vercel production. The old web build is incompatible with the new rules.
9. **Android:**
   - build from the same commit (`npm run build && npx cap sync android && ./gradlew bundleRelease` with the upload key);
   - roll out to internal testing;
   - verify on the A15.
10. **Storage rules and token stripping:** after testers have the new build (`RELEASE_CHECKLIST.md` §3.6). Verify one object.
11. **Revoke old permanent links:** `revoke-media-tokens.cjs` (dry run first).
12. **Email migration:** following `EMAIL_MIGRATION_PLAN.md` (dry run first).
13. **Later, each separate:** App Check (monitor → enforce), PITR/backups, retention periods, TURN.
14. **Production verification:** with the owner's test accounts only (`RELEASE_CHECKLIST.md` §4). That covers FCM, calls, private media, account deletion, Admin evidence, and Marketplace (student listing → enquiry → brand approval).

**Rollback:**
- **Rules:** console history.
- **Functions:** redeploy from `main` by name.
- **Web:** Vercel instant rollback.
- **Indexes and backfilled fields:** harmless to keep.
- **Data:** the step-1 export.

## H. Android / Play Store readiness — missing steps

1. **[Owner] Google Play developer account.** Personal accounts created after Nov 2023 need a **closed test with ≥ 12 testers for 14 days** before production access.
2. **[Owner] Upload key + Play App Signing** (R44); then register the SHA-1/SHA-256 of both certificates in Firebase.
3. **A fresh web bundle in the APK/AAB.** The bundle is stale (24 Nov, P0-6).
4. **`versionCode`/`versionName`** per upload (`-PcampinityVersionCode`).
5. **Store listing:** the text and 6 screenshots exist (`docs/play-store/`). Add Marketplace screenshots, and keep claims accurate (P1-13).
6. **Data safety form:** update for brand business documents and business email, Marketplace enquiries and listing views, and Radar visibility (after P1-3). Confirm OpenAI as a service provider, or remove it (R14).
7. **App access:** a reviewer test account with a verified campus on production (needs owner approval).
8. **Target audience and age:** 18+ requires an age gate or confirmation in the app (P0-5).
9. **Full-screen intent declaration** (calls). Expect it not to be granted automatically; heads-up fallback exists.
10. **Content rating (IARC), ads ("No"), and the privacy-policy and account-deletion URLs.** These need a published, complete policy (P0-5) and `VITE_SUPPORT_EMAIL`.
11. **Device verification on this branch:** sign-in, chat, calls, FCM, stories, Marketplace, account deletion. The last device run was on `release/approved-ui`.
12. **Native Google sign-in** (later; R39) needs the SHA fingerprints.

Target SDK 36 and min SDK 24 meet Play requirements. `allowBackup=false` is set. Permissions are justified in `PLAY_CONSOLE.md` §2. No background location.

## I. Recommended fix order

1. **P0-2 block bypass**, **P0-3 notification forgery**, **P0-4 covert follow**: rules, plus small client and trigger changes, with an emulator test for each (P1-12).
2. **P1-1 message requests**, **P1-5 private communities**, **P1-2 verified college**, **P1-6 Admin list race**, **P1-7 URL allowlist**, **P1-8 photo moderation**: same rules pass. P1-6 is a client-only fix.
3. **P1-3 Radar opt-in + verification**, then correct the Privacy Policy and Play text.
4. **P1-4 server-authoritative gamification and counters.** Larger: it moves award logic to functions.
5. **P0-5 legal:** age gate, full Terms with Marketplace and grievance officer, final Privacy Policy, support email. Legal review.
6. **P0-6 / P2-9 release documents:** update the checklist (functions list, backfill step, branch), the risk register and the Play declarations. Fix the E2E product flow and commit the Marketplace live test (P1-14).
7. **P1-10 security headers**, **P1-9 App Check monitor + rate limits**, **P1-11 Admin bootstrap** (needs Admin-auth approval).
8. **Backups (R16), then the production deploy (§G)**, which also closes **P0-1**. Then the Android build, internal test, and **closed test (12 testers × 14 days)**.
9. P2/P3 items, alongside the closed test.

## J. Final release verdict

### **NOT READY**

**Evidence:**
- **Production is exposed today.** It still runs the backend that the register rates Critical/High: exact Radar coordinates readable by all, client-forgeable notifications, permanent private-media links, unlimited uploads. Nothing on this branch is deployed (P0-1).
- **This branch has confirmed safety-control bypasses.** On the emulator, with the real rules and triggers:
  - a blocked user can reach the person who blocked them through a group, a multi-person "direct" chat, or a call (P0-2);
  - anyone can make a user receive "*[real person]* liked your post", "pinned your comment" or "Badge unlocked" (P0-3);
  - followers-only stories can be read by someone who never appears as a follower (P0-4).
- **Launch prerequisites are missing:**
  - no age requirement, incomplete Terms and no grievance officer, an unfinished Privacy Policy, no support email (P0-5);
  - no signing key, a stale Android bundle, an outdated deploy checklist missing 12 functions (P0-6);
  - no backups.
- **Nothing on this branch has been verified on a real device or in production:** Android, FCM, Google sign-in, real email delivery.

**Path forward.** The architecture is sound. Admin device-bound auth, the server notification engine, private media, account deletion and the Marketplace server design all held up under review, and the controls that should block attacks did:
- self-created verified brand: refused;
- direct notification write: refused;
- other users' Radar location: unreadable;
- 1:1 chat with a blocker: refused.

The P0 fixes are mostly narrow rules changes. Once **P0-2…P0-4, P0-6 and the first P1 group** are fixed and re-tested, and backups plus the approved deploy (§G) are done, Campinity would be **READY FOR CONTROLLED CLOSED TESTING** with adult testers. A **public release** additionally needs P0-5 (legal/age), P1-3 (Radar opt-in), P1-4, P1-9/P1-10, and a successful 14-day closed test with real-device and FCM verification.

---

### Appendix — test runs in this audit (all local)

| Suite | Kind | Result |
|---|---|---|
| Unit (`tests/*.test.jsx`, sequential) | Automated | **28 files, 414 tests passed** |
| Firestore rules (`tests/rules`) | Emulator | **22 files, 484 passed** |
| Storage rules (`tests/storage`) | Emulator | **30 passed** |
| Cloud Functions shape / Node 22 (`functions-node22`) | Automated | Passed (inside the unit run) |
| Security probes (`scratchpad/audit/probes.mjs`, not committed) | Emulator, real rules + triggers | **16 of 16 abuse probes vulnerable.** The forged like and pin notifications arrived after the probe's 25 s window and were confirmed in the recipients' inboxes. 4 of 5 control probes were correctly refused; 1 control (self-verification) was inconclusive because the seeded account is already verified, and the rules suite covers it. |
| `javascript:` link probe | Local browser + emulator | Rendered; not executed in desktop Chrome; WebView not tested |
| Browser E2E (`tests/e2e/driver.mjs`, 9 flows) | Local browser + emulator | **39/46.** All 7 failures are the outdated `product` flow (P1-14) |
| Marketplace live E2E (scratchpad, not committed) | Local browser + emulator | **41/41** |
| Admin review (`tests/e2e/admin-review.mjs`) | Local browser + emulator | **19/19** sections + notice delivery |
| Admin Marketplace screen (scratchpad) | Local browser + emulator | **9/9** + race reproduced (P1-6) |
| Route checks | Local browser + emulator | **27/27** routes, 0 errors |
| Responsive + theme sweep (25 routes: core app, website, legal and Marketplace; 360/390/768/1024/1440; light and dark) | Local browser + emulator | **250/250** (no horizontal scroll, no error states, no page exceptions, correct theme) |
| Production builds | Automated | Web **pass** (entry chunk 1,035 kB); admin app **pass** |
| Android debug build (`./gradlew assembleDebug --offline`) | Local Gradle | **BUILD SUCCESSFUL.** Tasks were up to date, so the APK is still the 24 Nov one with the stale web bundle (P0-6). No release/signed build is possible (no key). |
| Real Android device, real FCM, production | — | **NOT TESTED** (not permitted / not available in this audit) |
