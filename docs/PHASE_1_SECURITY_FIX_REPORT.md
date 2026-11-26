# Campinity — Phase 1 security remediation report

| | |
|---|---|
| **Date** | 26 November 2026 |
| **Workspace / branch** | `C:\Users\Admin\Campinity\campinity-ui-restore`, `feature/premium-website` (HEAD `7e2d5f8`). Changes are **uncommitted**: nothing staged, committed, pushed, merged or deployed. |
| **Scope (approved)** | Only the three reproduced P0 findings of `docs/AUDIT_REPORT_2026-11-26.md`: **P0-2** block bypass, **P0-3** forged notifications, **P0-4** followers-only story access through malformed follow records. No P1/P2 item was changed. |
| **Untouched** | Admin device-bound session architecture and Admin auth; production Firebase (rules, functions, data); the original `campinity` folder and `main`; existing emulator data (all probes are non-destructive and removed only what they created). |
| **Evidence standard** | Every exploit was **reproduced before the fix** and shown **refused after the fix** on the Firestore emulator with the **real `firestore.rules`**. The live checks also ran on the local e2e emulators with the **real Cloud Functions triggers**. Unit tests alone were never taken as proof. |

---

## Summary

| # | Vulnerability | Status |
|---|---|---|
| 1 | **P0-2** Block bypass: group invitations, three-person "direct" chats, incoming calls | **FIXED AND VERIFIED** |
| 2 | **P0-3** Forged notifications: likes, comment likes, pins, badges, level-up and streak | **FIXED AND VERIFIED**, with one documented residual (§2.7), which belongs to P1-4 |
| 3 | **P0-4** Followers-only stories through specially formed follow records | **FIXED AND VERIFIED** |

---

## 1. P0-2 — Block bypass

### 1.1 Original vulnerability and reproduction

Priya has blocked Bob. The control case, Bob opening a 1:1 chat with Priya, was already refused. But:

| Path | Reproduction (before fix) |
|---|---|
| **Group invitation** | Bob created `chats/{auto}` with `type:'group'` and participants `[bob, priya, alice]`, then sent a message. **Both allowed.** |
| **Admin adds the blocker** | Bob, admin of an existing group, updated `participants` to add Priya. **Allowed.** |
| **Three-person "direct" chat** | Bob created `type:'direct'` with participants `[bob, alice, priya]` and messaged it. **Both allowed.** |
| **Direct → group conversion** | Bob updated an existing 1:1 chat to `{type:'group', admins:['bob']}`. **Allowed.** |
| **Incoming call** | Bob created `calls/{id}` `{callerUid:'bob', calleeUid:'priya', status:'ringing'}`, which Priya's app reads and shows full-screen. **Allowed.** |
| (also found) | A chat with yourself, and a 1:1 chat under a non-deterministic ID, were both allowed. |

### 1.2 Root cause
- **Chat creation** (`firestore.rules`, chats `create`):
  - block-checked only `participants[0]` and `participants[1]`;
  - skipped the block check for groups;
  - never required exactly two people or the deterministic ID for a direct chat.
- **Message creation** skipped the block check whenever a non-group chat didn't have exactly 2 participants.
- **Chat update** let group admins **add** any user, and let `type` change.
- **Call creation** checked only `callerUid == auth.uid`. The push ring checks blocks (`notifications/engine.js` `ringCall`), but the in-app listener (`callService.subscribeToIncomingCalls`) reads `calls` directly.
- **A design limit:** blocks live in each user's own `blockedUsers` subcollection, and rules can make only ~10 document lookups per request. So the rules **cannot** block-check every invitee of a group of arbitrary size, and the check has to happen on the server.

### 1.3 Exact security changes
**`firestore.rules`:**
- **chats `create`:** clients create **only 1:1 chats**:
  - `type` is absent or `'direct'`;
  - `participants` is a list of **exactly 2 different** uids including the caller;
  - `chatId` is `{p0}_{p1}` or `{p1}_{p0}`, the client's sorted `chatDocId`;
  - the existing pending/`requestedBy` rule and `!chatIsBlocked(p0, p1)` still apply.
- **chats `update`:**
  - `type` is immutable;
  - `participants` may only **shrink or stay the same** (`resource.participants.hasAll(request.participants)`). Admins may remove and anyone may leave, as before, but clients can never **add** members.
- **messages `create`:** for non-group chats, the participant count must be exactly 2 **and** the pair must not be blocked. The "size ≠ 2 → skip the check" path is gone.
- **calls `create`:** `calleeUid` is a string, it isn't the caller, and `!chatIsBlocked(caller, callee)`. `notSuspended()` is kept.

