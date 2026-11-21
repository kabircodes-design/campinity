# Data retention audit

**Scope:** release branch `release/approved-ui`, checked against the code, `firestore.rules` and `storage.rules` on 2026-11-21. No production data was read.

- "Readable by" describes what the security rules allow. Admins read everything through server functions.
- Every file served by a Firebase **download URL** (the `…?alt=media&token=…` links stored in documents) is a bearer link. Anyone holding the URL can fetch the file whatever the rules say, until the file is deleted.

## Summary

| Data | Where | Readable by | Kept today | On account deletion | Gap / recommendation |
|---|---|---|---|---|---|
| **Campus verification documents** | Storage `verificationDocuments/{uid}/{requestId}/…`, Firestore `verificationRequests` | Owner; admins (short-lived signed URL) | **Forever**: not deleted after approval or rejection | Deleted | **DECISION:** delete N days after a decision (e.g. 30). Needs a small scheduled job. |
| Legacy student-ID uploads | Storage `studentIds/{uid}` | Owner (legacy path) | Forever | Deleted | Same as above. |
| **Profile photos** | Storage `campusAvatars/{uid}/…`, legacy `profileImages/{uid}` | Any signed-in user | Current photo: while the account exists. **Replaced photos:** deleted only when changed through Edit Profile; the photo editor and campus-avatar flows leave the old file behind | Deleted | Delete the previous file in every replace flow (small client change), or sweep orphans periodically. |
| **Quarantine (photo moderation)** | Storage `quarantine/profilePhotos/{uid}/…` | Owner only | Removed if the photo is approved (copied, then deleted) or blocked. **Kept forever** when the decision is REVIEW or the check fails, including when the OpenAI check is unavailable | Deleted | Scheduled cleanup of quarantine files older than e.g. 7 days. |
| **Chat media** (photos, files, voice notes, group photo) | Storage `chatMedia/{chatId}/{uid}/…` | **Any signed-in user who knows the path** (see "Security finding" below); participants through message links | While the message exists. **"Delete for everyone" removes the message but not the file**, so the file stays reachable through its link | Own files deleted (except a group photo still in use) | Delete the file when a message is deleted for everyone; restrict reads to participants. |
| **Story media** | Storage `stories/{uid}/…`, Firestore `stories` | Any signed-in user who knows the path (includes Close Friends stories); story docs follow the audience rules | **New:** deleted 7 days after expiry (`cleanupExpiredStories`), unless a report is pending | Deleted | Restrict media reads, or accept that bearer links are the boundary. |
| Story views | Firestore `storyViews` | **Fixed:** viewer and story owner only | Deleted with the story | Deleted (made and received) | — |
| Story likes | Firestore `storyLikes` | **Any signed-in user**, who can list who liked any story | Deleted with the story | Deleted | **Open:** make it owner-only and keep a server-side like count (non-owners currently see the count). |
| **Marketplace listings** | Firestore `products`, Storage `products/{uid}/…` | Any signed-in user | **Forever**: no expiry, and sold items aren't archived. **Deleting a listing leaves its photo** | Deleted | DECISION: auto-expire (e.g. 90 days); delete the photo with the listing. |
| **Lost & Found** | Firestore `lostFound`, Storage `lostFound/{uid}/…` | Any signed-in user | **Forever**. Deleting a post leaves its photo | Deleted | DECISION: auto-expire (e.g. 60 days after resolved/created); delete the photo too. |
| Posts | Firestore `posts` (+comments), Storage `postImages/`, `postDocuments/` | Signed-in users (public posts) | While the post exists. **Deleting a post leaves its images and documents** | Deleted | Delete files with the post. |
| **Reports** | Firestore `reports` | Admins only | **Forever**, including resolved ones | Kept; reporter's name removed | DECISION: keep resolved reports N months (e.g. 12), then delete or anonymise. |
| Admin audit log | Firestore `moderationActions` | Admins only | Forever | Kept | DECISION: retention period (often 1–2 years). |
| **Presence** | `users/{uid}.lastActiveAt` (public profile), `presence/{uid}` (prepared, block-aware) | Signed-in users (if activity status is shown) | Last-active time overwritten in place; one value per user | Deleted | OK. "Hide activity status" is respected. |
| **Radar location** | Firestore `radarLocations/{uid}` | **Fixed:** owner and server only | **The last exact position stays forever** after someone stops using Radar (ignored after 10 min, but never deleted) | Deleted | Scheduled deletion of locations older than e.g. 1 h. Recommended: small job, same pattern as story cleanup. |
| **Saved items / collections** | Firestore `savedItems/{uid}`, `savedCollections/{uid}` | Owner | Until the user removes them | Deleted | OK. |
| Notifications | Firestore `users/{uid}/notifications` | Owner | **Forever** | Deleted | DECISION: delete after e.g. 90 days. |
| Points / XP log / badges | `userProgress`, `xpLog/{uid}/entries`, `userBadges` | Owner (+ public rank fields) | Forever (the XP log grows without limit) | Deleted | DECISION: trim XP log entries older than e.g. 1 year (totals are kept in `userProgress`). |
| Email-verification tokens | `emailVerificationTokens` (server-only) | Nobody (server only) | Expire logically; documents stay | Deleted | Optional cleanup of expired tokens. |
| Calls (1:1 signalling) | `calls/{id}` + candidates | Caller and callee | Forever after the call ends | Deleted | Delete ended call records after e.g. 7 days. |
| Group calls | `groupCalls/{id}` (+participants, peer links) | Chat members | Forever after the call ends | Participant removed | Same as calls. |
| Function logs | Google Cloud Logging | Project owners | Cloud Logging default: 30 days in `_Default` | n/a | OK; document in the policy. |
| Backups | none (point-in-time recovery off) | n/a | n/a | n/a | Deleted data is unrecoverable. State this in the policy. |

