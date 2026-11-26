# Campinity — Phase 2: security review and account architecture investigation

| | |
|---|---|
| **Date** | 26 November 2026 |
| **Workspace / branch** | `C:\Users\Admin\Campinity\campinity-ui-restore`, `feature/premium-website`, HEAD `7e2d5f8`. Phase 1 changes are present and **uncommitted** (10 modified files, 4 untracked). |
| **Nature** | **Investigation only.** No application code, rules, Functions, data or configuration were changed. Nothing staged, committed, deployed or published. No production access. |
| **What ran** | Code and Git inspection (including read-only `git show`/`git grep` of `main`). Browser reproductions on the **local** e2e emulators with test accounts. The only data created was one temporary probe account (`p2alpha`), plus a few temporary local-storage keys on the test browser; all of it was removed afterwards. No existing emulator data was changed or deleted, and local services were left running. |
| **Evidence labels** | **Reproduced:** observed on the local emulators, in a real browser or with the real rules. **Code-confirmed:** established by reading the code, not reproducible here (e.g. needs an Android device, real FCM or real Google OAuth). **Not reproduced:** tried and not observed. |

---

## 1. Phase 1 implementation review

I reviewed the actual diff (`git diff`: `firestore.rules`, `functions/functions/{index,privateMedia,groupChats}.js`, `src/firebase/{chat,call,groupCall}Service.js`, `src/gamification/{xp,badge}Service.js`, tests), not just the report.

| Question | Finding | Evidence |
|---|---|---|
| Chat and group creation still compatible with app flows? | **Yes.** 1:1 creation (`getOrCreateChat`, accepted and pending, either ID order), group creation and adding members (via callables), removing members, leaving, renaming and messaging all work. | Phase 1 browser checks 18/18; E2E driver 38/38; regression suite 54/54 |
| Do all group member *additions* use the callables? | **Yes.** The only client addition path is `chatService.addGroupMembers` (called from `GroupInfoPage.jsx:82`), now server-side. The rules refuse any client write that grows `participants`. | `firestore.rules` chats update (`hasAll`); `git grep` shows no other writer |
| Block checks both directions? | **Yes** for 1:1 create, messages, calls (`chatIsBlocked` is symmetric) and group invitations (`groupChats.js blockedEitherWay`). | Tests "either direction", "creator's own block" |
| Malformed direct chats still possible? | **No** for new chats: exactly 2 distinct participants under the deterministic ID. Residual (P3): a custom UID containing `_` could produce an ID collision ("a_b"+"c" vs "a"+"b_c"). Firebase-generated UIDs never contain `_`. | Rules review |
| Can incoming-call filtering be bypassed via another path? | **No new path found.** Push ringing checks blocks on the server (`engine.ringCall`); 1:1 and group in-app listeners filter my blocks; call creation between blocked users is refused. The client filter covers only blocks *I* made (I can't read others' lists); the rules cover the other direction. | Code review; Phase 1 browser check |
| Can likes and comment pins still forge notifications? | **No.** Likes may only add or remove the caller's own UID, with the count moving ±1; only the post owner pins; author edits can't touch likes or pins. | Phase 1 live probe after fix |
| Any other client-writable field that names *another* user as actor? | **None found.** Every remaining trigger takes the actor from a field the rules pin to the writer (`senderId`, `uid`, `followerId`, `callerUid`, `hostUid`, `authorUid`, `requestedBy`), or sends a system notification with no actor. See §2 for related low-severity items. | `notifications/triggers.js` reviewed trigger by trigger |
| Do stories, comments, reactions, likes and media validate genuine follow records? | **Yes.** Stories `get`/`list` and `storyVisibleToMe` (used by comments, likes and reactions) call `isRealFollower`; `privateMedia.storyAllows` checks the record's fields. **Exception (P3, pre-existing):** `storyViews` create checks only the owner, not visibility. A non-follower can create a "viewed" record for a followers-only story they can't read, so they can appear in the owner's viewer list. | Rules review |
| Legacy malformed records: unexpected access or failures? | **No access.** But (1) client `checkIsFollowing` (`profileService.js:492`) still reads by **document ID**, so a pre-Phase-1 covert follow record shows "Following" in the UI and makes a new chat start as *accepted* (`chatService.shouldStartAsRequest`). (2) Malformed 3-person "direct" chats become read-only: sending shows an error. No crashes. | Code review |

