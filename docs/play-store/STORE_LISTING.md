# Google Play store listing — Campinity

Everything below describes features that exist in the release build (`release/approved-ui`). Nothing here is aspirational: no events, payments or ads are mentioned, because the app doesn't have them.

## App details

| Field | Value | Limit |
|---|---|---|
| **App name** | Campinity: Campus Social | 24 / 30 |
| **Short description** | Find your campus. Find your people. Verified students, chats, stories & clubs. | 78 / 80 |
| **Category** | Social | — |
| **Tags** (pick up to 5 in Console) | Social networking · Messaging · Community · Education · Student | — |
| **Contains ads** | No | — |
| **In-app purchases** | No | — |

Alternative name if you prefer the tagline in the title: "Campinity – Campus Social App" (29).

## Full description (2,485 of 4,000 characters)

```
Campinity — Find Your Campus. Find Your People.

Campinity is the social space built for college students. Verify your campus, then connect with the people you actually study, build and hang out with — in one premium, private-by-design app.

VERIFIED CAMPUS IDENTITY
• Verify that you study at your campus with your student ID — a verified badge shows others you're real.
• Profiles with your course, year, bio, badges and campus rank.

YOUR CAMPUS FEED
• Share posts with photos, PDF notes and polls; like, comment, reply and @mention.
• "For You", "Following", "Campus" and "Notes" feeds, hashtags and search.
• Save posts into your own collections.

STORIES
• 24-hour photo and video stories.
• Share with everyone, only your followers, or just your Close Friends.
• Only you see who viewed or liked your story.

MESSAGES AND CALLS
• Direct and group chats with photos, files and voice notes.
• Message requests keep strangers out of your inbox until you accept.
• Voice and video calls, one-to-one and in groups — incoming calls ring with Answer and Decline even when the app is in the background.
• Private photos and files open through short-lived links only people in the chat can get.

COMMUNITIES AND CLUBS
• Join or create communities and clubs, with channels, roles and announcements.
• Owners and admins manage members and join requests.

CAMPUS LIFE
• Marketplace: buy and sell with students on your campus.
• Lost & Found: post what you lost or found, and get a notification when someone responds.
• Radar (optional): see students nearby as an approximate distance — never your exact location. Off unless you turn it on.
• Notice Board: official notices from Campinity on your profile.

PROGRESS AND RECOGNITION
• Earn points, levels, streaks and badges for being an active part of your campus.
• Verified achievements and certificates on your profile.
• Campus leaderboard.

NOTIFICATIONS THAT RESPECT YOU
• Likes, comments, mentions, follows, messages, calls, communities, Marketplace and Lost & Found — grouped, so "Aarav and 3 others liked your post" is one notification, not four.
• Choose exactly what you get, hide message previews, and set quiet hours.

SAFETY AND PRIVACY
• Block, mute and report people and content; reports are reviewed by the Campinity team.
• No ads, no advertising trackers, and we never sell your data.
• Delete your account any time from Settings.

Light and dark mode. Made for students, by students.

Privacy Policy: <SITE>/legal/privacy
```

Replace `<SITE>` with the production web address before pasting (for example `https://campinity-app.vercel.app`).

> Check before publishing: "Made for students, by students" — keep only if true for your team. "Verify … with your student ID" describes the campus-verification flow (document upload reviewed by the Campinity team).

## Promotional text / "What's new" for the first release

```
Welcome to Campinity — the social space for verified college students. Find your campus, find your people.
```

## Graphics (in this folder)

| Asset | File | Play requirement |
|---|---|---|
| App icon | `graphics/play-icon-512.png` | 512×512, 32-bit PNG ✔ |
| Feature graphic | `graphics/feature-graphic-1024x500.png` | 1024×500, 24-bit PNG, no alpha ✔ |
| Phone screenshots (6) | `screenshots/01-home.png` … `06-post.png` | 1080×1920 PNG, 9:16 ✔ (2–8 required) |

Screenshots are the real app (this build) running on the local test environment with **fictional demo students** (`tests/e2e/seed-showcase.cjs`); re-create them with `node tests/e2e/play-screenshots.mjs`. No real user data appears. Suggested captions (optional, for a future framed set): Home — "Your campus, all in one feed"; Communities — "Clubs and communities"; Chat — "Chats and calls with your people"; Notifications — "Notifications that respect you"; Profile — "Your verified campus identity"; Post — "Share, comment, celebrate".

Optional later: tablet screenshots (the app works on tablets but isn't optimised; you can leave tablet assets empty) and a promo video.

## Contact details (Play Console → Store settings)

| Field | Status |
|---|---|
| Developer email (public, required) | **You provide.** The site footer currently shows a masked address `hello@cam**********`. Use a monitored inbox. Also set `VITE_SUPPORT_EMAIL` to it so the Privacy Policy and Delete-account pages show it. |
| Website | Your production web address |
| Phone (optional) | The site footer lists a personal WhatsApp number; consider a business number or leave it empty |
| Privacy Policy URL (required) | `<SITE>/legal/privacy` (public page, in this release) |
