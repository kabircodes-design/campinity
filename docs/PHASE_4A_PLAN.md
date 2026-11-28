# Phase 4A: security and privacy remediation (investigation and plan)

| | |
|---|---|
| **Date** | 26 November 2026 |
| **Workspace / branch** | `C:\Users\Admin\Campinity\campinity-ui-restore`, `feature/premium-website`, HEAD `db5b1b1` |
| **Nature** | Investigation and plan (26 Nov). **Implementation status: §7** (27 Nov). Full evidence in `docs/PHASE_4A_IMPLEMENTATION_REPORT.md`. Nothing staged, committed, pushed or deployed. No production access. |
| **Inputs** | `docs/AUDIT_REPORT_2026-11-26.md` (P1-1…P1-10, P1-12), `docs/PHASE_1_SECURITY_FIX_REPORT.md`, `docs/PHASE_2_INVESTIGATION_REPORT.md` (§5–6), `docs/PHASE_3_REPORT.md`, `docs/RELEASE_CHECKLIST.md`, and the current code |
| **Out of scope** | Phase 4B (mascot and animation); P1-11 Admin password bootstrap (Admin authentication, separate approval); Campinity Official (Phase 5); legal items (P0-5) |

## 0. Summary

**All nine workstreams are still open on HEAD.** None was fixed by Phase 1, 3 or 3.5; Phase 1 only narrowed part of workstream 9 (cross-user writes). Every rules-level and Radar finding was re-confirmed against the **current** `firestore.rules` and the **current** Radar handler: **21 of 21 exploit probes succeeded.**

- **How the probes ran:** a throwaway Firestore emulator on its own port and project (`demo-p4a-probe`), disposable test accounts, deleted on exit. The script is in the session scratchpad (`scratchpad/phase4a/probe.cjs`), not the repository.
- **Not touched:** the shared E2E emulators, the repository, and production.

| # | Workstream (audit ID) | Probe result on HEAD | Severity | Already addressed |
|---|---|---|---|---|
| 1 | Chat attachment URLs (P1-7) | `javascript:` file link and external tracking image **accepted** | Medium–High | No |
| 2 | Message requests (P1-1) | Accepted chat with a stranger, and a chat with a "following only" user, **accepted** | High | No. Phase 1 made follow records trustworthy, which makes a rules check possible. |
| 3 | Private communities (P1-5) | Self-membership with `role: 'admin'`, and a second membership under any document ID, **accepted** | Medium | No |
| 4 | Verified college lock (P1-2) | Verified user changes college and **stays verified** | High | No |
| 5 | Radar opt-in (P1-3) | **Unverified** and **suspended** callers see a user from **another college** who **never opted in** | **High (privacy)** | No |
| 6 | Profile-photo moderation (P1-8) | Arbitrary external `avatar`/`photoURL`/`campusAvatarUrl` **accepted**; verified users skip moderation **by design** | Medium–High | No |
| 7 | Security headers (P1-10) | `vercel.json` has only a rewrite | Medium–High (defence in depth) | No |
| 8 | App Check and rate limits (P1-9) | Arbitrary-shape `collegeRequests` and pre-"approved" `verificationRequests` **accepted**; App Check prepared but off | Medium | Partly. App Check client and the Functions wrapper are prepared but off. Private media and Radar have their own throttles. |
| 9 | Gamification and counter integrity (P1-4) | Own level to 99, +1000 XP per write, self-awarded `campus_verified` badge, forged xpLog for another user, forged followers/share/members counters, `communityDeleted` on any post: **all accepted** | Medium | **Partly (Phase 1):** cross-user writes can't touch level, streak or badges, and badges can't be awarded to others |

**Correction to Phase 2:** `communityDeleted` is written (`communityService.js:611`) but **read nowhere**. Forging it currently hides nothing, so it's a data-integrity issue only (Phase 2 R-C said it "can hide any post").

**Production note:** none of Phase 1, 3 or 3.5 is deployed. Phase 4A's rules changes will ship in the **same** coordinated rules deploy as Phase 1. The old clients (production `main` web and the 24 Nov APK) are already incompatible with the Phase 1 rules, so the plan assumes the existing rule: deploy functions, rules, web and the new APK together (release checklist §3.3–3.5).

---

## 1. Recommended order

| Step | Workstream | Why this position |
|---|---|---|
| **1** | **5 Radar opt-in** (server + client) | Largest privacy exposure: every existing user is discoverable by location by default, including to unverified and suspended accounts. The server fix protects **all** clients, old ones included, as soon as `radarNearby` is redeployed. Small, self-contained, no legacy-data migration (positions expire within 1 h). |
| **2** | **2 Message requests** (rules) | Easiest abuse to script (any verified account can open an accepted DM with anyone). Rules-only. |
| **3** | **1 Attachment URLs** (rules + renderer) | The renderer fix also protects against messages **already stored** in production, on the new client. Rules close new writes. |
| **4** | **4 Verified-college lock** (rules + server + Edit Profile) | Restores trust in "verified at college X", which Marketplace, notices, leaderboards and (optionally) Radar's same-campus filter depend on. |
| **5** | **3 Private-community joins** (rules + two client transactions) | Lower impact than 1–4: private content isn't read-gated anyway (see decision D3). |
| **6** | **9a Gamification and counters, rules-only interim** | Stops forgery without breaking old clients (counters stay client-written, but only ±1 and tied to the real document). |
| **7** | **8a Shape checks** (rules) | Small. Ships with the same rules batch as steps 2–6. |
| **8** | **7 Security headers, report-only** | Independent; can run in parallel at any time. Enforce only after a preview soak. |
| **9** | **6 Photo moderation** | Needs decisions D6a/D6b first (provider; verified fast path; manual review). |
| **10** | **8b App Check (monitor) and abuse throttling** | Needs external setup (reCAPTCHA Enterprise key, Play Integrity, Android plugin, a new APK). |
| **11** | **9b Server-authoritative gamification and counters** (triggers + recount script) | Largest change; only after steps 6 and 10 and once old clients are gone. |