**Phase 1 behaviour changes to be aware of (not defects):**
- Comment pinning is post-owner-only. Before, *any* user could set `pinned`, so community moderators could pin comments by direct write, though the app UI never offered that.
- A level gained, or a badge earned, through *other people's* actions is applied on the owner's own next action. Others' actions no longer extend a streak.
- **Old client builds after a rules deploy:** the 24 Nov Android bundle and the current production web (`main`) would fail to create groups or add members, and their cross-user XP writes (which include `level`/streak) would be denied silently. **The rules must ship with the new web and app builds.**

---

## 2. Confirmed residual risks

| ID | Residual | Severity | Needs a separate fix? |
|---|---|---|---|
| R-A | **Cross-user XP accumulates.** Other users can add bounded XP per write, so the owner's next action can produce a real "Level up" (no actor named). | P1-4 (Medium) | Yes: server-authoritative gamification (P1-4) |
| R-B | Users can create their own badges and level changes (fake achievements on their own profile; notify only themselves). | P1-4 (Medium) | Yes (P1-4) |
| R-C | Other counters are client-writable: `followersCount`/`followingCount`, post `commentsCount`/`shareCount`/`communityDeleted`, comment `replyCount`, community `membersCount`. No notifications, but numbers can be faked, and `communityDeleted` can hide any post. | P1-4 (Medium); `communityDeleted` hide = P1 | Yes (P1-4). `communityDeleted` should be server-only first. |
| R-D | Existing malformed 3-person "direct" chats (if any in production) become read-only. | P3 | Read-only production data check before deploy |
| R-E | Existing malformed follow records (if any) grant no access, but still affect `checkIsFollowing` (UI state; message-request decision). | P2 | Read-only scan before deploy; optionally make `checkIsFollowing` verify fields |
| R-F | **Deployment checklist doesn't include `createGroupChat` / `addGroupMembers`**, nor the 12 functions from the audit (P0-6). Rules deployed without these functions break group creation. | P0-6 (release blocker) | Documentation update before any deploy |
| R-G | Groups created by a third party may contain two people who blocked each other. | P3 (accepted design) | Product decision only |
| R-H | `createGroupChat` has no rate limit, and invitees don't consent to being added (pre-existing behaviour, now server-side). | P2 | With P1-9 (rate limits) / group-invite consent decision |
| R-I | Blocking doesn't remove existing follows (stale follower lists). Story access is still denied by the block check. | P3 (pre-existing) | Optional cleanup in a later phase |
| R-J | `storyViews` create lacks a visibility check (see §1). | P3 | Small rules fix later |
| R-K | Dead code: `src/firebase/followService.js` writes a client notification (always refused); unused. | P3 | Remove in a cleanup phase |

---

## 3. Campinity Official account — findings and proposed architecture

### 3.1 Findings (how it works today)
- **There is no concept of an official or platform account anywhere in the code.** The only "official" thing is the community type `official_club`, which is unrelated. The Campinity Official profile can only be an **ordinary user document** (`users/{uid}`) whose UID and username I can't see (production is off-limits, and it isn't in the emulator seed).
- **Every account is created as a student:**
  - `src/auth/utils/userProfile.js:29` (`createInitialUserDoc`) and `src/auth/pages/CreateProfilePage.jsx:196` write `role: 'student'`.
  - `role` is **client-writable**: the `users` update rule only protects `verifiedCampus`, `moderationStatus`, `username` and `email`. Nothing trusts `role` any more (`useIsAdmin.js` notes the move away from `role === 'admin'`). **Any official flag must therefore be server-assigned and rules-protected,** like `verifiedCampus`.
- **Where the app assumes "every account is a student"** (non-exhaustive; 80+ files read campus or student fields):

| Area | File / function | Assumption |
|---|---|---|
| Onboarding | `auth/components/ProtectedRoute.jsx` `resolveOnboardingRoute` | Incomplete profile → `/campus-verification` or `/create-profile` |
| Onboarding | `auth/pages/CampusVerificationPage.jsx`, `CreateProfilePage.jsx` | College, course, year, division, roll number; `role:'student'` |
| Edit Profile | `pages/EditProfilePage.jsx:307` | **Saving requires a college** (`'Please select your college from the list'`); `isProfileComplete` (`:185`) requires a college |
| Profile display | `components/ProfileHeader.jsx:96,225`; `StudentCard.jsx`; `FollowUserCard.jsx`; `RadarUserCard.jsx` | Course · year line, college line; `VerifiedBadge` = campus verification |
| Routing | `/student/:username` profile route | "Student" in the URL |
| Permissions | `access/permissions.js` + `useMyVerification`, `VerificationGate` | Posting, messaging, communities, Lost & Found, Marketplace gated on `verifiedCampus` |
| Rules | `firestore.rules` `isVerified()` (8 uses: posts, chats, communities, Lost & Found, sellers, …) and `storage.rules` (12 uses) | Trust = campus verification |
| Marketplace | `sellerProfiles` rules, `marketplaceService`, `SellerOnboardingPage` | Student seller = verified campus + `collegeId` |
| Radar | `radar.js`, `radarService.js` | All users with `radarVisible !== false` are discoverable |
| Gamification | `leaderboardService.js`, `xpService.js`, `badgeService.js` (`campus_verified`) | Every account competes on campus leaderboards |
| Campus features | `HomePage.jsx` (campus boost, `CampusAnnouncementBanner collegeId`), `notices` (audience `college:`), `CollegePage`, search | Belongs to a college |
| Admin | `AdminUsersPage`, `AdminUserVerificationPage`, `adminSetUserVerification` | Accounts are students to be verified |