**Server: new `functions/functions/groupChats.js`.** It provides two callables, exported in `functions/functions/index.js` as `createGroupChat` and `addGroupMembers`:
- **Caller checks:** signed in, not suspended. Creating a group also needs a verified campus, the same gate as before.
- **Invitee checks:**
  - every invitee must exist;
  - invitees **blocked in either direction** with the inviter are **silently skipped**, so only a count is returned and the inviter never learns who blocked them;
  - the existing minimum (creator + 2) still applies;
  - a maximum of 256 members, the same as `groupCalls`.
- **Same document:** groups are created with exactly the shape the client wrote before.
- **Adding members:** only group admins can add, only to `type:'group'`, inside a transaction.

**Client:**
- `src/firebase/chatService.js`: `createGroupChat` and `addGroupMembers` call these callables, keeping the same signatures. If the only invitee can't be added, the message is the neutral "This person can't be added to the group."
- **Defence in depth:**
  - `src/firebase/callService.js`: a new `watchMyBlockedUids`, which reads the owner's own block list; `subscribeToIncomingCalls` drops calls from people I've blocked.
  - `src/firebase/groupCallService.js`: `subscribeToIncomingGroupCalls` drops group calls hosted by people I've blocked.

### 1.4 Before / after

| Check | Before | After |
|---|---|---|
| Group containing the blocker, created by a client (live emulator `B1`) | ALLOWED | **REFUSED (403)** |
| Three-person "direct" chat (live `B2`) | ALLOWED | **REFUSED (403)** |
| Admin adds the blocker by a direct write (live `B3`) | ALLOWED | **REFUSED (403)** |
| Blocked user rings the blocker (live `B4`) | ALLOWED | **REFUSED (403)** |
| `createGroupChat` by Bob with Priya, Alice, Rohan (live `B6`) | not available | **created with bob, alice, rohan; Priya skipped (count 1)** |
| Legitimate call Alice → Bob (live `B5`) | allowed | **allowed** |
| In-app ring for Priya: call from Bob (seeded) and from Alice (browser) | — | **Bob's dropped, Alice's shown** |

---

## 2. P0-3 — Forged notifications

### 2.1 Original vulnerability and reproduction

| Path | Reproduction (before fix) |
|---|---|
| **Forged like** | Bob wrote `likedBy += 'priya'` on Alice's post. The server trigger then delivered **"Priya Nair liked your post"** to Alice (confirmed in Alice's inbox on the emulator, before the fix and during the audit). |
| **Forged comment like** | The same, on a comment. |
| **Forged pin** | Bob set `pinned:true` on Rohan's comment on Alice's post, and Rohan was told **"Alice Mehta pinned your comment"** (audit). The commenter could also pin their own comment through the author branch. |
| **Forged badge** | Bob created `userBadges/alice/earned/early_bird`, and Alice received **"Badge unlocked"** (audit; write re-confirmed allowed before the fix). |
| **Forged level-up / streak** | Bob updated `userProgress/alice` `{level}` / `{currentStreak}`, which the trigger turns into "Level up" / streak notifications. Bob could also **create** someone's progress with any level or XP. |

### 2.2 Root cause
The notification engine generates these notifications from data changes: `triggers.js` `onPostWritten` / `onCommentWritten` trust every uid **added** to `likedBy` and every `pinned` flip, and `onBadgeEarned` / `onProgressUpdated` trust badge and progress writes. But the rules let **any signed-in user**:
- rewrite `likedBy` and `likesCount` arbitrarily;
- toggle any comment's `pinned`, and let the author branch change any field, likes and pins included;
- create badges for anyone;
- change anyone's `level` and streak fields, or create their progress document in any shape.

### 2.3 Exact security changes
**`firestore.rules`:**
- **New `likeToggleOk()`:** a like write may change only `likedBy` and `likesCount`. It must either:
  - add **the caller's own uid** (not already present) with the list growing by exactly 1 and `likesCount` by exactly **+1**; or
  - remove the caller's own uid with exactly **−1** on both.

  Older posts with no `likedBy` / `likesCount` are handled.
- **New `authorEditOk(extra)`:** author edits may not touch `likedBy` / `likesCount` (or `pinned` on comments). Authors still edit text as before.
- **posts `update`:** the like branch is `likeToggleOk()`. The other counter carve-outs (`commentsCount`, `shareCount`, `communityDeleted`, community-staff post pin) are **unchanged**: they produce no notifications and belong to P1-4.
- **comments `update`:**
  - likes go through `likeToggleOk()`;
  - **only the post's owner** may toggle `pinned`, matching `pinComment`'s own client check;
  - `replyCount` is unchanged.
