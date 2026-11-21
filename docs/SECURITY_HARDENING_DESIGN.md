# Final security hardening: design proposal

**Status:** design only. Nothing in this document is implemented, deployed or run against production. Every change below waits for the owner's approval.
**Branch:** `release/approved-ui` (local), 2026-11-21.

## 0. Facts this design rests on (verified in code or docs)

| # | Fact | Source |
|---|---|---|
| F1 | Private media is shown by putting the stored **download URL** straight into `<img>`, `<video>`, `<audio>` or `<a href>`. These URLs carry a permanent token and work for anyone who has them, even signed out. | `MessageBubble.jsx` (lines 459/491/572), `ChatMediaModal.jsx` (77/90), `StoryViewer.jsx` (404/417); emulator test in `tests/storage` |
| F2 | Token URLs are written into Firestore when sent: chat `messages.imageUrl` / `fileUrl`, `stories.mediaUrl`, and story-reply previews (`sharedContent.preview.image`). | `chatService.js`, `storyService.js`, `StoryViewer.jsx:349` |
| F3 | **Production Cloud Functions cannot sign URLs today.** The default compute service account lacks `iam.serviceAccounts.signBlob` (role "Service Account Token Creator"). `adminGetVerificationDocumentUrl` was rewritten to return image bytes instead. `moderateProfilePhoto` still calls `getSignedUrl()`, so it very likely fails in production. | `functions/functions/index.js` lines 109, 173, 990–1015 |
| F4 | Storage rules may read **at most 2** Firestore documents per check. Each read is billed. Cross-service reads need the "Firebase Rules Firestore Service Agent" role. | Firebase docs (rules-conditions; Sept 2022 cross-service announcement) |
| F5 | Admin "content removed" **hard-deletes** posts, comments and stories. Listings are only flagged `hidden`, and Lost & Found items `status: 'removed'`. The `products` and `lostFound` rules still let any signed-in user read hidden or removed items, and their photos stay reachable through their links. | `index.js` `adminModerateContent` / `adminModerateProduct` / `adminModerateLostFoundItem`; `firestore.rules` |
| F6 | A story deleted by an admin leaves its media file behind (there is no story-delete trigger). When the owner deletes their own story, the app deletes the file. | `index.js`, `storyService.js:285` |
| F7 | Stories are visible for 24 h; the scheduled cleanup deletes them (with likes and views) 7 days after expiry. | `storyCleanup.js` |

## 1. Revocable access to private media (chat photos/files/voice notes, story media)

### Options

| | A. Short-lived signed URLs from a server function **(recommended)** | B. Signed-in SDK downloads checked by Storage rules | C. Server streams the bytes |
|---|---|---|---|
| How | A callable `getPrivateMediaUrls({ paths[] })` checks permission on the server, then returns V4 signed URLs valid for 10 minutes | Client calls `getBlob(ref(path))`; Storage rules decide; shown via `blob:` object URL | Callable returns base64 (as admin verification documents do today) |
| Revocation | Server re-checks on every request; a leaked URL dies within ≤ 10 min | Immediate (rules run on every download) | Immediate |
| Blocks (item 2) | **Full check**, no document limit | Rules can't also check blocks within 2 documents, unless the block list is copied onto each story (see 2.B) | Full check |
| Video/audio streaming | Yes (normal HTTPS, byte ranges work) | Whole file downloaded first; poor for video | No (10 MB response cap, not streamable) |
| Browser caching | Per URL lifetime; app keeps a cache by path | None (memory only) | None |
| Infrastructure | **IAM: "Service Account Token Creator" on the Functions service account**, plus the IAM Service Account Credentials API enabled. This also fixes `moderateProfilePhoto` (F3). | Bucket **CORS** settings for the web origins and the Capacitor WebView origin (`gsutil cors set`), plus the cross-service role from F4 | None |
| Cost | One function call per screen batch (up to 50 paths); signing is free. Well inside the free tier at current scale. | One or two billed Firestore reads per download | Function compute and egress per view; expensive for video |
| Old builds | Break only once tokens are removed (see phasing) | Same | Same |

**Recommendation: Option A.** Storage rules for private media become **owner-only by path**: nobody else can download by path, and all other access goes through the server's checks. This **replaces** the Priority 1 rules that read Firestore (chat-participant and story-audience checks), so the "Firebase Rules Firestore Service Agent" role and its per-download billed reads are **no longer needed**. Option A's only IAM need is Token Creator.