- **Feeds are global** (campus boost, not campus filter: `HomePage.jsx:162-174`), so official posts already reach everyone without a college.

### 3.2 Proposed architecture (for approval)
**Principle:** one server-assigned **account type** on the existing user document. The existing UID, username, followers, posts, messages and history stay exactly where they are. Nothing is copied, re-created or deleted.

1. **Data model**
   - `users/{uid}.accountType`: `'student'` (default; absent = student, for backward compatibility) or `'official'`.
   - Optional audit fields `accountTypeSetAt`, `accountTypeSetBy`.
   - **Rules:** a client may never set or change `accountType`. Create requires it absent or `'student'`; update requires it unchanged (the same pattern that already protects `verifiedCampus`).
   - **Distinct from brands:** brand sellers stay in `brands/{uid}` (server-created). An official account can't apply as a brand or a student seller.
2. **Assignment:** a one-time **owner script** (`functions/scripts/set-account-type.cjs`, same safety model as the existing scripts: dry run by default, `--execute --confirm=<project>`, explicit `--uid`, prints before and after, audit entry).
   - It sets `accountType:'official'` and `profileCompleted:true` on the existing UID.
   - Optional later: an Admin callable `adminSetAccountType` (device-bound session + audit), only if you want this in the Admin panel. It's an Admin-capability change, so it needs separate approval.