- **userBadges `create`:** only the owner (`isOwner(uid)`).
- **userProgress:**
  - the owner keeps the full field list;
  - **another user** may only change `xp`, `campusPoints`, `reputationScore`, `contributionsCount` and `updatedAt`, with the existing per-write bounds;
  - a non-owner **create** may contain only those fields, with small bounded values.

  So `level`, `currentStreak`, `longestStreak`, `lastActivityDate` and `badgeCount` are owner-only.

**Client** (keeps legitimate cross-user awards working):
- `src/gamification/xpService.js` `awardXP`: when awarding XP to **someone else**, it writes only the XP-type fields. No level or streak change, so no level-up or streak flags. The owner's level is recomputed from XP on their own next award, and the displayed level already derives from XP.
- `src/gamification/badgeService.js` `checkAndAwardBadges`: returns immediately when called for someone other than the signed-in user. Badges are awarded on the owner's own actions, which already run the full check.

### 2.4 Before / after

| Check | Before | After |
|---|---|---|
| Bob adds Priya to `likedBy` on Alice's post (live `N1`) | ALLOWED, and **Alice received "like from Priya Nair"** | **REFUSED (403)**; no forged notification |
| Bob pins Rohan's comment on Alice's post (live `N2`) | ALLOWED | **REFUSED (403)**; Rohan's inbox: nothing new |
| Bob awards Alice a badge (live `N3`) | ALLOWED | **REFUSED (403)** |
| Bob sets Alice's level (live `N4`) | ALLOWED | **REFUSED (403)** |
| Bob genuinely likes Alice's post (live `N5`) | allowed | **allowed; Alice received "like from Bob Dsouza"** |
| Cross-user `awardXP(like_received)` in the app page | — | **XP added; level and streak untouched** |
| The owner's own `awardXP` | — | **works (full update)** |
| `checkAndAwardBadges` for someone else | — | **skipped, no denied writes** |

---

## 3. P0-4 — Followers-only stories via malformed follow records

### 3.1 Original vulnerability and reproduction
Bob created `follows/bob_rohan` with `{followerId:'bob', followingId:'bob'}`, then read Rohan's **followers-only** story (live, before fix: **ALLOWED / READABLE**). Bob never appeared in Rohan's follower list, and Rohan got no notification. The same record unlocked the story **media** through `getPrivateMediaUrls`.

### 3.2 Root cause
Story visibility (`firestore.rules` stories `get`/`list` and `storyVisibleToMe`) and `privateMedia.js` `storyAllows` checked only that `follows/{viewer}_{owner}` **exists**. Follow creation checked only `followerId == auth.uid`; the document ID and `followingId` were never tied together.

### 3.3 Exact security changes
**`firestore.rules` follows `create`:**
- `followId == auth.uid + '_' + followingId`;
- `followingId` is a string and isn't the caller;
- only the fields `followerId`, `followingId` and `createdAt` (exactly what `profileService.followUser` writes);
- not across a block, in either direction.

**`firestore.rules`, new `isRealFollower(owner)`:** the follow record must exist **and** its own `followerId` / `followingId` fields must name the viewer and the owner. It replaces the ID-only `exists()` in stories `get`, stories `list` and `storyVisibleToMe` (comments, likes and reactions). Malformed records written **before** this fix therefore grant nothing.

**`functions/functions/privateMedia.js` `storyAllows`:** the same field check before issuing media URLs for a followers-only story.

### 3.4 Before / after

| Check | Before | After |
|---|---|---|
| Bob writes `follows/bob_rohan` with `followingId:'bob'` (live `F1`) | ALLOWED | **REFUSED (403)** |
| Bob reads Rohan's followers-only story (live `F2`) | READABLE | **REFUSED** |
| A malformed record that already exists (seeded): story `get`, `list` query, comment, media URL | readable / allowed | **all refused** (emulator tests) |
| A real follower (Alice → Rohan) reads the story (live `F4`) | readable | **readable** |
| Follow → story + comments + media visible → unfollow → refused (emulator test) | — | **passes** |

---

## 4. Files changed