### Proposed changes (Option A)

1. **New** `functions/functions/privateMedia.js` and the callable `getPrivateMediaUrls`.
   - **Input:** up to 50 storage paths.
   - **Recognised paths:** `chatMedia/{chatId}/{uid}/…` and `stories/{owner}/{storyId}/…`. Older story files at `stories/{owner}/{file}` are found through the story document whose `storagePath` matches.
   - **Checks for each path:**
     - caller is signed in and not suspended;
     - **chat:** caller is a current participant;
     - **story:** caller is the owner, or the story exists, isn't expired past its grace period, the caller is in its audience, and **neither side has blocked the other** (see item 2).
   - **Output:** `{ [path]: { url, expiresAtMs } }` from `getSignedUrl({ version: 'v4', action: 'read', expires: now + 10 min })`. Paths that fail are left out; the response never says why.
   - **Rate limit:** per user, e.g. 120 paths per minute, using the radar-style counter.
2. **Clients store paths, not URLs.**
   - New messages store `imagePath` / `filePath` next to (later instead of) `imageUrl` / `fileUrl`.
   - New stories already store `storagePath`.
   - Story-reply previews store the story path.
   - For old records, the client derives the path from the stored URL; same parser as `mediaCleanup.js`.
3. **Client:** a new hook `usePrivateMediaUrl(pathOrLegacyUrl)` backed by `privateMediaService.js`.
   - Collects the paths a screen needs into one batched call per screen.
   - Caches each URL in memory until 1 minute before expiry, then fetches a fresh one when the media is shown again.
   - Used by `MessageBubble`, `ChatMediaModal`, `StoryViewer`, `GroupInfoPage` (group photo), and the story-reply preview.
   - Opening or downloading a file always asks for a fresh URL first.
4. **Removing download tokens** (this revokes every existing bearer link):
   - **New Storage trigger** `onPrivateMediaFinalized` (`onObjectFinalized`): for new objects under `chatMedia/` and `stories/`, removes the `firebaseStorageDownloadTokens` metadata.
   - **One-off script** `functions/scripts/revoke-media-tokens.cjs` for existing objects. Dry run by default; `--execute --confirm=<project>`; counts only. **Phase 3, not run** (see phasing).
   - The uploader's own `getDownloadURL()` call after upload is replaced by asking for a signed URL. Owner-only path rules still allow the uploader to read their own files directly.
5. **storage.rules:**
   - `chatMedia/{chatId}/{uid}/…`: get/list by the owner only; upload by the owner and only while a chat participant. Keeping the upload participant check means keeping one Firestore read **on upload only**; alternatively uploads can be owner-only too, so no cross-service read remains. **Decision.**
   - `stories/**`: owner-only get/list/write.

### Phased rollout (old app builds)

| Phase | What ships | Old web build | Old Android build |
|---|---|---|---|
| 1 | Callable + new client (stores paths, displays signed URLs); tokens still exist; rules unchanged | n/a (web updates instantly) | Keeps working (uses tokens) |
| 2 | New Storage rules (owner-only by path) + Storage trigger that strips tokens from **new** uploads | n/a | Its new uploads: the uploader still sees them; other people on new builds see them through signed URLs |
| 3 (after Android update adoption) | Run the token-revocation script on existing objects | n/a | **Private media stops loading.** Force an update before this phase (no Android users yet, pre-launch) |

### IAM / billing / infrastructure for item 1

- **Grant:** role `roles/iam.serviceAccountTokenCreator` to the Functions runtime service account `PROJECT_NUMBER-compute@developer.gserviceaccount.com`, on that service account itself.
- **API:** enable `iamcredentials.googleapis.com`. Free; quota is ample.
- **Alternative:** a dedicated `media-signer@` service account that only these functions run as. Slightly more isolated.
- **Never** download a service-account key.
- **Billing:** no new paid product. Function calls and signBlob calls are inside the free tier.

### Emulator tests (Option A)

The Storage emulator issues signed URLs without real signing; on emulators the URL is still produced and served.