3. **Trust and permissions:** introduce `isTrustedAccount()` = `verifiedCampus == true || accountType == 'official'`, in Firestore and Storage rules and in `permissions.js`/`useMyVerification`. Then decide per feature:

   | Feature | Official account (recommended) |
   |---|---|
   | Posts / stories | Can post |
   | Messaging | Can message; see the policy question in §9 |
   | Communities | Can create and join; see §9 |
   | Lost & Found, Marketplace student selling, brand application | Not applicable |
   | Radar | Excluded (it's not a person on campus) |
   | Campus leaderboards, XP, campus badges | Excluded |
   | Campus notices | Not targeted by `college:` audiences |

4. **Onboarding and routing:** `resolveOnboardingRoute` (and `ProtectedRoute`) treat `accountType:'official'` as fully onboarded. Campus verification and Create Profile are never shown. Verification reminder banners are hidden.
5. **Edit Profile:** a separate field set for official accounts: name, username (reserved), bio, avatar, cover, website/links. No college, course, year, division or roll number, and validation (`isProfileComplete`, the college requirement) is type-aware, **enforced in the rules too** (an official profile can't be "required" to carry campus fields, and campus fields don't grant trust).
6. **Display:** a distinct **Official** badge (e.g. the Campinity mark plus an "Official" label), different from the blue campus-verified `VerifiedBadge` and the brand badge. Use it everywhere identity is shown: profile header, post card, comments, follow cards, search, chat header, story ring. Hide the college / course / year line. The profile route can stay `/student/:username` for link compatibility (optional alias `/u/:username`).
7. **Impersonation protection:** reserve usernames matching `campinity` (and lookalikes) for the official account. Enforced in the `usernames` create rule and `usernameService`. Client- and server-side checks for display names containing "Campinity" on non-official accounts. Review existing accounts with such names.
8. **System notifications** keep the "Campinity" system identity (server engine). Optionally link them to the official profile later.

### 3.3 Migration path and backward compatibility
- **Migration:** a single, reversible field change on one existing document (dry run first, then execute with confirmation). No data copied, deleted or re-keyed, so UID, username, followers, posts, chats and history are preserved.
- **Rollback:** set `accountType` back to `'student'` (or remove it).
- **Existing student fields** (`collegeId`, `course`, `year`, `verifiedCampus`) on the official account: **keep them untouched initially** (rollback safety; old clients keep working). The new UI ignores them for official accounts. Whether to clear `collegeId` (which removes campus scoping, e.g. campus notices and the "from your campus" boost) is a decision (§9).
- **Old clients** (production web on `main`, the 24 Nov Android bundle) don't know `accountType`. Until updated they render the official account as a student, and their Edit Profile still demands a college. The rules change is backward compatible: old clients never write `accountType`.
- **Order:**
  1. rules (protect `accountType`);
  2. new web and app;
  3. owner script on the official UID;
  4. verify.

---

## 4. Same-device multiple-account bug — root cause and reproduction

### 4.1 Reproduction results (this branch, local emulators, real browser)

| Scenario | Result |
|---|---|
| **1. A logs in → logs out (Settings → `logOut()`) → B logs in** | **Not reproduced.** 100 ms timeline: after B signs in, the UI never showed Alice; Bob's greeting at ~2.9 s; `/profile` showed "Bob Dsouza". |
| **3. Direct switch, no sign-out.** A is signed in with a completed profile but **unverified email** (e.g. after an email change). `/login` is still shown, and B logs in. | **Not reproduced**, including with throttled network (900 ms latency, ~400 kbit/s, 42 samples): no sample showed A while authenticated as B. |
| **Account-scoped local data after A → logout → B** | **Reproduced (partly).** This branch clears the post draft, recent searches, mascot and verification flags, but B **inherits** `recentEmojis`, `notificationPromptDismissed`, `profileGridLayout`, `theme` and `deviceId` from A. |
| **2. Multiple remembered accounts** | **Not supported.** There's no account switcher or remembered-accounts list. Switching means sign-out + sign-in. |

So on this branch, with the web build, **the reported symptom couldn't be reproduced**. The investigation instead found **several confirmed causes in the code that users would actually experience**, ordered by likelihood:

### 4.2 Root causes (code-confirmed)

1. **Production runs `main`, which lacks the account-switch fixes.** (Most likely cause of reports from real users.) `git merge-base` shows that `main` does **not** contain:
   - `3181ab3` "Clear account-scoped local data on sign-out and account switch";
   - `a060951` "Retry the profile listener after transient errors";
   - `7a3b4a0` "Fix active accounts shown as 'Student'".

   On `main` (read via `git show`): `logOut()` only removes `campinity:recentSearches`. The **post draft** (`campinity:postDraft`, `utils/postDraft.js`), verification flags and `justOnboarded` survive sign-out, so **Account B opening "Create post" sees Account A's unsent draft**, and onboarding and verification prompts follow A's state. On `main`, a transient profile-listener error right after sign-in leaves `profile = null`, which routes a fully onboarded account into Campus Verification (it looks like a "different / new account").
2. **Push notifications for Account A keep arriving on the phone after Account B signs in** (Android; code-confirmed, can't be reproduced without a device and FCM):
   - Device IDs are per installation (`campinity:deviceId`), so B registers the **same FCM token** under `users/B/devices/{sameId}` (`useDeviceRegistration.js:50-53`).
   - A's device record is disabled **only** by `accountService.logOut()` (`:54-68`), and only if that call succeeds.
   - Three other sign-out paths call `signOut(auth)` directly and leave A's device **enabled**:
     - `SecuritySettingsPage.jsx:27` (Log out);
     - `VerifyEmailPage.jsx:377` ("use a different email", which is the **sign-up-with-another-email** path);
     - `ChangeEmailPage.jsx:86`.
   - The server sends to every enabled device of the recipient (`notifications/engine.js:142-149`) and never removes a token that has been re-registered by another UID.
   - **Result:** B's phone shows A's notifications, message previews included. Tapping them opens A's chats or posts, which looks exactly like "opening the previous account".
3. **Google sign-in doesn't force the account chooser.** `firebase.js:57` creates `GoogleAuthProvider` without `setCustomParameters({ prompt: 'select_account' })`. When the browser is already signed in to a Google account, choosing "Continue with Google" to sign up or log in "with a different email" can silently sign in with the **previous** Google account. (Web only; Google is hidden in the Android app. Not reproducible with the Auth emulator's fake chooser.)
4. **The stale profile on a direct A → B switch is a latent race** (code-confirmed, not reproduced):
   - `useAuthUser.js:67-152` sets `user = B` immediately but **does not clear `profile`**, which keeps A's document until B's first snapshot.
   - On the retry path (`:131-143`, up to ~6 s, the "first attempt can fail transiently" case its own comment describes) A's profile stays in state.
   - Nothing checks `profile.uid === user.uid`.
   - The direct switch is reachable because `PublicRoute` (`ProtectedRoute.jsx:265-275`) shows `/login` and `/signup` to a signed-in A who is unverified or not onboarded, and the login and signup pages sign B in without signing A out.
5. **In-memory private-media URLs are not cleared on sign-out** (`media/privateMedia.jsx:36`; only a test hook clears it). URLs minted for A (valid ~10 minutes) remain usable within the same page session after switching. Low impact: B's UI would have to request A's exact paths.
6. **Remaining account-scoped keys** (§4.1): `recentEmojis` and `notificationPromptDismissed` leak preferences and behaviour from A to B.

**Ruled out:**
- There's no service worker.
- Firestore uses an in-memory cache only (no IndexedDB persistence), so no Firestore data persists on disk between accounts.
- `useIsAdmin` caches per UID.
- The author-profile cache holds only public profile data.

**Classification:** a combination of a **client cache/state bug** (causes 1, 4, 5, 6), a **session-lifecycle bug** (cause 2: sign-out paths that don't release the device) and an **auth UX issue** (cause 3). It isn't a Firebase Auth defect.

### 4.3 Proposed solution (for approval)

**Single active account, with strict isolation**:
1. **One sign-out function everywhere.** `logOut()` becomes the only path: Settings, Security, "use a different email", change-email, account deletion and forced sign-outs. In order, it:
   1. disables this device's push registration for the current UID;
   2. clears all account-scoped storage (an explicit allow-list of device-level keys: theme, appearance, `deviceId`; everything else `campinity:*` is cleared, including `recentEmojis` and `notificationPromptDismissed`);
   3. clears in-memory caches (private-media URLs, admin check, pending requests);
   4. signs out;
   5. **hard-reloads to `/login`** (`window.location.replace`), so no component, listener or async callback from Account A survives in memory. This is the simplest robust isolation, on web and in the Android WebView.
2. **Never switch accounts without signing out.** On `/login` and `/signup`, if someone is already signed in (unverified or not onboarded), show "You're signed in as … — sign out first" or run `logOut()` before signing B in. Transitions are then always A → nothing → B.
3. **Make the profile state UID-bound.** In `useAuthUser`, keep `{ uid, data }`; expose `profile` only when `uid === user.uid`. On any UID change, immediately clear the profile and return `loading` until B's first snapshot; the retry path must never keep A's data. As defence in depth, key the authenticated app tree on the UID (`<AppShell key={uid}>`), so user-scoped listeners remount if anything slips through.
4. **Server-side push ownership.** When a device token is registered for UID B, the server disables the **same token** under any other UID. Do this via a small trigger on `users/{uid}/devices/{id}` (collection-group query on `fcmToken`) or a `registerDevice` callable. B's phone then never receives A's pushes, even if client cleanup failed (offline, crash, old app build).
5. **Google account chooser:** `googleProvider.setCustomParameters({ prompt: 'select_account' })`.
6. **Ship the fixes to production.** Cause 1 exists only because `main` is behind. The branch's fixes (plus items 1–5) need the normal approved deploy.

**Remembered accounts (Scenario 2):** not recommended now. The Firebase web SDK has one `currentUser` per app instance, so true multi-session switching needs separate Firebase app instances with separate persistence, which is high-risk for isolation. If wanted later: a "recent accounts" list that remembers **only** email and avatar (no tokens). Switching = `logOut()` + sign-in (password or Google) + reload.

---

## 5. Remaining P1 security findings and priority

Status column: what was **reproduced** during the audit (26 Nov, local emulators) and whether the code changed since. None of these files or rules were changed by Phase 1, unless noted.

| ID | Issue | Affected files / functions | Root cause | Reproduction | Severity | Recommended fix | Dependencies / regression risk |
|---|---|---|---|---|---|---|---|
| **P1-AC** | **Account-switch isolation** (§4) | `useAuthUser.js`; `accountService.logOut`; `SecuritySettingsPage`, `VerifyEmailPage`, `ChangeEmailPage`; `useDeviceRegistration`; `engine.js`; `firebase.js` (Google) | Incomplete sign-out paths; device token not released; no UID binding; no account chooser | Local-data inheritance **reproduced**; push leak, Google and stale-profile **code-confirmed**; symptom **not reproduced** on this branch | **High** | §4.3 | Android device test of push isolation; touches the auth lifecycle (careful) |
| P1-1 | Message-request / "who can message me" bypass | `chatService.getOrCreateChat`, `shouldStartAsRequest`, `assertMessagingAllowed` (`:197-255`); `firestore.rules` chats create | The pending/accepted decision and the privacy check run in the client; the rules accept `status:'accepted'` | **Reproduced** (`F-REQ`); still true after Phase 1 by design | High | Server decides: `status` must be `'pending'` unless the rules can prove a mutual follow (follow docs now trustworthy after P0-4) **and** the recipient's `messagePrivacy` allows it; or create chats through a callable | Must keep the friends → accepted UX; message-request tests |
| P1-2 | College switch keeps verification | `EditProfilePage.jsx:380`; `users` update rule | `collegeId` freely writable while `verifiedCampus` stays true | **Reproduced** (`F-COLLEGE`) | High | Server stores `verifiedCollegeId` at approval; rules freeze `collegeId` while verified, or changing it resets verification (re-verify flow) | Affects Marketplace identity, notices, campus feeds; migration to backfill `verifiedCollegeId` from current `collegeId` |
| P1-3 | Radar visible by default; any account can query | `RadarPage.jsx:72`; `radar.js makeRadarNearbyHandler` (`:181-200`) | Opt-out default; no verified/suspended check | Code-confirmed | High (privacy) | Explicit opt-in (`radarVisible === true` with consent copy); require verified + not suspended; consider same-campus only; exclude official account | Existing users become invisible until they opt in (product decision); Privacy Policy and Play text update |
| P1-4 | Client-writable XP, badges, progress and counters | `xpService.awardXP`, `badgeService`, `profileService.followUser` counters, `engagementService` counters, `communityService` `membersCount`; rules `userProgress`/`xpLog`/counter carve-outs | Gamification and counters computed by clients for other users | **Reproduced** (`F-XP`, `F-COUNT`, `F-MEMBERS`); partly reduced by Phase 1 (level, streak, badges owner-only) | Medium (`communityDeleted` hide = High) | Server-authoritative: Functions award XP and maintain counters from trusted events (likes, comments, follows), as `onStoryLikeWritten` already does; clients read only. `communityDeleted` server-only first (small, separate). | Larger change; leaderboards; data backfill/recount script |
| P1-5 | Private-community approval only in the client | `communityService.joinCommunity:293`; rules `communityMembers` create | Self-join allowed for any community, any `role` | **Reproduced** (`F-PRIVATE-JOIN`) | High | Rules: self-join only for `privacy=='public'` with `role=='member'`, deterministic ID `{communityId}_{uid}`; approvals by owner/admin only | Join-request flow tests; existing self-joined members need a review query |
| P1-6 | Admin Marketplace lists can act on the wrong target | `AdminMarketplacePage.jsx` loaders (`:98, 234, 356, 414, 500`) | No stale-response guard | **Reproduced** (real browser) | High (Admin correctness) | Request counter/cancel flag per loader; clear rows on filter change | Client-only; Admin browser test |
| P1-7 | `javascript:` URLs in chat attachments | rules messages create (`fileUrl`/`imageUrl` unvalidated); `privateMedia.jsx:100` `usePrivateMediaUrl` passes through non-storage values; `MessageBubble.jsx:466` | No scheme allowlist | **Rendered** (reproduced); not executed in desktop Chrome; **Android WebView untested** | High until WebView verified | Allowlist in rules (storage path or `https://firebasestorage…`/proxy) and at render (only `https:` or a resolved storage path) | Legacy messages with other URL forms (check data); WebView test |
| P1-8 | Profile-photo moderation bypass | `index.js moderateProfilePhoto` (returns `finalUrl`; the client writes `photoURL`); `storage.rules profileImages` | Client writes the result | **Reproduced** (`F-PHOTO`) | Medium–High | The function writes `photoURL` itself; the rules make `photoURL`/`avatar` server-only or pattern-restricted; `profileImages/` writes server-only; decide R14 (provider) | Avatar picker and `campusAvatars` flows; old clients |
| P1-9 | No rate limits / App Check off | All high-volume writes (messages, follows, comments, reports, `collegeRequests`, `verificationRequests`, `createGroupChat`); `src/firebase/appCheck.js`, `APP_CHECK_ENFORCE` | No throttling; App Check prepared but off | Code-confirmed | Medium–High | App Check monitor → enforce (`APP_CHECK_ROLLOUT.md`); per-user counters (`rateLimits/{uid}` via Functions or rule-checked counters); shape-check `collegeRequests`/`verificationRequests` | App Check needs Play Integrity / reCAPTCHA setup (SHA fingerprints, signing key) |
| P1-10 | No web security headers | `vercel.json` | Only a rewrite | Code-confirmed | Medium–High | CSP (self + Firebase hosts), `frame-ancestors 'none'`, `Referrer-Policy`, `Permissions-Policy` | CSP needs testing against Firebase, Google sign-in, media proxy and fonts; report-only first |
| P1-11 | First-run Admin password claim | `index.js setAdminPassword` (`:545-600`) | Any signed-in user can set it when none exists | Code-confirmed | Medium (production likely already has one) | Require a `platformAdmins` grant or owner-script bootstrap | **Admin-auth change: needs your explicit approval** |
| P1-13 | Marketing claim "Verified from your first login" | `MarketingSite.jsx:273` | Copy doesn't match the verification model | Code-confirmed | Medium (consumer/Play) | Correct the copy (or gate more features) | None |
| P1-14 | E2E coverage outdated | `tests/e2e/driver.mjs:136-157`; Marketplace live test not in repo | Product flow targets the removed form | **Reproduced** (7/7 failures) | Medium | Replace with a committed, **non-destructive** Marketplace E2E | None |

(P1-12 "tests don't cover abuse paths" is partly addressed by Phase 1's 54-test suite; each later fix should add the same kind of regression tests.)

**Recommended priority order**
1. **P1-AC** account isolation, plus shipping the existing switch fixes (affects real users now).
2. **P1-6** Admin list race (small, client-only, wrong-target risk).
3. **P1-7** URL allowlist (rules + render).
4. **P1-1** message requests (follow docs are now trustworthy, which makes a rules-based check feasible).
5. **P1-5** private communities.
6. **P1-2** verified college.
7. **P1-3** Radar opt-in (with Privacy Policy and Play text).
8. **P1-8** photo moderation.
9. **P1-10** headers (report-only first).
10. **P1-9** App Check monitor + rate limits.
11. **P1-4** server-authoritative gamification and counters (largest), with `communityDeleted` pulled forward into step 5.
12. **P1-11** only with Admin-auth approval.
13. P1-13 / P1-14 anytime.

---

## 6. Recommended implementation phases

| Phase | Content | Why this order |
|---|---|---|
| **3** | Account isolation (§4.3 items 1–5) + P1-6 + deploy-checklist update (R-F, P0-6) | User-visible correctness and privacy; mostly client-side; unblocks testing on device |
| **4** | Rules hardening batch: P1-7, P1-1, P1-5, P1-2, `communityDeleted` server-only, `storyViews` visibility (R-J) | All rules-level, testable with the Phase 1 harness; one coordinated rules deploy |
| **5** | Campinity Official account type (§3.2) | Needs your product decisions (§9); touches rules, onboarding, profile UI, Admin |
| **6** | Privacy and abuse: P1-3 Radar opt-in, P1-8 photo moderation, P1-9 rate limits + App Check monitor, P1-10 headers (report-only) | Some need external setup (App Check, CSP validation) |
| **7** | P1-4 server-authoritative gamification and counters (+ recount script) | Largest; benefits from the earlier rules work |
| (separate) | P1-11 Admin bootstrap | Only with Admin-auth approval |

Each phase: reproduce → fix → regression tests (emulator, real rules + Functions) → browser checks → full suites → report. No deploy without separate approval.

## 7. Tests needed before and after each fix

| Fix | Before (must reproduce) | After (must pass) |
|---|---|---|
| Account isolation | Browser: A draft / emojis / prompt keys inherited by B; A device doc stays `enabled` after Security-page logout (emulator Firestore check); direct-switch harness (`scratchpad/phase2/account-switch.mjs`) | All sign-out paths call `logOut`; B inherits no account-scoped key; A's device disabled; server disables a duplicate token on B's registration (emulator trigger test); profile hidden when `profile.uid ≠ user.uid` (unit test with a simulated listener error); reload after sign-out; Google `prompt` parameter (unit). **Android device test:** A signs out (each path), B signs in, a notification sent to A must not arrive. |
| P1-6 | Rapid tab switch shows the brand in Student sellers | Same switch shows the correct list; Suspend acts on the displayed type |
| P1-7 | Rules accept a `javascript:` `fileUrl`; link rendered | Rules refuse non-allowlisted URLs; renderer drops them; legacy https storage URLs still render; **WebView check** |
| P1-1 | Accepted chat created by a non-mutual follower | Pending enforced; mutual followers → accepted; "following only" privacy enforced on the server; request accept/decline flows |
| P1-5 | Self-join private with `role:'admin'` | Refused; public self-join as member OK; approvals by owner/admin OK |
| P1-2 | Verified user changes college | Refused (or verification reset); `verifiedCollegeId` backfill dry run |
| P1-3 | Radar returns users who never opted in | Only opted-in, verified, non-suspended users; UI consent |
| P1-8 | Client sets an arbitrary `photoURL` | Refused; moderation-approved photo applied by the server |
| P1-10 | No headers (curl) | Headers present; app, Google sign-in, media and Admin work under CSP report-only |
| Official account | Official profile can't save without a college (Edit Profile) | Client can't set `accountType`; official skips onboarding; Edit Profile without campus fields; official badge distinct; excluded from Radar and leaderboards; username reservation |

## 8. Data migration and backward-compatibility risks

| Change | Data / migration | Compatibility risk |
|---|---|---|
| Phase 1 rules (already written) | Read-only scans recommended for malformed `follows` and 3-person direct chats | **Old clients** (production `main`, 24 Nov APK) lose group creation and adding members, and their cross-user XP writes are denied. Deploy rules + functions + web + app together. |
| Account isolation | None (client + one trigger) | A forced reload after sign-out changes UX slightly; the server token dedupe changes push routing (intended) |
| P1-2 verified college | Backfill `verifiedCollegeId = collegeId` for currently verified users (script, dry run) | Users who changed college after verification may be legitimately or illegitimately mismatched; needs review |
| P1-5 private communities | Query existing self-joined members of private communities (read-only report) | Join flows in old clients that self-join private communities fail (intended) |
| P1-1 message requests | None | Old clients creating accepted chats with non-mutuals fail → must fall back to pending (client update) |
| P1-4 server gamification | Recount script for counters / XP (dry run) | Leaderboard numbers may change after the recount |
| Official account | One reversible field on one existing document; rollback = remove it | Old clients render it as a student until updated |
| Radar opt-in | Decide whether existing `radarVisible` users stay visible | Users silently disappearing from Radar vs consent |

## 9. Questions and decisions needing your approval

**Campinity Official**
1. Please confirm the official account's **UID and username** (I can't read production). The migration targets exactly that UID.
2. **Messaging policy:** may the official account start DMs, and may users message it (normal / requests only / closed with a support link)?
3. Can the official account **create communities or clubs**, and should it be able to **comment**? (Posting assumed yes.)
4. Exclude it from **Radar, leaderboards, XP and campus badges**? (Recommended: yes.)
5. Keep or clear its existing **college / verification fields**? (Recommended: keep initially; the UI ignores them.)
6. **Reserve "campinity" usernames and display names** for the official account, and review existing lookalikes?
7. **Who assigns account types:** owner script only (recommended), or also an Admin panel action (Admin-capability change)?
8. **Badge design:** an "Official" label with the Campinity mark, visually distinct from campus-verified and brand badges. OK?

**Multiple accounts**
9. Approve the **single-active-account model** with a forced reload after sign-out, and signing out before any switch?
10. Do you want a **"recent accounts" list** (email and avatar only, re-authentication required) later, or no account switcher?
11. Approve the **server-side push-token ownership** trigger (disables a token under other UIDs when a new UID registers it)?
12. Approve adding **`prompt: 'select_account'`** to Google sign-in?
13. **Production:** the existing account-switch fixes are only on this branch. Do you want them prioritised for the next approved release?

**P1 remediation**
14. Approve the **phase order** in §6?
15. **Radar:** make existing users invisible until they opt in (privacy-first), or keep current visibility with a one-time notice?
16. **P1-11** (Admin password bootstrap) changes Admin authentication. Approve, or defer?

---

### Appendix — evidence from this phase (all local)

| Item | Result |
|---|---|
| Phase 1 diff review | 10 modified + 4 new files reviewed; findings in §1 and §2 |
| `scratchpad/phase2/account-switch.mjs 1` (logout → login) | Not reproduced: 19 samples, 0 stale; Bob shown at ~2.9 s |
| `account-switch.mjs 3` (direct switch) | Not reproduced: 21 samples, 0 stale |
| `account-switch.mjs 3 throttle` (900 ms latency) | Not reproduced: 42 samples, 0 stale |
| `scratchpad/phase2/local-data.mjs` | Reproduced: B inherits `recentEmojis`, `notificationPromptDismissed`, `profileGridLayout`, `theme`, `deviceId` (draft, searches and flags cleared) |
| `git merge-base --is-ancestor` | `3181ab3`, `a060951`, `7a3b4a0` **not in `main`**; `a77243b` in `main` |
| Android bundle (24 Nov) | Contains the 18 Nov switch fixes (`campinity:lastAccountUid`, listener retry); predates Phase 1 |
| Probe data | `p2alpha` auth account + user document created and removed; temporary local-storage keys removed; no existing emulator data changed |
