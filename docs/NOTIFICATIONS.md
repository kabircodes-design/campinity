# Notifications engine

Server-authoritative in-app notifications and push for Campinity (release branch; **not deployed**).

## How it works

```
real data change (like, comment, follow, message, call…)
   └─ Firestore trigger (functions/functions/index.js: notifyOn…)
        └─ notifications/triggers.js   who to notify, re-derived from the database
             └─ notifications/engine.js notify(): checks → feed entry → push
                  ├─ users/{uid}/notifications/{id}   (in-app feed, real time)
                  └─ FCM → Android channel / system tray
```

- **Nobody's app writes notifications.** Rules: `allow create: if false`. Names, photos and item titles are looked up on the server; tap targets are computed on the device from type + ids (`src/utils/notificationText.js`), never from a stored link.
- **Checks on every notification:** known type; not your own action; recipient and actor exist; actor not suspended; **no block in either direction**; the recipient's category switch is on. Muted chats (messages, group calls) and muted communities (announcements) are skipped.
- **Grouping and idempotency:** likes, comment likes, story likes and comments group per post/comment/story into one document ("Aarav and 3 others liked your post"); a retried trigger or a re-like by the same person changes nothing. Other types use deterministic ids (follow, request, missed call, mention…), so retries and follow/unfollow loops don't spam. After you read a group, the next like restarts it (unread, one name). A push is sent only when the feed entry actually changed.
- **Push:** title/body from the catalog; Android channel per kind; message pushes collapse per chat (`tag`/`collapseKey`); invalid device tokens are disabled. Quiet hours (in the user's time zone) send pushes to the silent "Quiet hours" channel; "Sound" off does the same; "Vibration" off disables vibration; "Show message previews" off replaces the text with "New message".
- **Calls:** `ringCall` sends a **data-only, high-priority** push (45 s TTL) with the caller's name/photo and a signed one-tap **decline token** (HMAC, bound to call + callee, 2 min). The Android app turns it into a ringing CallStyle notification. Answered/declined/cancelled/missed → `call_cancel` push stops ringing on every device; unanswered → "Missed call" notification. Calls ring during quiet hours unless "Let calls ring" is off. A call left ringing (caller's app died) becomes missed in the hourly job.

## Types

| Category (setting) | Types |
|---|---|
| Likes | like, comment_like, story_like |
| Comments | comment, reply, story_comment, pin |
| Mentions | mention (posts and comments) |
| Follows | follow, follow_back |
| Messages | message (push only), message_request, message_request_accepted, share |
| Calls | call / group_call (ring), call_missed, group_call_missed |
| Communities | community_join_approved, community_role_changed, announcement |
| Marketplace | marketplace_enquiry (first message after "Message seller") |
| Lost & Found | lostFoundClaim ("This might be mine" message) |
| Achievements | badge, level_up, streak, achievement_verified/rejected |
| Campinity updates | verification_approved/rejected, campus_announcement (admin broadcast) |

Preferences: `users/{uid}/settings/notifications` (owner-only). The old `notificationPreferences` field on the profile is still honoured underneath.

## Not built (no such feature in the app yet)

Reposts, Marketplace orders/payments/delivery, campus events and community invitations have no data source in the app, so there is nothing to notify about; the engine needs only a catalog entry + trigger when those features exist. **Web push** (browser notifications while the site is closed) is not implemented: web users get the live in-app feed and badge.

## Platform limits (Android)

- No push after **Force stop** until the user opens the app again (Android blocks FCM for stopped apps). Swiping the app away is fine.
- Android 14+: full-screen incoming-call alerts need the user's "full-screen notifications" permission; without it the call is a ringing heads-up notification. `src/native/callNotifications.js` exposes `getFullScreenCallStatus()` / `openFullScreenCallSettings()`.
- Answering from a locked phone asks the user to unlock first (the app is never shown over the lock screen). A dedicated lock-screen call screen and a call foreground service are possible later improvements.
- Aggressive OEM battery savers can delay high-priority pushes.
- Pushes during an outage: events older than 30 minutes are dropped rather than notifying late.

## Tests

- `tests/rules/notifications-engine.emulator.test.mjs` (46): rules, identity, grouping, idempotency, blocks, preferences, quiet hours, deleted/suspended accounts, stale tokens, every trigger, calls and decline tokens, communities, achievements.
- `tests/notifications-catalog.test.jsx`: client/server parity (routes, categories, preference keys, badge labels, text for every type).
- E2E `notifications` flow (`tests/e2e/driver.mjs`): real triggers in the Functions emulator → badge, feed, deep link, mark read, grouping, filters, preference switch.