| Category | Cases |
|---|---|
| Chat | participant gets a URL; non-participant gets nothing; a member who left loses access; someone outside the chat gets nothing; signed-out is refused |
| Story | public → any signed-in user; followers → follower only; Close Friends → close friend only; owner always; **blocked either way → nothing** (item 2); expired story → owner only |
| Paths | forged or borrowed paths (`stories/mallory/{alice's story}`); `..`; another bucket's URL; unknown prefix → nothing |
| Limits | rate limit; more than 50 paths refused; the response never contains another user's data or a reason |
| URL lifetime | expiry ≤ 10 min (`expiresAtMs` checked) |
| Tokens | Storage trigger strips the token from a new `chatMedia/` upload, and the old token URL then fails; non-private paths (avatars, products) keep their tokens |
| Revocation script | dry run reports counts and writes nothing; `--execute` without `--confirm` is refused; re-running is a no-op |
| Storage rules | non-owner path reads denied for chat and story media; the owner can still read |
| Client hook | batching, caching until expiry, refresh after expiry, fallback from a legacy URL to its derived path |

## 2. Blocked users and story media

With Option A, blocks are checked in `getPrivateMediaUrls`.
- It reads both block documents: `users/{owner}/blockedUsers/{viewer}` and `users/{viewer}/blockedUsers/{owner}`.
- **Direct paths:** Storage rules owner-only, so nobody else can read by path, blocked or not.
- **Links obtained before the block:** token links are revoked in phases 2 and 3; signed URLs expire within ≤ 10 minutes.
- **Firestore:** the `stories` read rule already excludes blocked users for followers and Close Friends stories. **Public** stories are not block-filtered in Firestore today. Proposal: add `!chatIsBlocked(request.auth.uid, resource.data.userId)` to the public branch too. Each such read costs two extra existence checks. **Decision.**

**Fallback if Token Creator is not approved (Option 2.B):** keep the Priority 1 cross-service Storage rules, and add a server-maintained `hiddenFrom` array on each **live** story.
- Kept up to date by a trigger on `users/{uid}/blockedUsers/{x}`, covering the owner's stories from the last 24 h.
- The rule checks `!(request.auth.uid in story.hiddenFrom)` within the same single story read.
- It works within the 2-document limit, but old token links stay valid unless tokens are also removed, which old builds can't handle without Option A.

**Emulator tests:** blocked-by-owner and blocked-the-owner, each for public, followers and Close Friends stories; unblock restores access; signed URLs obtained before a block expire. 2.B adds: `hiddenFrom` updates on block and unblock, and the rule denies access.

## 3. Old story likes (and views) without `storyOwnerUid`: migration plan (not run)

**Impact:**
1. The owner can't see who left those likes or views.
2. **Like counts:** non-owners now read `stories.likesCount`. Stories posted **before** the deploy have no count until the next like or unlike, so they show 0 for at most their remaining ≤ 24 h of visibility.

**Option M0: no migration (recommended).** Every affected story stops being visible within 24 h of deploy, and the scheduled cleanup removes it, with its likes and views, 7 days after expiry. The cost is under-reported counts and a missing likers list for at most 24 h. No production writes.

**Option M1: one-off backfill script** `functions/scripts/backfill-story-likes.cjs`, written only if you choose it.
- `--phase=owner`: sets `storyOwnerUid` from the story document on likes and views without it. Skips orphans (no story) and counts them.
- `--phase=recount`: runs the same transactional recount as `onStoryLikeWritten` for every story with `expiresAt` > now − 7 days.
- Dry run by default; `--execute --confirm=campinity-app`; counts only; re-runnable.
- **Order:** deploy rules and functions → dry run → owner phase → recount phase → dry-run check.
- **Cost:** roughly (likes + views + live stories) reads, plus the same number of writes.
- **Emulator tests:** dry run writes nothing; owner field set only from the real story; orphans skipped; recount equals the actual likes; re-run is a no-op; refuses without `--confirm`.

## 4. Moderation evidence for admin-removed content

**Goal:** when an admin removes reported content, keep a **private** copy for a defined period (appeals, repeat offenders, legal requests). It must not be publicly reachable and must not survive past its retention.

### Design

1. **Server-only storage.**
   - **Files:** `moderationEvidence/{caseId}/{sha256}-{name}` in the same bucket. The default-deny Storage rule already blocks every client. Files are copied **without** a download token, so no bearer link exists.
   - **Optional, needs approval:** a separate private bucket with uniform access and a lifecycle rule. Small storage cost.
   - **Records:** `moderationEvidence/{caseId}` in Firestore (default-deny, so server-only):

     ```
     { reportId, targetType, targetId, ownerUid, removedByAdminUid, createdAt,
       textSnapshot, media: [{ path, sha256, contentType, size }],
       retainUntil, legalHold: false, status: 'active' }
     ```
