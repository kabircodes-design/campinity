# Campinity — Final Launch Readiness Report

Date: 2026-11-28 · Branch: `feature/premium-website` (from `9aeb9cb`) · Device: Samsung Galaxy A15 (`SM-A156E`), Android 17

> **Superseded for deployment purposes (Phase 2E, 2026-11-29):** the current verdict, every finding's final status and the complete deployment order are in `PHASE_2E_COMPLETE_READINESS_REPORT.md`. P0/P1/P2 items from this report are reconciled there (§3).

## 1. Executive summary

**Verdict: PASS WITH CONDITIONS.** The code is ready for an *approved* deployment. Campinity is **not** ready for a public launch until the blockers below are cleared, and most of them need your decision, credentials or approval.

**Built and verified in this task**

- **Pull-to-refresh.** Pulling down at the top of Home used to drag the whole page with Android's stretch effect and refreshed nothing. Home and Discover Communities now have a branded, native-feeling pull-to-refresh. Tested on the phone with real touch input: one refresh per pull, back at rest afterwards, honest messages offline or during an outage, mid-feed scrolling, sideways swipes and the keyboard all untouched.
- **Profile pictures for Communities, Clubs and Groups**, through the existing **manual Admin review**:
  - the shared cropper (512 × 512), a preview, upload progress and Cancel, Retry;
  - pending / approved / rejected states shown to managers;
  - the previous approved picture stays until a new one is approved;
  - a Community / Club / Group label in the Admin queue;
  - default avatars everywhere, and never a broken image.
- **Security fixes** (pictures could be set to any URL with no review):
  - `createGroupChat` accepted **any `https://` URL** as the group photo;
  - community owners and admins could set `icon` to **any URL**, including at community creation;
  - group admins could set `groupAvatar` to **any path or URL**;
  - none of these pictures were reviewed.

  All are now closed in Firestore rules, Storage rules and the server.
- **Bugs found and fixed on the device during testing:**
  - The Share sheet showed a **broken image** for any group with a photo.
  - A refresh spinner could stay **stuck forever** under React StrictMode (dev double-mount).
  - My first picture-status design had a listener that the rules denied before any status existed. Repeated denied listens triggered a **Firestore SDK internal assertion that blanked the app**. It was redesigned, so a missing status now reads as "none", and re-verified.
  - Uploads while offline used to retry silently; they now fail at once with the offline message.
- **Privacy Policy** now states that community, club and group pictures are reviewed by hand too (a fact, not a new promise).

**Major remaining blockers** (details in §4 and §9):
1. **Nothing is deployed.** The new app needs the new Functions and rules in production.
2. **Legal.** The Terms have placeholders and need a lawyer's review; retention decisions are open.
3. **Release signing.** There is no upload key.
4. **Operations.** No crash or error reporting, and no database backups.
5. Admin app registration in production Firebase (for Admin push), App Check enforcement, CSP enforcement, and the data backfill and recount.

## 2. Pull-to-refresh

### Existing architecture

- On phones the **document** scrolls; on desktop (≥ `lg`) an inner column scrolls.
- **Home** combines several sources:
  - the main post feed — a one-time fetch;
  - the **For You** and **Following** tabs — live Firestore listeners; For You pages with an infinite-scroll sentinel;
  - stories — a one-time fetch.
- **The original problem:** Android 12+ *stretch overscroll* moved the whole WebView content down. Confirmed with a mid-gesture device screenshot; nothing refreshed.

### Implementation

- `src/navigation/pullToRefresh.js` holds the pure logic:
  - resistance curve, threshold of 64 px, maximum of 112 px;
  - gesture classification: down = pull, up = scroll, sideways = swipe;
  - start gating: at the top only; not inside a scrolled nested scroller; not with a focused field (keyboard up); not with `[data-ptr-ignore]`.
- `src/components/PullToRefresh.jsx` is the component:
  - its own touch listeners on its own element; `preventDefault` only once the gesture is clearly a pull;
  - one refresh at a time;
  - a 15 s safety release, so the spinner can never stick;
  - content and indicator spring back when done;
  - an `sr-only` live status for screen readers;
  - reduced motion: the content doesn't move, the indicator just appears;
  - touch only, so desktop mouse scrolling is unchanged;
  - Android's stretch is switched off **only while a refreshable screen is mounted**.