Steps 2–7 form **one rules batch** (one emulator suite run, one rules deploy). Steps 1, 3 (renderer), 4 (server) and 9 add functions or client changes that ship with the same release.

### Dependencies

- **4 → 5:** a same-campus Radar filter (decision D5b) is only meaningful once `collegeId` can't be changed while verified. Without the filter, 5 doesn't depend on 4.
- **4 → 9:** leaderboards group by `userProgress.collegeId`, which the owner can write freely today. Workstream 9a must bind it to the user's college.
- **3 ↔ 9:** community join, accept and create transactions also write `membersCount`. Both sets of rule changes must agree.
- **2, 9 ↔ follows:** both rely on `follows/{follower}_{following}` being trustworthy (Phase 1 P0-4, done).
- **1, 6 ↔ 7:** the CSP is the second line of defence for injected URLs. `img-src` must allow every avatar and media host actually in use, so 7 is report-only until 6 settles which hosts photos can come from.
- **8 ↔ all:** App Check enforcement needs the Android Play Integrity plugin, so a new APK must be the minimum version first.
- **Every rules step ↔ Phase 1:** the same rules deploy; functions first (release checklist §3.3 → §3.4).

---

## 2. Workstreams

### WS5 · Radar opt-in privacy (P1-3), step 1

**Code paths**
- `src/pages/RadarPage.jsx:72`: `radarEnabled = … (myProfile?.radarVisible !== false)`. An unset value counts as **visible**. The toggle writes `users.radarVisible` (`:87`); the copy at `:189` says "Students on your campus can discover you".
- `src/pages/SettingsPage.jsx:93`: shows "Visible" unless the value is `false`.
- `functions/functions/radar.js`, `makeRadarNearbyHandler` (`:178–255`):
  - The caller is only required to be signed in and have a profile.
  - No `verifiedCampus` check; no `moderationStatus` check.
  - It stores the caller's position whenever `caller.radarVisible !== false` (`:197–212`).
  - Candidates are excluded only if `radarVisible === false` (`:248`), with no campus filter.
- `firestore.rules:1560` `radarLocations`: already owner-read and server-write only. **No rules change needed.**
- `functions/functions/retentionCleanup.js`: deletes positions older than 1 h. `STALE_MS` = 10 min (`radar.js:32`).

**Impact:** any account, including unverified and suspended ones, near a campus sees every user within 300 m (rounded distances) who never touched the toggle. The Privacy Policy and Play declarations say "only if you turn Radar on". Approved decision 15: existing users stay invisible until they opt in.

**Reproduce (disposable data):** in the emulator, seed users `erin` (verified, other college, `radarVisible` unset, fresh `radarLocations`), `dave` (unverified) and `sam` (suspended). Call the real `makeRadarNearbyHandler` as `dave` and as `sam`: today both receive `erin` (probes WS5-a, WS5-b).

**Fix design**
- **Server**, after the auth check:
  - the caller must have `verifiedCampus === true`, `moderationStatus !== 'suspended'` (and `!== 'restricted'`, decision D5c) and `radarVisible === true`; otherwise refuse with a clear `failed-precondition`;
  - for a caller who isn't opted in, delete any stored position;
  - candidates must have `radarVisible === true`, `verifiedCampus === true` and not be suspended;
  - optional same-campus filter (D5b).