2. **Capture before removal.** One helper `preserveEvidence()` called by `adminModerateContent` (`content_removed`), `adminModerateProduct` (`hide`) and `adminModerateLostFoundItem` (`remove`):
   - Read the target and copy its files (post image or document, story media, listing or Lost & Found photo).
   - Record SHA-256 hashes, then write the record.
   - **Only then** delete or hide the original. If copying fails, the removal stops with a clear error, so evidence is never lost silently.
   - The media-cleanup trigger then deletes the original file as it does today. Story media also gets the missing story-delete cleanup (F6).
3. **Hidden listings and removed Lost & Found items become truly non-public.**
   - **Rules:** non-owners can't read `products` with `hidden == true` or `lostFound` with `status == 'removed'`. Admins read through functions.
   - **Photo:** hiding moves it into evidence and clears `imageUrl` / `imagePath`.
   - **Unhide / restore:** copies it back to the owner's folder and writes the new path or URL.
4. **Admin access.**
   - **Callable:** `adminGetEvidence({ caseId })`, behind the existing device-bound admin session.
   - **Delivery:** images and PDFs come back as bytes, as verification documents do today, so no signing is needed. With Option A, a 5-minute signed URL can be used for video.
   - **Audit:** every view writes `moderationActions: evidence_viewed`.
5. **Retention.**
   - **Period:** `retainUntil = case closed + N days`. **Decision:** 90 / **180 (recommended)** / 365.
   - **Legal hold:** `legalHold: true`, set by an admin function with an audit entry, pauses deletion.
   - **Cleanup:** the existing hourly `scheduledRetentionCleanup` deletes expired, non-held evidence (record and files). No new scheduler job.
6. **Account deletion: policy unchanged.** `deleteMyAccount` does not touch `moderationEvidence`, just as it keeps reports and the audit log. That makes evidence a new kept-data category: it **must be disclosed in the Privacy Policy** with its period. **Decision.**

**Emulator tests:**
- **Removal:** removing a post with a photo and a document creates the record and copies, then deletes the original; hashes match the bytes.
- **Copy failure:** the removal is aborted and the original stays.
- **Client access:** clients can't read evidence records or files (Firestore and Storage), and copied files have no download token.
- **Admin access:** `adminGetEvidence` needs a valid device-bound session and writes an audit entry; non-admins are refused.
- **Hide / unhide:** a hidden listing is unreadable to non-owners; its photo moves to evidence and comes back on unhide.
- **Retention:** cleanup deletes expired evidence and keeps legal holds and unexpired cases; re-running is a no-op.
- **Account deletion:** the offender's account deletion leaves evidence in place, and the 14 existing deletion tests are unchanged.

## 5. Exact change list (once approved)

| Area | Files | Breaking? |
|---|---|---|
| Signed-URL access | new `functions/functions/privateMedia.js`; `index.js` (+`getPrivateMediaUrls`, +`onPrivateMediaFinalized`); new `src/firebase/privateMediaService.js`, `src/hooks/usePrivateMediaUrl.js`; `MessageBubble.jsx`, `ChatMediaModal.jsx`, `StoryViewer.jsx`, `GroupInfoPage.jsx`, `chatService.js` (store paths), `storyService.js` | Phase 1 no; phase 2 rules: old builds' path reads (none used); phase 3 tokens: **old Android builds** |
| Rules | `storage.rules` (private media owner-only; drops the Priority 1 cross-service reads); `firestore.rules` (public-story block filter; hidden/removed listings) | Yes for old builds that show hidden listings; not otherwise |
| Evidence | new `functions/functions/moderationEvidence.js`; `index.js` (3 admin functions + `adminGetEvidence` + `adminSetEvidenceHold`); `retentionCleanup.js` (+evidence); admin UI evidence viewer | Admin app needs updating to view evidence |
| Story media cleanup | `index.js` (+`onStoryDeletedCleanup`) | No |
| Scripts (not run) | `revoke-media-tokens.cjs`, optional `backfill-story-likes.cjs` | n/a |
| Tests | `tests/rules/private-media.emulator.test.mjs`, `moderation-evidence.emulator.test.mjs`, `tests/storage/*` updated; script tests | n/a |