- **Home:**
  - the main feed is fetched **from the server** (`getDocsFromServer`, so a cached answer can't count as success);
  - the active tab's live feed gets a new `refresh()`: For You merges the newest page *without resetting pagination*; Following re-reads its queries;
  - stories reload in the background;
  - a 12 s timeout;
  - on failure, **everything stays on screen** with a dismissible notice that tells the truth: *"You're offline…"* or *"Campinity is temporarily unavailable…"*.
- **Discover Communities:** the same pattern. A quiet reload keeps the list; a failure shows a notice.
- **Not added:**
  - Notifications and the community page already update live, so a pull would do nothing useful.
  - Marketplace Discover has four independently loading rows. Without a small refactor a pull couldn't truthfully report completion, so it's a P2 item.

### Device results (Galaxy A15)

| Check | Gesture nav | Three-button nav |
|---|---|---|
| Mid-pull: indicator shown, content follows the finger, **no stretch** | ✅ | ✅ |
| Release past the threshold → exactly **one** refresh → back to rest, posts intact | ✅ | ✅ |
| Short tug → no refresh | ✅ | ✅ |
| Mid-feed drag down → normal scrolling, no refresh | ✅ | ✅ |
| Sideways swipe at the top (stories / tab swipe) → no refresh | ✅ | ✅ |
| Device offline → posts kept, *"check your internet connection"* | ✅ | ✅ |
| **Real backend outage** (local Firestore emulator stopped, phone online) → posts kept, *"Campinity is temporarily unavailable"*, spinner released | ✅ | — |
| Back online → the next pull succeeds and clears the notice | ✅ | ✅ |
| Discover Communities: pull refreshes | ✅ | ✅ |
| Keyboard open → no refresh | ✅ | ✅ |
| Non-refreshable screens keep the normal system overscroll | ✅ | ✅ |

**Notes:**
- The StrictMode stuck-spinner bug was found by these device runs; it's fixed and has a regression test.
- Two failure simulations don't work on the device and were **not** counted:
  - blocking the WebView's requests: Firestore keeps using its already-open stream;
  - DevTools latency throttling: it doesn't affect that stream either.

  The outage row comes from a genuine stop of the local Firestore emulator.

**Desktop:** touch-only gestures, so mouse and trackpad behaviour is unchanged. The web build passes.

## 3. Community, Club and Group profile pictures

### What existed (investigated first)

| Entity | Existing upload | Existing display | Missing |
|---|---|---|---|
| Community | Yes (`icon` + `coverImage`, shared cropper), from the page header and Settings | `<img>` in 7 places, sometimes **falling back to the cover image**; no `onError` | **No review**; any URL could be written; broken-image risk; avatar and cover mixed up |
| Club (`type: 'official_club'`, same collection and code) | Same as Community, via Community Settings | Same | Same |
| Group (`chats.groupAvatar`, private chat media) | Yes, Group Info, admins only, direct write | `PrivateMedia` in 6 places; three without a failure fallback; **the Share sheet used a plain `<img>` on a private path (broken)** | **No review**; `createGroupChat` accepted any `https://` URL; rules allowed any value |

### Implementation

The existing review pipeline was extended (`functions/functions/photoReview.js`) with two targets:
- `communityIcon` (communities and clubs);
- `groupAvatar` (groups).

It reuses the existing callables (`submitProfilePhoto`, `cancelProfilePhotoSubmission`, the Admin list, preview and review). There is no new provider and no automatic approval.

**Flow:**
1. A manager picks a file (JPG/PNG/WEBP, ≤ 15 MB).
2. The shared cropper produces a 512 × 512 JPEG (cover-scaled, so no blank pixels or stretching).
3. The manager sees a preview.
4. The upload, with progress and Cancel, goes to the uploader's **private quarantine**.
5. The server checks the path, the file type and size, the **entity id**, and the **role**:
   - community or club: `ownerId` or `admins`;
   - group: an admin who is still a participant;
   - never a suspended account.
6. The server keeps a private review copy.
7. An Admin approves or rejects (a reason is required). Claims make approval concurrency-safe and replay-proof.
8. **Only on approval** does the server publish the picture:
   - community or club → `communityIcons/{id}/…`, readable by signed-in users like the other community images;
   - group → `chatMedia/{chatId}/{uid}/…`, private, members only, short-lived URLs.

   It then writes the field. If the submitter is no longer a manager, or the entity was deleted, nothing is published and the submission is cancelled.

**Status:**
- Stored at `{communities|chats}/{id}/photoReview/status`.
- Readable by community managers, or by group members.
- Authorized from the path, so a status that doesn't exist yet reads as empty rather than being denied.

**Previous picture preserved:** a pending or rejected picture never touches the entity. The current picture, or the default avatar, stays.

**Remove** is an explicit, confirmed action. Rules allow a client only to *clear* the field.

**UI:**
- `src/components/EntityPhotoSheet.jsx`, opened from:
  - the community or club page header;
  - Community Settings (clubs are managed there);
  - Group Info.
- `src/components/EntityAvatar.jsx` (`CommunityAvatar`, `GroupAvatar`) is used everywhere the identity shows:
  - community cards, Discover (grid and trending rail), the desktop right rail;
  - the community and club headers, the create-post "posting to" chip, Community Settings;
  - the chat list, chat header, Group Info;
  - the group call overlay, the incoming group-call toast, the Share sheet.
- The cover image is never used as the avatar any more.
- Group Info updates live when a photo is approved.

**Admin queue:**
- a **Community / Club / Group** badge with the entity's name and handle, visibility, member count, "has a current picture", and the submitter;
- cancellation reasons: replaced, withdrawn, entity deleted, submitter no longer a manager.

### Backward compatibility

- Existing entities keep their existing `icon` / `groupAvatar`.
- Cover images and the cover upload flow are unchanged.
- Roles, membership and privacy are unchanged.
- No migration is needed.
- Old app versions can no longer set a community icon or group photo directly (rules). They keep working otherwise, and the update restores picture changes.

### Tests

**Emulator** (`tests/rules/entity-photo-review.emulator.test.mjs`), **21 tests:**
- rules: arbitrary URL refused for owners and admins; clear allowed; create with an icon refused; group path or URL refused; status read by managers and members only, writes refused; a missing status is readable, not denied;
- submit for all 3 entity types;
- refusals: members, outsiders, suspended account, another entity, missing entity, bad id, unknown target, someone else's upload, path tricks, PDF, over 10 MB;
- approve (community, private club, group); reject keeps the previous picture;
- replacement; withdraw by another manager; demoted submitter; submitter who left the group; deleted entity;
- concurrent approvals (exactly one publishes);
- Admin queue labels; student photo review unchanged;
- group creation ignores an avatar URL.

**Storage:** no direct icon upload; `communityIcons/` is server-only; signed-in read only.

**Client** (`tests/entity-photos.test.jsx`), **20 tests:**
- display fallbacks (broken image, missing, private path); file checks;
- the full flow for each entity type; wrong type; cropper cancelled;
- network failure + Retry (not re-cropped); upload Cancel; fail fast offline; going offline mid-upload;
- a decision arriving while the sheet is open;
- pending + Withdraw; rejected reason; Remove with confirmation; no Remove without a picture;
- Admin badges and titles.

**Updated:** the shared-cropper slot test now checks Group Info → `EntityPhotoSheet` → the square preset.

**Device (gesture mode, synthetic images, emulator backend) — 21 checks, all pass:**

| Step | Result |
|---|---|
| Sheet opens for a manager | ✅ |
| Wide image → shared cropper → **512 × 512** preview | ✅ |
| Upload → "Sent for review" → pending, current picture unchanged | ✅ |
| Reopen shows "waiting for review" | ✅ |
| Admin approves → `communityIcons/…` → shown live on the page and in Discover | ✅ |
| Rejected replacement → the approved picture stays, and the reason shows in the open sheet | ✅ |
| Group: offline → the offline message at once; "Try again" sends the same crop | ✅ |
| Group: pending; approve → **private** `chatMedia/…` path | ✅ |
| Open Group Info updates live; the chat list shows the photo | ✅ |
| No Firestore assertions in the device log | ✅ |

**Three-button mode** (you switched the setting): the same 21 checks.
- **Community / club:** all pass. Crop, preview, send, pending, reopen, approve (shown live on the page and in Discover), and a rejected replacement with its reason.
- **Group, first run:** the Retry after going offline was refused by the server with *"You've submitted too many photos recently"*. That's the existing per-user photo rate limit (10 per hour) working: alice had submitted many pictures in today's test runs.
- **Group, after resetting that limiter in the local emulator:** offline gives the offline message at once → **Try again** → "Sent for review". It took about 30 s while Firebase's SDK backed off after the outage, with the progress bar and Cancel showing throughout. Admin approval → Group Info shows the new 512 px private photo.
- No Firestore assertions in the device log.

**The Admin step on the device:** approve and reject were run through the **real `photoReview.js`** with the Admin SDK against the local emulators, standing in for the Admin app's buttons. The Admin app's UI for this was covered by the unit tests, not on the device: the installed Admin app is production-config and must not be used.

## 4. Security and product audit

Every item was checked against the code and config, not earlier reports. Key:
- **Prod change?** — whether the action changes production systems;
- **Approval?** — whether it needs your approval.

### P0 — must be done before a public launch

| # | Finding | Evidence | What remains / exact action | Prod change? | Approval? |
|---|---|---|---|---|---|
| P0-1 | Phase 4A/4B, pre-deployment and **this task's server and rules changes are local only** | `git log`; no deploys run | Deploy in the order of §6. The new app depends on it: picture review, private media, gamification triggers, rules. | Yes | **Yes** |
| P0-2 | **Terms placeholders + legal review** | `docs/TERMS_LAUNCH_BLOCKERS.md`; `TERMS_STATUS` is draft | Answer the §5 questions; have a lawyer review the Terms and Privacy Policy | No | **BLOCKED (you)** |
| P0-3 | **No release signing key** | `android/app/build.gradle` reads `keystore.properties`; the file doesn't exist | Create the upload key (keytool), add `android/keystore.properties` (gitignored), then `bundleRelease` | No | **BLOCKED (you)** |
| P0-4 | **No production smoke test** of the new build | Only emulator builds were installed | After deployment: §6 step 15 on the A15 | Yes (read/use) | **Yes** |
| ✔ fixed | Pictures could be set to **any URL with no review** (`createGroupChat`, `communities.icon` incl. on create, `chats.groupAvatar`) | Rules and `groupChats.js` before this task | Fixed here (server review + rules); 21 emulator tests | Ships with P0-1 | — |
| ✔ fixed | Share sheet showed a broken image for groups with a photo | `ShareBottomSheet.jsx` used `<img>` on a private path | Fixed (`GroupAvatar`) | — | — |

### P1 — important before launch

| # | Finding | Evidence | Recommended action | Prod change? | Approval? |
|---|---|---|---|---|---|
| P1-1 | **No crash or error reporting** in the app; no alerting on Functions errors | No Crashlytics or Sentry anywhere | Recommended: Firebase Crashlytics (Android) + Cloud Monitoring alerts on Functions error rate. **The Privacy Policy must then mention it**; today it says "no third-party analytics". | Yes | **Yes (decision)** |
| P1-2 | **No database backups** | Privacy Policy: "We do not currently keep database backups" | Recommended: Firestore point-in-time recovery (7 days) + scheduled daily backups; then update the Privacy Policy retention text | Yes (cost) | **Yes (decision)** |
| P1-3 | App Check not enforced | `functions/functions/index.js` `enforceAppCheck: APP_CHECK_ENFORCE`; `src/firebase/appCheck.js` | Staged: monitor mode → enforce once the new app is in users' hands | Yes | **Yes** |
| P1-4 | CSP is report-only | `vercel.json` `Content-Security-Policy-Report-Only` | Run the preview for a while, then switch to enforcing | Yes | **Yes** |
| P1-5 | Admin app not registered in production Firebase, so no Admin push | No `admin-app/android/app/google-services.json` | Register `com.campinity.admin` in the console, add the file, rebuild the Admin app, the Admin unlocks once | Yes | **Yes** |
| P1-6 | Private-community backfill and gamification recount pending | `functions/scripts/*` | Dry run → review → explicit approval for any write (§6) | Yes (data) | **Yes** |
| P1-7 | Android Firebase API key unrestricted (it's public by design) | `android/app/google-services.json` | Restrict it in Google Cloud to package `com.campinity.app` + the release SHA-1 / SHA-256 | Yes | **Yes** |
| P1-8 | Community **cover** images are still published without review (like post photos, which are moderated by reports) | `CommunityCoverEditor.jsx` → `communities/{id}/cover-*` | Decision: keep report-based moderation for covers (recommended for launch, consistent with posts), or route covers through review later | No | **Decision** |
| P1-9 | Retention of photo-review records (users and entities) is undecided | `PRIVACY_POLICY_DRAFT.md` §6 **[DECISION]** | Choose a period (§5) | Later (code) | **BLOCKED (you)** |

### P2 — can follow after launch

- Pull-to-refresh for Marketplace Discover (needs its rows to report completion).
- `robots.txt` / `sitemap.xml` are missing from `public/`.
- Release builds have `minifyEnabled false` (R8 would reduce size). The Admin `versionCode` is fixed at 1.
- A replaced community picture leaves its old file in Storage. A deleted community leaves its `photoReview/status` document behind. Add a cleanup later.
- Removing an entity picture is a plain Firestore write with no Admin audit entry. Approvals and rejections are fully recorded.
- `admin-control-ui.test.jsx` once timed out under full-suite load (it passes alone and on re-run).
- A few now-unused imports after the avatar refactor (cosmetic; the builds pass).

### Verified areas (no new findings)

- **C1 Auth:** the previous tasks' suites pass in the full run: login and signup (mobile and desktop), Google switch confirmation, email verification, password reset, account switching, connectivity, duplicate-submit lock.
- **C2:**
  - All **76 callables** checked: 64 go through the device-bound `onAdminCall`; 9 check auth inline or in their module; `verifyEmailVerificationToken` is deliberately token-based (64-hex token).
  - Rate limiting is in place (`rateLimit.js`).
  - The required composite indexes exist (58), including `profilePhotoSubmissions(status, createdAt)` and `posts(userId, visibility, createdAt)` used by the Following refresh.
- **C3–C6:** covered by the 735-test rules/Functions suite and the 710-test unit suite (communities, private communities, groups, stories, gamification, Marketplace, Admin device sessions, push).
- **Payments:** no payment code exists. Nothing was added.
- **C7:**
  - gesture and three-button navigation verified earlier (`ANDROID_NAVIGATION_COMPATIBILITY_REPORT.md`);
  - `allowBackup="false"`;
  - no `server.url` override in the Capacitor config;
  - the emulator config is only in `--mode e2e` debug builds.
- **C8:**
  - SEO: title, description, canonical, Open Graph and Twitter tags present;
  - the Privacy Policy matches the product;
  - the Terms are marked as draft.

## 5. Legal and policy blockers (your decisions)

**The Terms stay draft.** Nothing was invented. The placeholders and their recommended defaults:

| Placeholder | Question for you | Recommended default (to confirm with a lawyer) |
|---|---|---|
| `operator` | Who legally operates Campinity: you as an individual, or a company? | Operate through a registered entity before launch |
| `address` | A registered or postal address for notices? | That entity's registered address |
| `contact_email` | Support / legal email? (`VITE_SUPPORT_EMAIL` isn't set) | A dedicated support address on your domain |
| `grievance` | Do you need a grievance officer, and what are the response times? | Ask your lawyer; it depends on the operator and jurisdiction |
| `min_age` | Minimum age; consent for under-18s? | 18+ (college students); keep the Play content rating consistent |
| `law` / `courts` | Governing law and courts? | Your home jurisdiction |
| `appeals` | How users appeal moderation decisions | Today: Settings → Help & Support → Report a problem. Don't promise more than exists. |
| `notice` | Notice period for material changes | e.g. 14 days, via the in-app Notice Board |
| `effective_date` | The publication date | Set at publication |

**Privacy:**
- It now accurately describes manual Admin review of profile photos **and** community, club and group pictures.
- If you approve P1-1 (crash reporting) or P1-2 (backups), the policy must be updated *before* turning them on. It currently says "no third-party analytics" and "no database backups".

**Retention decisions needed:**
1. **Photo-review records** (decision + rejection reason, for user and entity pictures): currently no automatic deletion. Recommended: delete 180 days after the decision, matching the moderation-evidence period.
2. **Verification documents:** currently kept after review. Recommended: delete N days after the decision.

**Acceptance record:** sign-up says "By creating an account you agree…", but the accepted Terms version isn't recorded per user. That needs a schema and rules change if you want it.

## 6. Deployment plan (prepared only — nothing was run)

> **Superseded (2026-11-29):** use `DEPLOYMENT_RUNBOOK.md` and `PHASE_2C_FINAL_RELEASE_READINESS.md` §3. Step 2 below says `firebase deploy --only functions` (bare). **Don't run that**: it would also deploy the excluded functions. Generate the command with `node scripts/release/preflight.mjs`.

**Categories:**
- **A — safe local preparation:** done in this task.
- **B — needs explicit approval:** most steps below.
- **C — high-risk or hard to reverse:** data writes and enforcement.

| # | Action (exact) | Depends on | Expected outcome | Verify | Risk | Rollback | Cat. |
|---|---|---|---|---|---|---|---|
| 1 | `firebase deploy --only firestore:indexes` | — | All indexes *Enabled* (no new ones in this task) | Console → Indexes | Low | Leave in place | B |
| 2 | `firebase deploy --only functions` (all changed functions: photo review incl. entity targets, `createGroupChat`, `addGroupMembers`, gamification triggers, private media, mention filtering, Admin push, Radar, account deletion…) | 1 | New callables live; `moderateProfilePhoto` needs no secret | Call `submitProfilePhoto` from a test account; check the logs | Medium | Redeploy the previous commit's functions | B |
| 3 | Private-community **backfill dry run**: `node functions/scripts/backfill-private-community-posts.cjs` | 2 | A report of the posts to make members-only | Review the output | None (read) | — | B |
| 4 | Review the backfill output and give explicit approval | 3 | — | — | — | — | — |
| 5 | Backfill `--execute --confirm` | 4 | Changes only `visibility` public → members | Re-run the dry run: 0 remaining | **High** (data write) | The script logs the changed IDs; restore `visibility` from them | **C** |
| 6 | `firebase deploy --only firestore:rules` | 2 | Rules in force (client awarding blocked; pictures only via review; private media) | The rules suite is already green (735); smoke test | Medium (old app versions lose direct picture edits) | Redeploy the previous `firestore.rules` | B |
| 7 | Gamification **recount** (read-only report) | 2 | A report of the differences | Review it | None | — | B |
| 8 | Any recount **correction** (separate write) | 7 + approval | Counters corrected | Spot-check users | **High** | Restore from the report | **C** |
| 9 | Web: Vercel production deploy from this commit (incl. `vercel.json` headers, CSP still report-only) | 6 | New site live | Load `/`, `/login`, `/legal/*`; headers | Low | Vercel instant rollback | B |
| 10 | Main Android: production-config `bundleRelease` with the upload key → Play internal testing | P0-3, 6 | A signed AAB | Install from internal testing | Medium | Halt the rollout | B |
| 11 | Register the Admin app (`com.campinity.admin`) in production Firebase; add `google-services.json`; build the Admin app | — | FCM can initialise | — | Low | Remove the app registration | B |
| 12 | Admin FCM: install the new Admin app (keeps its enrollment), unlock once → registered; test **foreground, background and terminated** delivery from a real report | 2, 11 | Pushes arrive; a tap opens the right queue | On a real device | Low | Unregister in Admin → Devices | B |
| 13 | `firebase deploy --only storage` (+ `onPrivateMediaFinalized`) after testers have the new builds | 10 | Storage rules in force (incl. `communityIcons/`, no direct icon upload) | The storage suite is green (33+) | Medium | Redeploy the previous `storage.rules` | B |
| 14 | App Check: register providers → monitor metrics → set `APP_CHECK_ENFORCE=true` and redeploy functions | 10 in users' hands | Unverified clients refused | App Check metrics | **High** (lock-out risk) | Set the flag back to false and redeploy | **C** |
| 15 | Production smoke test on the A15: login, signup, verification, pull-to-refresh, community / club / group picture → Admin approve, Admin push, offline vs unavailable | 2–13 | All pass | A checklist with screenshots | — | Roll back the failing step | B |
| 16 | CSP: switch `Content-Security-Policy-Report-Only` → `Content-Security-Policy` after a clean soak | 9 | Enforced CSP | No violations in the reports | Medium | Revert the header | **C** |
| 17 | Monitoring: enable the approved items from P1-1 / P1-2; set alerts | decisions | Errors and backups visible | Test alert | Low | Disable | B |

## 7. Testing

| Suite / build | Result |
|---|---|
| Unit / UI (vitest) | **710 / 710** (49 files). New: pull-to-refresh 14, entity photos 20. Updated: cropper slots, Privacy guard. |
| Firestore rules + Functions (emulator) | **735 / 735** (38 files; +21 entity-photo tests) |
| Storage rules (emulator) | **34 / 34** (+1: no direct icon upload; `communityIcons/` server-only, signed-in read) |
| Web production build | ✅ |
| Admin production build | ✅ |
| Main Android debug (emulator config) | ✅ `campinity-main-emu-debug-20261128-*.apk` (`com.campinity.app`) — installed in place (data kept; Admin app untouched since 2026-11-27 23:10) |
| Admin Android debug (production config) | ✅ `campinity-admin-prod-debug-20261128-2127.apk` (`com.campinity.admin.debug`) — **not installed** |

**Physical device evidence** (scratchpad `device/`):
- `t60-ptr` — pull-to-refresh: 14/14 in gesture mode (the instrumented outage run plus its screenshot);
- `t70-entity-photos` — pictures: 21/21 in gesture mode;
- screenshots: mid-pull, outage notice, crop, preview, sent, approved, rejected, Discover, Group Info, chat list.

**Skipped or limited:**
- Real airplane mode: wireless ADB would drop; DevTools offline mode was used instead.
- Camera: not opened on a personal phone; the photo picker was covered earlier.
- The Admin app UI for entity pictures was not run on the device (production-config app); it's covered by unit tests, and the review logic by the real module.
- `admin-control-ui` flakiness (P2).

## 8. Git

**Remote:** `origin` → `https://github.com/kabircodes-design/campinity.git`
**Branch:** `feature/premium-website`
- normal fast-forward pushes from `9aeb9cb`;
- no force push, no history rewritten;
- nothing pushed to `main`, nothing merged;
- the original `campinity` worktree was not touched.

| Commit | Contents |
|---|---|
| `0338d6c` | feat(security): Community, Club and Group pictures only through manual Admin review (`photoReview.js`, `groupChats.js`, `firestore.rules`, `storage.rules`, emulator and Storage tests) |
| `14c422e` | feat(app): pull-to-refresh; Community, Club and Group profile pictures (31 files: client, Admin queue, Privacy text, unit tests) |
| *(next commit)* | docs: this report |

**After the code push:** `git ls-remote origin feature/premium-website` = `14c422ee79f033fde74d5b8aa0dbb910caf66a98` = local `HEAD`. The report commit is pushed the same way; its hash is given with the push.

**Before committing:**
- every changed and new file was reviewed (38, all intended);
- the secrets scan was clean (no keys, private keys, passwords, personal email or device serial);
- no `.env`, credentials, signing keys, APKs, logs or build output staged.

## 9. Final launch checklist

**Before any production deployment**
- [ ] Approve the deployment plan (§6), step by step.
- [ ] Decide P1-1 (crash reporting) and P1-2 (backups); update the Privacy Policy accordingly.
- [ ] Decide P1-8 (cover images) and the retention periods (§5).

**Deployment (approved steps)**
- [ ] 1 indexes → 2 Functions → 3 / 4 / 5 backfill (dry run, review, approve, execute) → 6 Firestore rules → 7 / 8 recount.
- [ ] 9 web → 10 signed AAB to internal testing → 11 / 12 Admin app registration and push tests → 13 Storage rules.
- [ ] 15 production smoke test on the A15.

**Before public launch**
- [ ] Terms: fill all placeholders, lawyer review, `TERMS_STATUS = 'published'`, effective date.
- [ ] Privacy Policy: legal review; final retention text.
- [ ] Upload key created and stored safely; Play App Signing enrolled.
- [ ] Play Console: Data safety form (matches the Privacy Policy), content rating (matches the minimum age), store listing, privacy-policy URL.
- [ ] App Check enforced (14); CSP enforced (16); the Android API key restricted (P1-7).
- [ ] Monitoring and alerts on; a backup and restore drill done (if approved).
- [ ] Final go / no-go review of this report.

Stopped after the report and the authorized Git push. **Waiting for your review and explicit approval before any production deployment or public launch activity.**