- **Client:**
  - `radarEnabled = radarVisible === true`;
  - turning Radar on shows a one-time consent sheet (what's shared, with whom, how to turn it off), and only then writes `radarVisible: true`;
  - turning it off is immediate;
  - Settings shows "Off" by default;
  - unverified users see "Verify your campus to use Radar".
- **Old clients:** they still default to "visible" in their own UI, but the server ignores them until `radarVisible === true` is stored, and they get a clear error. **Server-side protection covers every client.**

**Regression tests:** extend `tests/rules/radar-nearby.emulator.test.mjs`:
- never-opted-in users are excluded;
- `radarVisible: false` users are excluded;
- unverified, suspended and (if chosen) restricted callers are refused;
- a non-opted caller's stored position is deleted;
- an opted-in, verified pair still find each other;
- the optional same-campus filter.

Plus a unit test for the `RadarPage` default-off state, the consent sheet, and the unverified message.

**Deployment:** redeploy `radarNearby`; web and APK. No index or rules change.

**Legacy and compatibility:**
- Every current user becomes invisible until they opt in (intended), and existing positions expire within 1 h.
- Update the Privacy Policy draft and the Play data-safety text: documents only, no code.

### WS2 · Message-request enforcement (P1-1), step 2

**Code paths**
- `firestore.rules:712–721` (chat create): `status` defaults to `'accepted'`. The only constraint is that a `pending` chat names the caller as `requestedBy`. There's no follow check and no `messagePrivacy` check.
- `src/firebase/chatService.js:197–255`:
  - `shouldStartAsRequest` (pending unless either person follows the other);
  - `assertMessagingAllowed` (`messagePrivacy: 'following'`, `everyone` otherwise);
  - both run **only in the client**.
- Callers of `getOrCreateChat`: profile, Radar card, community member row, story reply, share sheet, Lost & Found claim, Marketplace enquiry.
- The existing pending flow is already server-enforced: the `pendingMessageCount < 1` message cap (`:852–857`), acceptance only by the non-requester, and `requestedBy` is immutable.

**Impact:**
- Any verified account can open an **accepted** DM with anyone, which skips the request inbox, and can message people who chose "only people I follow".
- It's harassment and spam at scale, and the privacy setting is cosmetic.

**Reproduce:** probes WS2-a (accepted chat between non-followers) and WS2-b (chat with a "following only" user).

**Fix design (rules only):**
- **Status rule:** `status == 'accepted'` only if a follow exists in either direction:
  - `exists(follows/{me}_{other})` with matching `followerId`/`followingId` fields (via `get`, so pre-Phase-1 records with wrong fields don't count), **or** the same check on `follows/{other}_{me}`;
  - otherwise the status must be `pending` with `requestedBy == me` and `pendingMessageCount == 0`.
- **Privacy rule:** if `get(users/{other}).data.messagePrivacy == 'following'`, creation (pending or accepted) requires `follows/{other}_{me}`.
- **Read budget:** the chat create rule then reads about 8 documents (caller verification and suspension, two blocks, two follows, the other user), under the 10-read limit for a single write. A test must prove it stays under.

**Regression tests:** new `tests/rules/phase4a-message-requests.emulator.test.mjs`:
- **Exploits refused:**
  - accepted chat without a follow;
  - accepted chat with a malformed legacy follow (right ID, wrong fields);
  - any chat to a "following only" user who doesn't follow the sender;
  - `pendingMessageCount` preset above 0.
- **Legit paths:**
  - one-way and mutual follows → accepted;
  - no follow → pending;
  - "following only" user who follows the sender → allowed;
  - request accept and decline flows;
  - Lost & Found and Marketplace enquiry chats (pending unless following);
  - story replies.

**Deployment:** rules only.

**Legacy and compatibility:**
- Existing chats are untouched (update rules unchanged).
- Old clients make the same decision as the new rules, except with legacy malformed follow records (Phase 2 R-E), where an old client would try "accepted" and fail with a generic error. Rare; the read-only data check in release checklist §1.4(a) sizes it.
- **Product effect:** Marketplace enquiries and Lost & Found claims to non-followers arrive as **requests**. That's already the intended client behaviour; the rules just enforce it.

### WS1 · Chat attachment URL security (P1-7), step 3

**Code paths**
- `firestore.rules:830–858` (message create): no validation of `type`, `imageUrl`, `fileUrl`, `fileName`, `mimeType` or `fileSize`. The update rule (`:874–880`) can't change URLs (only text, read, deletedFor and reactions).
- **New clients** store a Storage **path** (`chatMedia/{chatId}/{uid}/…`, `chatService.js:663–700`).
- **Old clients** (production `main`) store a full `https://firebasestorage.googleapis.com/v0/b/<bucket>/o/chatMedia%2F…?alt=media&token=…` URL (`main:src/firebase/chatService.js:655, 670, 693`).
- **Renderer:**
  - `src/media/privateMedia.jsx:106` `usePrivateMediaUrl` passes **any non-private string through unchanged**;
  - `freshDownloadUrl` (`:95`) returns it too;
  - `MessageBubble.jsx:466` puts it in `<a href>` (file), and `:488` uses it as the voice-player source;
  - `ChatMediaModal.jsx:8–15` `PrivateLink` does the same.
- `groupAvatar`: only group admins can change it (`firestore.rules:777`), but any string is accepted. Rendered as `<img>` only (low).
- Shared cards (`src/sharing/SharedCard.jsx`) render images from the referenced document, `<img>` only (low).

**Impact:**
- Any chat participant can post a "file" whose tap opens `javascript:` or a phishing site, and an "image" that loads an external tracking pixel (reveals the viewer's IP and the read time).
- Script execution didn't happen in desktop Chrome (`target=_blank` + `noopener`). **Android WebView behaviour is untested.**

**Reproduce:** probes WS1-a and WS1-b. Then a browser check on the local E2E environment with a **disposable** chat (new test accounts) to confirm the rendered link is dropped.

**Fix design**
- **Rules:**
  - `type` must be one of the known types (`text`, `image`, `file`, `voice`, `call`, `shared`; confirm the full list in code);
  - `imageUrl` and `fileUrl`, when present, must be either the path `chatMedia/{chatId}/{senderId}/<name>` or the legacy Firebase Storage download URL for exactly that chat and sender (string `matches()` built from `chatId` and `request.auth.uid`);
  - `fileName` ≤ 200 characters; `mimeType` ≤ 100; `fileSize` is a number.
- **Renderer:**
  - one `safeMediaSource()`: private paths resolve through the server as today;
  - Firebase Storage URLs are converted to paths (already done by `privatePathOf`);
  - **anything else becomes `null`**, so there's no link (file card shows "unavailable");
  - applied in `usePrivateMediaUrl`, `freshDownloadUrl`, `PrivateLink` and the voice player;
  - this also neutralises messages already stored in production.

**Regression tests:**
- **Rules:**
  - `javascript:`, `data:`, external https, another chat's path and another sender's path are refused;
  - the current path and the legacy URL form are accepted;
  - unknown `type` is refused.
- **Unit:** `usePrivateMediaUrl` and `PrivateLink` with `javascript:`, `data:text/html`, external https → no `href`; a path → resolved URL.
- **Browser** (disposable chat): an injected link isn't rendered.

**Deployment:** rules; web and APK.

**Legacy and compatibility:** old clients' legacy URLs remain accepted, so old clients keep working. Stored malicious links stop working on new clients through the renderer.

### WS4 · Verified-college lock (P1-2), step 4

**Code paths**
- `firestore.rules:214–218` (users update): the owner may change everything except `verifiedCampus`, `moderationStatus`, an unreserved `username` and `email`. That includes `collegeId`, `college`/`collegeName`, `verificationStatus` and `verificationMethod`.
- `src/pages/EditProfilePage.jsx:380` writes `collegeId` freely.
- **What trusts `users.collegeId`:**
  - Marketplace listing and seller rules (`firestore.rules:1321, 1379, 1388`);
  - campus notices audience (`:1546`);
  - "from your campus" features;
  - leaderboards (`userProgress.collegeId`, owner-writable at `:1629`);
  - (optionally) the Radar same-campus filter.
- **Server:** `adminReviewVerificationRequest` (`functions/functions/index.js:1073`, update at `~1099`) sets only `verifiedCampus: true`; it doesn't record **which** college was verified. `adminSetUserVerification` (`:1411`) likewise. The request document carries `collegeId` (`src/firebase/verificationService.js:28`).

**Impact:** a student verified at college A can switch to college B and appear as a **verified** member of B (verified badge, notices, Marketplace "student of B", leaderboard of B).

**Reproduce:** probe WS4.

**Fix design** (needs decision D4):
- **Option A (recommended):**
  - **freeze** `collegeId`, `college` and `collegeName` while `verifiedCampus == true` (rules: unchanged);
  - Edit Profile shows the college read-only with "Contact support to change college";
  - Admin resets verification when a student really moves.
  - No backfill needed.
- **Option B:** allow the change, but a server trigger sets `verifiedCampus: false` when `collegeId` changes. More moving parts, and it loses verification on mistakes.
- **In both options:**
  - approval also writes `verifiedCollegeId` (for audit and future use);
  - `userProgress.collegeId` may only equal `users/{uid}.collegeId` (ties into 9a).

**Regression tests:**
- **Refused:** verified user changes `collegeId`, `college` or `collegeName`; owner writes a `userProgress.collegeId` that differs from the profile.
- **Allowed:** unverified user changes college freely; the Admin verification flow still works; Marketplace seller profile creation still matches the college.

**Deployment:** rules; `adminReviewVerificationRequest` and `adminSetUserVerification` redeploy (Admin functions, behaviour only adds a field; **Admin authentication untouched**); web and APK.

**Legacy and compatibility:**
- Existing verified users who already switched college can't be detected without a production read. Read-only check: compare `users.collegeId` with the user's latest approved `verificationRequests.collegeId`.
- Old clients' Edit Profile college change for verified users fails with a generic error.

### WS3 · Private-community approval (P1-5), step 5

**Code paths**
- `firestore.rules:1125–1133` (`communityMembers` create):
  - the user may create **any** membership document where `uid == self`, for **any** community, with **any** `role`;
  - the document ID isn't bound to `{communityId}_{uid}`;
  - the ban check uses the composite key, so a random ID also defeats the ban lookup's intent.
- Owners and admins may create memberships for **anyone**, with no pending request required.
- Client:
  - `communityService.js:285` `joinCommunity` refuses private communities **in the client only**;
  - `acceptRequest` (`:365`) checks a pending `communityRequests/{cid}_{uid}`, again in the client;
  - `createCommunity` (`:188`) writes the community and the owner's `role: 'owner'` membership in **one transaction**.
- **Effects of a forged membership:**
  - appears in member lists with any role;
  - receives the community's **announcement notifications** (`notifications/triggers.js:312` fans out to `communityMembers`);
  - the client UI may treat the role as staff (rule-protected actions still use `communities.admins`).
- **Finding:** "private" only gates **joining**. Posts in private communities are `visibility: 'public'` (`firestore.rules:329`), and `communities/{id}/announcements` are readable by any signed-in user (`:1099`). Neither the rules nor the UI hide private-community content from non-members.

**Impact:** medium. Forged membership or staff role in a private community, and announcement pushes, but no content that isn't already readable.

**Reproduce:** probes WS3-a (own `admin` membership in a private community) and WS3-b (second membership under a random ID).

**Fix design (rules):**
- `memberId == communityId + '_' + uid` always.
- **Self-create:**
  - `role == 'member'` only when the community's `privacy != 'private'`;
  - **or** `role == 'owner'` only when `getAfter(communities/cid).data.ownerId == uid` (the create-community transaction).
- **Owner or admin create:**
  - only `role == 'member'`, and only when a pending `communityRequests/{cid}_{uid}` exists and is deleted in the same transaction (`existsAfter == false`); this is the accept flow;
  - staff role changes keep using `communities.admins` (unchanged).
- **Update:** `role` changes only by the owner or admins (already the case).

**Regression tests:**
- **Refused:** self-join private; self-join with role admin or owner; random document ID; owner or admin adding someone without a pending request; banned user rejoining.
- **Allowed:** public self-join as member; create community (owner membership); accept request; leave; mute own membership.

**Deployment:** rules; small client changes only if a flow needs adjusting (current flows already match).

**Legacy and compatibility:**
- Existing forged or random-ID memberships stay until cleaned up. Read-only scan: memberships whose ID isn't `{cid}_{uid}`, and private-community memberships with no matching approval trail.
- Old clients use the same flows, so they're unaffected.

**Decision D3:** should private-community **content** (posts, announcements, member list) be readable only by members? That's a larger change (posts rules, feeds, notifications, indexes), so it's proposed as a separate item, not part of 4A.

### WS9 · Gamification and counter integrity (P1-4): 9a in step 6, 9b in step 11

**Code paths (rules)**
- `userProgress` (`firestore.rules:1629`):
  - the owner can change `xp`, `level`, `currentStreak`, `longestStreak`, `badgeCount` and `collegeId` with up to ±1000 per write, unlimited writes;
  - `level` has **no** delta check;
  - others can create or raise XP-type fields up to 1000 per write.
- `userBadges/{uid}/earned/{badgeId}` (`:1650`): the owner creates **any** badge, including `campus_verified`.
- `xpLog/{uid}/entries` (`:1662`): **anyone** creates entries in **anyone's** log.
- **Counters:**
  - `users.followersCount`/`followingCount`: any signed-in user, any value (`:214–218`);
  - posts `commentsCount`, `shareCount`, `communityDeleted`: any value (`:340–342`);
  - comments `replyCount` (`:379`);
  - `communities.membersCount` (`:1072`).

**Code paths (client and server)**
- `src/gamification/xpService.js` `awardXP`: 15 activity types awarded **client-side**, including cross-user ones (`like_received`, `comment_received`, `followed`).
- `badgeService.js` `checkAndAwardBadges`.
- **Counters are written in the same transaction as the action:** follow and unfollow (`profileService.js`), comment and reply (`engagementService.js:228–230`), join and accept and create community (`communityService.js`), share (`engagementService.js:646`).
- **Server:** `applyVerifiedCampusReputationBonus` (`index.js:794`) writes `userProgress`; `notifyOnProgressUpdated`/`notifyOnBadgeEarned` notify from these documents.

**Phase 1 already did:** cross-user writes can't change level, streak or badges; badge checks run only for the signed-in user (`badgeService.js`). That stopped forged level-up and badge **notifications to others**. Self-forgery and all counters remain.

**Impact:**
- **Leaderboards, levels and badges are untrustworthy.** A self-awarded `campus_verified` badge is misleading, although the real verified badge comes from `users.verifiedCampus`.
- **Follower, share and member counts can be faked** for anyone.

**Reproduce:** probes WS9-a…h.

**9a: rules-only interim (step 6). Keeps old clients working:**
- **Counters** move only by exactly ±1, tied to the real document in the same write:
  - `followersCount` +1 only if `existsAfter(follows/{caller}_{uid})` and it didn't exist before (−1 the reverse); same for `followingCount`;
  - `commentsCount`/`replyCount` +1 only with a new comment by the caller in the same transaction;
  - `membersCount` +1 or −1 only with the caller's membership created or deleted, or the accept flow;
  - `shareCount` +1 at most once per caller per post (needs a share marker document; or freeze `shareCount` and count server-side; decision D9b).
- **`communityDeleted`:** only the community owner, only `true`, only on posts of that community.
- **`userBadges`:**
  - create only for badges whose condition is checkable in rules (for example `campus_verified` only if `users.verifiedCampus == true`);
  - otherwise server-only (decision D9a);
  - owner update of `seen` only.
- **`xpLog`:** create only in the caller's own log.
- **`userProgress`:**
  - the owner's `level` must equal the level derived from `xp` (or change by at most +1);
  - `collegeId` must equal the profile's (ties to WS4);
  - streak ±1 per day;
  - cross-user XP keeps the Phase 1 bounds.

**9b: server-authoritative (step 11):**
- Cloud Function triggers award XP, badges and progress from the source documents (posts, comments, likes, follows, memberships, stories, Lost & Found, saves), and maintain all counters, as `onStoryLikeWritten` already does.
- Rules make `userProgress`, `userBadges`, `xpLog` and the counters server-only.
- A **recount script** (dry run by default) corrects inflated counters and progress.
- Only once old clients are gone, because their transactions include counter writes (which would fail as a whole).

**Regression tests:**
- **9a:** every WS9 probe refused, with legitimate controls for follow and unfollow, comment and reply, join, accept and leave, create community, share, own XP award, and the `campus_verified` badge for a verified user.
- **9b:** trigger tests with the real modules, plus the recount script against seeded data.

**Deployment:**
- **9a:** rules only.
- **9b:** new triggers (Firestore), possibly indexes, a one-time recount script (separate approval; production write), then rules.

**Legacy and compatibility:**
- **9a:** old clients' cross-user `awardXP` writes already fail silently (Phase 1). Their transactions stay valid because the ±1 shapes match what they do.
- **9b:** existing inflated values stay until the recount (decision D9c).

### WS8 · App Check and rate limits (P1-9): 8a in step 7, 8b in step 10

**Code paths**
- `src/firebase/appCheck.js`: reCAPTCHA Enterprise on the web only, and only if `VITE_APPCHECK_RECAPTCHA_SITE_KEY` is set; **no Android provider**.
- `functions/functions/index.js:52–64`: the `onCall` wrapper sets `enforceAppCheck` from `APP_CHECK_ENFORCE` (off). It covers 10 app callables, including `createGroupChat`, `addGroupMembers`, `radarNearby` and `getPrivateMediaUrls`. Admin callables are exempt by design.
- **Existing throttles:** `getPrivateMediaUrls` (`rateLimits`, `privateMedia.js:174`) and Radar (`MIN_INTERVAL_MS` 5 s).
- **No throttles** on messages, follows, comments, likes, reports, story replies, group creation (Phase 2 R-H), college or verification requests.
- **Shape gaps:**
  - `collegeRequests` create: any signed-in user, any shape and size (`firestore.rules:1218`);
  - `verificationRequests` create: only `uid == self`; any other fields, including `status: 'approved'` (`:1672`).

**Impact:** spam and scraping at scale with throwaway accounts; storage cost; Admin-queue pollution.

**Reproduce:** probes WS8-a and WS8-b. Throttling: a loop of writes from one disposable account in the emulator (no limit today).

**8a: shape checks (rules, step 7):**
- `collegeRequests`: `hasOnly([...])`, string sizes, `requestedBy == caller`, `status == 'pending'`.
- `verificationRequests`: `hasOnly`, `status == 'pending'`, null `reviewedBy`/`reviewedAt`, a `documentPath` under `verificationDocuments/{caller}/`.
- `reports`: `hasOnly`, a known `targetType`, reason length.

**8b: throttling and App Check (step 10, decision D8):**
- **Server-side throttles** where a server is already in the path: `createGroupChat`/`addGroupMembers` (per-user per-hour counter in `rateLimits`), reports and verification requests (a trigger that flags or auto-restricts beyond N per hour).
- **Rules-based throttles** on very-high-volume writes (messages, comments) only if needed. They require a companion "last write" document in every write, which breaks old clients, so they belong after old clients are gone.
- **App Check:** register reCAPTCHA Enterprise (web) and Play Integrity (Android). Add `@capacitor-firebase/app-check` (new dependency, native build). **Monitor 1–2 weeks**, then enforce per product (`docs/APP_CHECK_ROLLOUT.md`).

**Regression tests:**
- **8a:** every malformed shape refused; the real client payloads accepted (`verificationService.js`, `userProfile.js createVerificationRequest`, the college request form, the report modal).
- **8b:** the rate counter refuses the N+1th call within the window and resets after it.

**Deployment:**
- **8a:** rules.
- **8b:** functions; reCAPTCHA Enterprise key (**billed** above the free tier); Play Integrity setup; Android rebuild; console enforcement later.

**Legacy and compatibility:**
- `userProfile.js createVerificationRequest` writes a different shape (`name`, `college`, `idCardUrl`) from `verificationService.js`. Both shapes must stay valid, or the older one must be retired.
- App Check enforcement breaks old APKs and scripts (intended, but only after migration).

### WS7 · Security headers (P1-10), step 8

**Code paths**
- `vercel.json`: only a SPA rewrite.
- `index.html:12`: an **inline script** (theme boot). It needs a CSP hash or `'unsafe-inline'`; the admin build's `admin-app/index.html:11` has one too.
- `/admin` (web Admin panel) is served from the same origin.
- **External hosts in use:**
  - Google Fonts (`fonts.googleapis.com`, `fonts.gstatic.com`);
  - Firebase (`*.googleapis.com`: Firestore, Identity Toolkit, Secure Token, Storage);
  - Cloud Functions / `mediaProxy` (`*.cloudfunctions.net` or `*.run.app`);
  - Google sign-in (`apis.google.com`, the auth-domain iframe);
  - App Check reCAPTCHA (`www.google.com`, `www.gstatic.com`) when enabled;
  - `blob:`/`data:` for previews, voice and SVG avatars.

**Impact:** no clickjacking protection (including `/admin`); no second line of defence against injected links or scripts (WS1); referrers leak full URLs.

**Fix design:**
- `vercel.json` `headers` for all routes:
  - `Strict-Transport-Security`;
  - `X-Content-Type-Options: nosniff`;
  - `X-Frame-Options: DENY` plus `frame-ancestors 'none'`;
  - `Referrer-Policy: strict-origin-when-cross-origin`;
  - `Permissions-Policy: camera=(self), microphone=(self), geolocation=(self)`.
- **CSP as `Content-Security-Policy-Report-Only` first:** `default-src 'self'`; `script-src` self + inline hash + Google sign-in/reCAPTCHA hosts; `connect-src` Firebase and Functions hosts; `img-src` self, `data:`, `blob:`, Storage hosts, `mediaProxy`, plus any avatar host found in use; `frame-src` the auth domain and reCAPTCHA; `object-src 'none'`; `base-uri 'self'`.
- Enforce only after a soak on a Vercel **preview** with no violations.
- **Android:** the Capacitor app is served locally, so Vercel headers don't apply. A `<meta>` CSP in `index.html` would cover it (decision D7).

**Regression tests:**
- A unit test that `vercel.json` contains the required headers (no weakening later).
- A manual preview check: login (email and Google popup), chat media, voice, calls, Radar, Admin panel, fonts; a browser console with no CSP violations.

**Deployment:** Vercel only (web). No Firebase change.

**Legacy and compatibility:** the report-only stage can't break anything. Enforcement can break Google sign-in or media if a host is missed, which is why it's staged.

### WS6 · Profile-photo moderation bypass (P1-8), step 9

**Code paths**
- `functions/functions/index.js:85–214` `moderateProfilePhoto`: moderates a quarantined upload (OpenAI `omni-moderation`, secret `OPENAI_API_KEY`, **undecided, R14**), copies SAFE images to `campusAvatars/`, and **returns** `finalUrl`; the **client** then writes it.
- `src/avatar/ProfilePhotoEditor.jsx:180`: **verified users skip quarantine and moderation entirely** ("verified fast path") and upload straight to `campusAvatars/{uid}/…`.
- `src/auth/pages/CreateProfilePage.jsx:195` and `src/auth/utils/storage.js`: the onboarding photo goes straight to `profileImages/{uid}`, **unmoderated**.
- **Storage rules:** `profileImages/{uid}` (`storage.rules:53`) and `campusAvatars/{uid}/…` (`:94`) allow **direct owner upload**; `quarantine/profilePhotos` (`:103`) is owner-only.
- **Firestore:** `avatar`, `photoURL`, `campusAvatarUrl` and `avatarMode` on `users/{uid}` are owner-writable with **any value** (`firestore.rules:214`). The avatar picker writes an SVG `data:` URL (`CampinityAvatarPicker.jsx:63`).
- There's **no Admin UI** for the `REVIEW` queue (`profilePhotoReviews`). `AdminPhotoVerificationPage` reviews **ID verification**, not profile photos.

**Impact:**
- Explicit or abusive profile photos shown across the app.
- **External image URLs** act as tracking pixels for everyone who views the profile.
- Moderation only applies to unverified users who use the editor, so it's effectively optional.

**Reproduce:** probes WS6-a and WS6-b; a direct Storage upload to `campusAvatars/` (Storage emulator, disposable account; already confirmed by the audit's `F-PHOTO`).

**Fix design (depends on D6a/D6b):**
- The **server writes** the photo fields: the moderation callable sets `users.avatar`/`photoURL`/`avatarMode` itself on SAFE.
- **Rules:**
  - the owner may set `avatar`/`photoURL` only to `''` (remove) or to their own `campusAvatars/{uid}/…` Storage URL (for an existing value: unchanged);
  - `campusAvatarUrl` only to a bounded `data:image/svg+xml` generated avatar (or replace with an `avatarId`).
- **Storage:** `campusAvatars/` and `profileImages/` writes become **server-only**; clients upload only to `quarantine/`.
- **Verified fast path:** remove it, or keep it but still moderate (D6b).
- **Onboarding:** use the same quarantine → moderate flow.
- **If no provider is approved:** `REVIEW` for everyone plus an Admin review screen. That's a new Admin capability, so it needs separate approval.

**Regression tests:**
- **Rules and Storage:** direct external URL refused; direct upload to `campusAvatars/` and `profileImages/` refused; remove photo allowed; generated avatar allowed.
- **Function** (fake provider): SAFE writes the profile; BLOCK deletes; REVIEW queues; the uid prefix is enforced.

**Deployment:** Storage and Firestore rules; `moderateProfilePhoto` (and the `OPENAI_API_KEY` secret, or another provider); web and APK.

**Legacy and compatibility:**
- Existing photos stay. Optionally, a dry-run scan lists users whose `avatar`/`photoURL` isn't a project Storage URL.
- **Old clients can't change photos** once Storage writes are server-only; that's acceptable at the coordinated release.
- **Without an approved provider, photo changes stop working.** Hence the decisions first.

---

## 3. Deployment requirements (all need separate approval; nothing is deployed in 4A planning)

| Item | Kind | Workstreams | Order |
|---|---|---|---|
| Firestore rules (one batch, with Phase 1) | Rules | 1, 2, 3, 4, 6, 8a, 9a | After functions (release checklist §3.3 → §3.4) |
| Storage rules | Rules | 6 | With §3.6 (needs the IAM role already listed in checklist §2) |
| `radarNearby` | Function redeploy | 5 | Before or with the web release |
| `adminReviewVerificationRequest`, `adminSetUserVerification` | Admin function redeploy (adds `verifiedCollegeId`; **no Admin-auth change**) | 4 | With functions |
| `moderateProfilePhoto` (+ secret or provider) | Function + secret | 6 | After decision D6a |
| `createGroupChat`/`addGroupMembers` throttle, report/verification abuse trigger | Functions | 8b | Later step |
| Server-authoritative gamification triggers + recount script | Functions + script (production write) | 9b | Last |
| `vercel.json` headers | Vercel | 7 | Report-only first, then enforce |
| App Check keys, Play Integrity, Android plugin | Console + dependency + APK | 8b | Monitor, then enforce |
| Indexes | — | None identified for 4A so far (9b may add some) | — |
| Privacy Policy / Play data-safety text | Documents | 5 (and 6) | Before release |

**Read-only production checks to add to release checklist §1.4 (with approval):**
- verified users whose `collegeId` differs from their latest approved request (WS4);
- `communityMembers` with non-composite IDs or self-joined private memberships (WS3);
- non-Storage avatar URLs (WS6);
- counters wildly out of range (WS9).

---

## 4. Decisions needed from the owner

| ID | Decision | Recommendation |
|---|---|---|
| **D4** | Verified student changes college: **freeze** the college while verified (Admin resets verification for real moves), or allow the change and **auto-reset** verification? | **Freeze** (no backfill, simplest, no accidental loss of verification). |
| **D5a** | Radar queries: require the caller to be **verified, not suspended and opted in**? | Yes. |
| **D5b** | Radar results: **same campus only**, or anyone opted-in within 300 m? | Same campus only, after WS4. |
| **D5c** | Exclude `restricted` accounts from Radar too (not only `suspended`)? | Yes. |
| **D3** | Should private-community **content** be members-only (a larger, separate change)? | Yes, as a separate later item; 4A fixes only joins and roles. |
| **D6a** | Photo moderation provider: approve **OpenAI** (`OPENAI_API_KEY`, R14), choose another provider, or **manual Admin review** (new Admin screen and callable, which needs Admin-capability approval)? | Decide before WS6; without one, server-only photos would block all photo changes. |
| **D6b** | Keep the **verified-user fast path** (no moderation), or moderate everyone? | Moderate everyone. |
| **D7** | Add a `<meta>` CSP for the Android app (Capacitor), or web headers only for now? | Web headers first (report-only); the Android meta CSP later, once the policy is proven. |
| **D8** | Throttling approach: server-side counters on callables plus abuse-flagging triggers now, rules-based throttles only after old clients are gone? And approve reCAPTCHA Enterprise (billed above the free tier) and the Android App Check plugin? | Yes to the staged approach. App Check in monitor mode first. |
| **D9a** | Which badges may clients still create in 9a (only rule-checkable ones such as `campus_verified`), with the rest moving to the server in 9b? | Yes. |
| **D9b** | `shareCount`: add a per-user share marker (so +1 once per user), or freeze it until 9b? | Freeze until 9b (owner-only display today). |
| **D9c** | 9b recount: reset inflated XP, counters and badges from source data (production write, dry run first), or keep historical values? | Recount counters; keep XP but cap or derive levels. Dry run first. |

---

## 5. Test strategy

- **Isolation:** every reproduction runs in a **throwaway** Firestore emulator (the rules runner's own port 8089 and project), with **disposable** accounts. The shared E2E emulators are never written or cleared. Browser checks use new disposable test accounts created for the check, and only where a browser is needed (WS1 rendering, WS5 consent, WS7 preview).
- **Before the fix:** each workstream starts by committing its exploit tests and showing them failing on the current rules or code, the same "reproduce, then fix" pattern as Phases 1–3.5. The 21 probes in §0 become committed regression tests (closing P1-12 for these findings).
- **After the fix:** full unit suite, full rules + Functions emulator suite, Storage suite (run **after** E2E, because it removes the shared Storage temp folder), E2E driver where relevant, web and admin builds.
- **New files (planned):**
  - `tests/rules/phase4a-message-requests.emulator.test.mjs`
  - `…-attachments…`
  - `…-communities…`
  - `…-college-lock…`
  - `…-gamification-integrity…`
  - `…-request-shapes…`
  - additions to `radar-nearby.emulator.test.mjs`
  - Storage-rules additions for WS6
  - unit tests for the media sanitiser, the Radar consent flow and the `vercel.json` headers

## 6. Not in Phase 4A

- P1-11 (first-run Admin password) needs Admin-auth approval.
- D3 (members-only private content) is proposed separately.
- 9b and 8b's rules-based throttles come after old clients are retired.
- Phase 4B (mascot and animation), Phase 5 (Campinity Official), legal (P0-5).

## 7. Implementation status (27 November 2026)

The owner approved D4, D5, D6a, D6b, D8 and D9 (D9a, D9b); D3 stays separate. Every workstream followed the same steps: reproduce, fix, regression tests (failing before, passing after), full suites, builds. Details: `docs/PHASE_4A_IMPLEMENTATION_REPORT.md`.

| Workstream | Status | Evidence (new tests: before → after) |
|---|---|---|
| WS5 Radar opt-in (D5) | **Implemented**: server-enforced (verified, unrestricted, explicit opt-in, same college); off by default; consent step | Emulator 10 failed → 11/11; UI 7 failed → 9/9 |
| WS2 Message requests | **Implemented**: rules decide pending/accepted and enforce "following only" | 6 failed → 12/12 |
| WS1 Attachment URLs | **Implemented**: rules allow only this chat's and sender's storage (legacy URL form for old apps); the renderer never links anything else, so stored bad links are neutralised | 11 failed → 14/14; render 21 failed → 22/22 |
| WS4 Verified-college lock (D4) | **Implemented**: college frozen while verified; the Admin functions record `verifiedCollegeId`; an Admin reset unlocks it | 7 + 4 failed → 13/13 + 5/5 |
| WS3 Private-community memberships | **Implemented** (membership and role integrity only; D3 content gating separate) | 8 failed → 13/13 |
| WS9 XP, badges and counters (D9) | **Rules part implemented**: levels, streaks, cross-user awards, badges, xpLog, follower/member/comment counters bounded or tied; shareCount frozen; `communityDeleted` owner-only. **Still to do:** server-authoritative awarding plus a recount (dry run first) | 12 failed → 21/21 |
| WS8 Request shapes | **Implemented** for verification and college requests (reports already checked) | 6 failed → 10/10 |
| WS7 Security headers | **Implemented**: enforced safe headers; CSP **report-only** | 5 failed → 5/5 |
| WS6 Photo moderation (D6a, D6b) | **Implemented**: every new photo moderated (no verified bypass; onboarding and selfie avatars included); the server writes the profile; public avatar folders server-only; fails safely without `OPENAI_API_KEY` | 9 failed → 11/11; Storage exploit fails → passes |
| WS10 Throttling (D8) | **Implemented** for the callables (group create/add, photo moderation). Direct-write throttling comes after old clients are retired | 4 failed → 5/5 |
| WS11 App Check, monitor-only (D8) | **Verified and guarded**: no enforcement by default; no keys or billing created | 5/5 (guards) |

**Full suites after the changes:**
- unit **491/491**;
- rules + Functions **665/666** (the one failure is a known timing flake in unchanged private-media code; the file passes 19/19 when re-run);
- Storage **32/32**;
- web and admin builds pass.


## 8. Batch 2 status (27 November 2026)

| Item | Status |
|---|---|
| Photo moderation (D6a revised by the owner) | **Manual Admin review implemented**; the OpenAI path is removed, so no key is needed |
| XP, badges and counters (WS9b) | **Server-authoritative**, idempotent; counters recomputed from real records; a read-only recount tool (corrections need approval) |
| D3 members-only private content | **Implemented** (rules, feeds, comments, votes, announcements, media, notifications). The legacy-post backfill is dry-run only, pending approval. |
| CSP | **Report-only, tightened to exact origins**. Enforcement waits for a preview soak and the unresolved origins (`PHASE_4A_FINAL_VERIFICATION.md` §4). |
| Final verification | `docs/PHASE_4A_FINAL_VERIFICATION.md`: **PASS WITH CONDITIONS** |