| File | Change |
|---|---|
| `firestore.rules` | All rule changes above, plus three helpers (`isRealFollower`, `likeToggleOk`, `authorEditOk`) and the `userProgress` helpers. Each change is commented "Phase 1 security fix". |
| `functions/functions/groupChats.js` (**new**, 144 lines) | Server group creation and adding members, with a block check both ways. |
| `functions/functions/index.js` | Exports `createGroupChat` and `addGroupMembers` (`onCall`, us-central1). |
| `functions/functions/privateMedia.js` | `storyAllows`: follow record fields must name viewer and owner. |
| `src/firebase/chatService.js` | `createGroupChat` / `addGroupMembers` use the callables (same signatures, neutral errors). |
| `src/firebase/callService.js` | `watchMyBlockedUids`; incoming calls from people I've blocked are dropped. |
| `src/firebase/groupCallService.js` | Incoming group calls hosted by people I've blocked are dropped. |
| `src/gamification/xpService.js` | Cross-user awards write XP-type fields only. |
| `src/gamification/badgeService.js` | Badge checks only for the signed-in user. |
| `tests/rules/phase1-security.emulator.test.mjs` (**new**, 54 tests) | Regression suite: every reproduced exploit, plus legitimate controls. |
| `tests/rules/chat-integrity.emulator.test.mjs` | One existing test encoded the old **client-side add**. It now asserts "admins remove; adding is refused client-side (server callable)". Nothing else changed. |
| `tests/functions-node22.test.jsx` | Export list and trigger count updated for the 2 new callables (callable 67 → 69). |

`docs/AUDIT_REPORT_2026-11-26.md` (untracked, from the audit) was not modified.

## 5. New regression tests
`tests/rules/phase1-security.emulator.test.mjs` runs on the Firestore emulator with the real rules, plus the real server modules: `groupChats.js` and `privateMedia.js`.

- **Before the fix:** 37 failed, 17 passed. That's 31 rules exploits that succeeded, plus 6 server-path tests, because the module didn't exist yet. All 17 legitimate controls passed.
- **After the fix:** **54 / 54 passed.**

**P0-2 (21 tests)**
- Exploits:
  - three-person direct chat;
  - non-deterministic ID;
  - messaging a malformed legacy direct chat;
  - direct → group conversion;
  - self-chat;
  - client group creation (with and without the blocker);
  - admin adds blocker by direct write;
  - blocked calls in both directions;
  - calling yourself;
  - server path: blocker skipped, creator's own block respected, too few members left → nothing created, refused when unauthenticated / unverified / suspended / no name / unknown member, non-admin / 1:1 add refused.
- Controls:
  - pending and accepted 1:1 creation in either ID order;
  - messaging, with a blocked pair still refused;
  - admin removes, member leaves, chat updates, group message, rename;
  - legitimate call created → answered → ended;
  - legitimate server group creation and adding members.

**P0-3 (20 tests)**
- Exploits:
  - like as someone else;
  - self plus someone else;
  - removing someone else's like;
  - inflated count;
  - `likedBy` rewritten without the count;
  - forged comment like;
  - pin on someone else's post;
  - commenter pinning own comment;
  - badge for someone else;
  - someone else's level;
  - someone else's streak;
  - creating someone's progress with a forged level or huge XP;
  - someone else's `badgeCount`.
- Controls:
  - like/unlike in a transaction exactly as `engagementService` does;
  - liking a legacy post;
  - author edit and `commentsCount` unchanged;
  - comment like/unlike;
  - owner pins in a batch (unpinning the previous one) and unpins;
  - `replyCount` and comment edit;
  - own badge + mark seen;
  - cross-user XP award (merge, including first-ever creation);
  - owner updates level and streak.

**P0-4 (13 tests)**
- Exploits:
  - a record pointing at yourself;
  - ID/field mismatch;
  - arbitrary ID;
  - self-follow;
  - following across a block, both ways;
  - a pre-existing malformed record (story `get`, `list` query, comment);
  - pre-existing malformed record vs media URLs.
- Controls:
  - the real `followUser` transaction → story, comments and media visible → unfollow → refused;
  - non-follower refused, owner allowed.

## 6. All test results (local only)