## Security finding from this audit (not fixed yet: needs approval)

**Storage paths can be read directly by any signed-in user.** Reproduced on the emulator as Bob, who is not in the chat:

| Bob's attempt | Result |
|---|---|
| List `chatMedia/alice_zed/` | Denied |
| Download a photo from `alice_zed` by its exact path | **Allowed** |
| Download a Close Friends story's media by its exact path | **Allowed** |
| Download Alice's verification document by its exact path | Denied (correct) |

- **Rule:** `storage.rules` has `chatMedia/{chatId}/{uid}/{file}: allow read: if isSignedIn()`, and the same for `stories/`.
- **Exploitability:** an attacker needs the exact path (`{chatId}/{uid}/{millisecond timestamp}-{original filename}`). 1:1 chat IDs are predictable; timestamps and filenames are not. So this is mainly a defence-in-depth gap, plus a real exposure whenever a path leaks.
- **Proposed fix:** make chat media readable by chat participants only, using a cross-service rule (`firestore.get(/databases/(default)/documents/chats/$(chatId)).data.participants`).
  - The first deploy asks to let Storage rules read Firestore (an IAM grant on the project), so this needs approval.
  - Story media can't be checked against the story's audience from its path. Options:
    - accept the download URL as the boundary;
    - move story media under `stories/{uid}/{storyId}/…` so the rule can check the story document.

## Recommended order (each needs a decision or approval)

1. Restrict chat-media reads to participants (approve the rules change and the IAM grant).
2. Delete files when their message, post, listing or Lost & Found item is deleted (client and server changes; no production data change).
3. Scheduled cleanups, following the `cleanupExpiredStories` pattern:
   - Radar locations older than 1 hour;
   - quarantine files older than 7 days;
   - verification documents N days after a decision.
4. Retention periods for reports, the audit log, notifications, the XP log, call records and listings. Put the chosen values in the Privacy Policy.