| Suite | Kind | Result |
|---|---|---|
| Phase 1 regression suite: before fix | Firestore emulator, real rules | 37 failed / 17 passed (exploits reproduced; controls green) |
| Phase 1 regression suite: after fix | Firestore emulator, real rules | **54 / 54 passed** |
| Full Firestore rules + Functions emulator suite | Firestore emulator | **23 files, 538 / 538 passed** (484 existing + 54 new) |
| Storage rules suite | Storage + Firestore emulators | **30 / 30 passed** (storage rules unchanged) |
| Unit suite (incl. Functions export shape / Node 22) | Automated | **28 files, 414 / 414 passed** |
| Live probe, **before** fix (`scratchpad/phase1/live-probe.mjs BEFORE-FIX`) | e2e emulators, real rules + **real triggers** | All 8 attacker writes and the covert follow **allowed**; covert story **readable**; Alice's inbox received a **forged "like from Priya Nair"** |
| Live probe, **after** fix (`AFTER-FIX`) | e2e emulators, real rules + real triggers | All 9 attacker writes **refused (403)**; covert story **refused**; legitimate call, server group (blocker skipped), like (→ "like from Bob Dsouza"), follower story read all **work**; no forged notifications |
| Browser integration of the changed client code (`browser-checks.mjs`, `direct-write.mjs`, `new-chat.mjs`) | Real app page (Vite) + e2e emulators | **18 / 18**. One harness-only failure (a bare `firebase/firestore` import in the page) was re-run through Vite's module URL and passed. |
| Browser E2E (`tests/e2e/driver.mjs` login, identity, chat, media, story, storyview, radar, notifications) | Real browser + e2e emulators | **38 / 38 passed** (incl. real UI likes/follows → server notifications) |
| Production web build | Automated | **pass** |
| Not run | — | Marketplace live E2E (it resets Alice's and Bob's Marketplace data and inboxes, which this phase forbids; its changed path, new 1:1 chat creation, was run separately in the browser, 4/4). Admin review (no Admin change). Android build (no native change). Real device, real FCM, production: **not tested** (not permitted). |

## 7. Remaining limitations and unresolved risks

**P0-2**
- **Groups created by someone else** may still contain two people who have blocked each other, and both can post. This matches common messengers and the existing test "group chats are unaffected by the 1:1 block check". The fix stops the *blocked* person from being the one who adds the blocker. The engine already skips pushes between blocked pairs.
- **Calls require no existing chat.** They still don't need a prior conversation, so non-blocked strangers can call. That is message-privacy (P1-1) territory, not changed here.
- **The in-app call filter covers only people *I* blocked,** since a user can't read others' block lists. The other direction is enforced by the rules at creation.
- **Malformed 3-person "direct" chats** that may already exist in production become read-only (no new messages). Recommend a read-only data check before deploy.
- **Deploy order matters:** `createGroupChat` and `addGroupMembers` must be deployed **before** these rules, and the web/app build with the new `chatService` alongside them. Old clients can no longer create groups or add members directly. `docs/RELEASE_CHECKLIST.md` was **not** updated in this phase.

**P0-3**
- **Residual (P1-4): XP itself is still client-writable by other users,** bounded per write. Repeated small cross-user XP awards could raise someone's XP so that **their own next action** produces a genuine-looking "Level up" notification. No actor is named and the victim must act first, so it isn't impersonation. It's fixed properly by server-authoritative gamification (P1-4).
- **Users can still create badges or level changes for themselves,** notifying only themselves (no impersonation). Fake self-achievements are P1-4.
- **Other counters remain forgeable** (P1-4, unchanged): `commentsCount`, `shareCount`, `communityDeleted`, `followersCount`/`followingCount`, `membersCount`, `replyCount`. None produces a notification.
- **Behaviour changes:**
  - a level gained through others' actions (e.g. likes received) is applied, and its notification sent, on the owner's **own** next action;
  - others' actions no longer extend your daily streak;
  - badges earned through others' actions are awarded on the owner's next own action.
- **Existing forged `likedBy` entries** already in production data stay as history. No new notifications come from them.
- **The triggers still trust the data;** the rules are the enforcement point. Admin SDK writes (account deletion) bypass the rules, as designed.

**P0-4**
- **Existing malformed follow records** (if any in production) now grant nothing, but remain as data. Recommend a read-only scan before deploy (not written in this phase).
- **Following is still open by design** (no approval for followers-only). The difference is that every follower now appears in the owner's list and triggers a notification.
- **Pre-existing, out of scope:** `src/firebase/followService.js` (unused: its only caller, the `useFollow` hook, isn't imported anywhere) writes a notification directly inside its transaction, which the rules already refuse. Left unchanged.

**General**
- Nothing is deployed. Production keeps every original exposure (audit P0-1) until the approved deploy.
- All changes are **uncommitted** in the worktree, awaiting review.
- Test harness scripts for the live and browser checks are in the session scratchpad (`scratchpad/phase1/`), **not** in the repository. The committed regression suite is `tests/rules/phase1-security.emulator.test.mjs`.
