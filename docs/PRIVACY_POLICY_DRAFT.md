# Campinity Privacy Policy — DRAFT (not published)

> **Status: draft for the owner's review. Do not publish yet.**
> Every statement below was checked against the release code (`release/approved-ui`, commit `e212d29`) and the production project's configuration on 2026-11-21.
> - Items marked **[DECISION]** need the owner's input.
> - Items marked **[FIX FIRST]** describe behaviour that must change before the sentence is true. Until then, either the code changes or the sentence does.
> - This draft is not legal advice and claims compliance with no law. Have it reviewed before publishing.

**Last updated:** [DECISION: publication date]

## 1. Who we are

- Campinity ("Campinity", "we", "us") is a social app for college students, on the web and on Android.
- It is operated by **[DECISION: your legal name or company name, and postal address]**.
- Privacy questions and requests: **[DECISION: contact email]**.
- **[DECISION: name of a grievance / privacy contact, if you designate one]**

## 2. What this policy covers

This policy covers:
- the Campinity Android app;
- the website served at **[DECISION: production domain, e.g. campinity-app.vercel.app or your own domain]**.

It does not cover:
- the separate Campinity Admin app, which is used only by the Campinity team;
- third-party sites you open from Campinity.

## 3. Information we collect

### 3.1 Information you give us

| What | Details |
|---|---|
| **Account** | Your email address and password. Passwords are handled by Firebase Authentication (Google); we never see or store them. If you sign in with Google, we receive your Google account's email and basic profile details from Google. |
| **Profile** | Name, username, profile photo or avatar, cover image, bio, college/campus, course and year, and content preferences you choose. |
| **Campus verification** | If you verify, either your college email address or a photo/PDF of your college ID card. Optionally, certificates you submit for verified achievements. |
| **Content you post** | Posts (text, images, documents), comments, likes, stories, story likes, saved items and collections, Marketplace listings (title, price, description, photo), Lost & Found posts, community posts and membership, and college requests. |
| **Messages and calls** | Messages and media you send in chats and groups, message requests, typing indicators and read status. For voice/video calls we store call set-up information (who called whom, when, call status). The audio and video itself is **not** stored by us — see 3.3. |
| **Reports** | Reports you file about posts, comments, profiles, stories or listings, and any details you add. |
| **Settings** | Notification preferences (which kinds you get, message previews, sound, vibration, quiet hours and your time zone, which only you and our servers can read), privacy settings (who can message you, activity status), blocked users and close friends. |

### 3.2 Information collected automatically

| What | Details |
|---|---|
| **Activity status** | A "last active" time on your profile, refreshed while the app is open, used to show whether you're online. You can hide it in Settings → Privacy (then you also can't see others'). |
| **Radar location** (only if you turn Radar on) | Your device's precise latitude/longitude, its accuracy, a location code (geohash) and the time. Collected only while Radar is on and the app has location permission. |
| **Device information** (Android) | A device identifier, push-notification token, app version, operating system version and platform, used to send you notifications. Tokens that stop working are switched off automatically. |
| **Notifications** | Our servers create your in-app notifications from activity on Campinity (for example "Aarav liked your post"), storing the other person's name and photo, the item it's about and a short preview. Push notifications are delivered by Google Firebase Cloud Messaging and can include the sender's name and a preview of a message (you can turn previews off). Incoming calls ring your phone through a push that contains the caller's name and photo. |
| **Progress and rewards** | Points (XP), streaks, levels and badges calculated from your activity. |
| **Story views** | When you view a story, a record that you viewed it. |
| **Service logs** | Our servers (Google Cloud Functions) keep technical logs for errors and security. These can include your user ID and the action performed. |
| **Crash and error reports** **[PENDING ACTIVATION — not active today; publish only once switched on, see `CRASH_REPORTING_PLAN.md`]** | When the app or website hits an unexpected error, it can send a crash report to help us fix it: the type of error, a technical description with personal details removed, where in the code it happened, the kind of screen (for example "a chat", never which chat), the app version and whether you use the Android app or the website. On Android, a crash of the app itself can also be reported through Google Firebase Crashlytics (device model, Android version, app version and the technical crash details). Crash reports do **not** include your name, user ID, email address, messages, photos, documents, passwords or sign-in tokens. |
| **On your device** | The app stores some data only on your device: post drafts, recent searches, display preferences and dismissed tips. This is cleared when you sign out or switch accounts. |

We do **not** use advertising, advertising IDs or third-party analytics, and we do not sell your information. Crash reports (once active) are processed by Google Cloud / Firebase, which already runs Campinity, and are used only to find and fix errors. **[DECISION: confirm this stays true. The code has an ads prototype that is switched off.]**

### 3.3 Calls

Calls use WebRTC and connect your device directly to the other participants' devices where possible. As a result:
- your device's IP address is visible to the other participants;
- your IP address is visible to Google's public STUN servers (`stun.l.google.com`), which help devices find each other.

Call audio and video do not pass through or get stored on Campinity's servers.

## 4. How we use information

- To run Campinity: your account, profile, feed, messages, calls, Marketplace, Lost & Found, communities, Radar, Notice Board and notifications.
- To verify that you are a student at your campus (campus verification).
- To keep Campinity safe:
  - reviewing reports — including reports about communities and clubs. Community, club and group **cover images are not reviewed before they appear**; anyone can report one, and the Campinity team can remove it (a private copy is kept as moderation evidence, see section 6). **[PENDING DEPLOYMENT: the report button and cover removal are prepared but not yet live]** Profile pictures of people, communities, clubs and groups are reviewed before they appear;
  - moderating content;
  - suspending accounts that break the Community Guidelines;
  - reviewing every new profile photo and campus avatar, and every new community, club and group picture, by hand — a Campinity Admin approves or rejects it before it appears. No outside service is used for this.
- To send you service emails (email verification and password reset), sent by Firebase Authentication.
- To fix problems and protect the service (service logs).

**[DECISION: if you rely on a specific legal basis or consent model, e.g. under India's Digital Personal Data Protection Act 2023 or the GDPR, state it here after legal review. This draft makes no compliance claim.]**

## 5. Who can see your information

| Information | Who can see it |
|---|---|
| Your profile (name, username, photo, bio, campus, course, badges, last active) | Any signed-in Campinity user, on any campus. |
| Your email address | **[FIX FIRST — after the email migration runs]** Not shown on profiles. Accounts created before the privacy fix may still have their email stored on their profile record until the reviewed migration (`EMAIL_MIGRATION_PLAN.md`) removes it; then this row can say "Only you and the Campinity team". |
| Posts and comments | Any signed-in user, except people you have blocked or who have blocked you where the app hides them. |
| Stories | The audience you choose (everyone, followers or Close Friends). People you've blocked, and people who blocked you, can't see your stories, including public ones. |
| Who viewed or liked a story | Only you (the story's author); each viewer can see their own view or like. Others see only the number of likes. **[DEPLOY FIRST: true once the release rules are live]** |
| Marketplace and Lost & Found listings, communities | Any signed-in user. Listings hidden or removed by moderators are visible only to their owner and the Campinity team. |
| Messages and chat media | Only the people in that conversation. Photos, files, voice notes and story media are opened through links that expire after about 10 minutes, issued only to people allowed to see them. The Campinity team can also see content that has been reported to them. |
| Notifications | Only you. Nobody else can create notifications for you; they're created by our servers. People you've blocked (and people who blocked you) don't generate notifications for you. |
| Call participants | The other participants (see 3.3). |
| Radar location | **[DEPLOY FIRST]** After the release is live: only you can read your exact location; others see only an approximate distance (in 50 m steps); your location is deleted an hour after your last update. Do not publish this sentence until the release is deployed. |
| Verification documents and achievement certificates | You and the Campinity team (reviewers). |
| Reports you file | The Campinity team. The person you reported is not told who reported them. **[DECISION: confirm]** |

**The Campinity team** (administrators) uses a separate admin app protected by password, a registered device and a signed-in account. It can see:
- account and profile details;
- reports and the reported content;
- verification documents;
- recent posts;
- moderation history.

Every admin action is recorded in an audit log.

### Service providers

We share information only with providers that run Campinity for us:

| Provider | What it does | Data involved |
|---|---|---|
| **Google Firebase / Google Cloud** | Accounts and sign-in, database, file storage, server functions, push notifications, service logs | All of the above. The database is stored in **Mumbai, India (asia-south1)**. Server functions run in **Iowa, USA (us-central1)**, so data is processed there when a function runs. **[DECISION/CHECK: Cloud Storage bucket location — not verified]** |
| **Vercel** | Hosts the Campinity website | Standard web request data (IP address, browser, requested page) |
| **Google Fonts** | Serves the website's fonts | Your browser requests fonts from Google's servers (IP address, browser) |
| **Google STUN servers** | Help call participants connect | IP address (see 3.3) |
| **Google reCAPTCHA Enterprise / Play Integrity** (only once App Check is turned on) | Checks that requests come from the genuine Campinity app | Device and browser signals as described in Google's terms. **[DECISION: only if App Check is enabled — see `APP_CHECK_ROLLOUT.md`]** |

We may also disclose information if the law requires it, or to protect people's safety.

## 6. How long we keep information

- **Account and profile data:** kept while your account exists.
- **Stories:** shown for 24 hours, then deleted (with their likes, views and media) 7 days later.
- **Radar location:** deleted 1 hour after your last update.
- **Profile photos and community, club and group pictures sent for review:** an upload that is never submitted for review is deleted after 7 days; a rejected or withdrawn photo is deleted when that decision is made; an approved photo becomes your profile photo. A record of each review decision (including the reason for a rejection) is kept for the Campinity team. **[DRAFT — PENDING LEGAL APPROVAL; not implemented today, records are currently kept]** Review records (the decision, its date and any rejection reason) are deleted **90 days after the final decision**, unless kept under a recorded legal hold. The Campinity team's audit log of review actions follows its own period.
- **Deleted posts, messages, listings and Lost & Found items:** their photos and files are deleted with them.
- **Content removed by moderators:** a private copy (text and files) is kept for **180 days** as evidence for appeals, safety and legal requests, visible only to the Campinity team through an audited tool, then deleted automatically. A copy may be kept longer only when it is placed on a legal hold (for example, for an ongoing legal request); the hold is recorded and removed when no longer needed.
- **Notifications:** kept until you delete them or your account. **[DECISION: an automatic retention period, e.g. 90 days — see `RETENTION_MATRIX.md`]**
- **Verification documents:** **[DRAFT — PENDING LEGAL APPROVAL; not implemented today, documents are currently kept]** the ID document or file you uploaded is deleted **180 days after the verification decision**. The decision itself (verified or not, the date and the college) is kept so your verified status remains valid. Documents may be kept longer only under a recorded legal hold (for example an open dispute or a legal request).
- **Achievement certificates you submit:** **[PENDING LEGAL APPROVAL — owner decision 2026-11-29: preserved until a retention period is approved; see `LEGAL_DECISIONS_REGISTER.md` C8/C9]** kept while your account exists, including when a certificate is not approved, and deleted when you delete your account. No automatic deletion period applies yet.
- **Service logs and crash reports:** kept for Google Cloud Logging's retention period (30 days by default) and, for grouped error reports, Google Cloud Error Reporting's 30-day window. **[CHECK: confirm the project's log retention setting before publishing]**
- **Backups:** we do not currently keep database backups (point-in-time recovery is off). Deleted data cannot be restored. **[PENDING ACTIVATION — replace with this once backups are switched on per `BACKUP_RECOVERY_PLAN.md`: "We keep encrypted backups of our database to recover from mistakes and outages: a rolling 7-day recovery window and daily backups kept for 14 days. Data you delete can therefore remain in these backups for up to 14 days before it is gone for good. Uploaded files that are deleted can be recovered for up to 7 days." (adjust the numbers to the configuration actually enabled)]**

## 7. Deleting your account

**[DEPLOY FIRST — true once the release's server-side deletion (`deleteMyAccount`) is live.]**

You can delete your account in Settings. If anything fails part-way, you stay signed in and can try again; your sign-in is removed last.

**[PENDING LEGAL APPROVAL — D9; implemented in code, wording not approved]** If a campus-verification record of yours is under a legal hold (for example an open dispute or a legal request), that record and its files are kept until the hold ends, and deleted then. Everything else is deleted as described below.
- **Deleted:** your account and profile; your notifications, settings, blocked list and close friends; your username; your posts (with their comment threads) and your comments elsewhere; your likes and follows; your stories, story likes and views; your Marketplace and Lost & Found listings; saved items; Radar location; points, badges and progress; campus-verification requests and documents; and every file you uploaded (except a group photo a group still uses).
- **Messages:** the messages you sent are deleted. The other people's messages stay in their conversations. A 1:1 conversation stays for the other person, marked as with a deleted account; group chats you were in continue without you.
- **Communities:** you leave every community; a community you own passes to another admin or member, and is removed if no one else is in it.
- **Kept, de-identified:** reports you filed (without your name) and records of moderation actions, for safety. Moderation evidence follows the 180-day rule in section 6.
- **Not changed:** notifications already in other people's inboxes about your past activity show you as "Student".

## 8. Your choices and rights

In the app you can:
- edit your profile;
- choose who can message you;
- hide your activity status;
- block people;
- choose which kinds of notifications you receive, hide message previews, turn sound or vibration off and set quiet hours (Settings → Notifications), and turn push notifications off for Campinity in your phone's settings;
- turn Radar off;
- delete your account.

To ask for a copy of your data or for corrections we can't handle in the app, contact **[DECISION: contact email]**. **[DECISION: list the rights you commit to and your response time, after legal review.]**

## 9. Security

- Information is sent over encrypted connections (HTTPS/TLS).
- Access to the database is controlled by security rules that limit what each signed-in user can read and write.
- Administrator access requires a password, a registered device and a signed-in account. Viewing moderation evidence is recorded in the audit log.
- Private photos, files and voice notes are opened through short-lived links (about 10 minutes) issued only to people allowed to see them. **[DEPLOY FIRST; files uploaded before the release keep their old permanent links until the prepared revocation step runs]**

No system is perfectly secure.

## 10. Children

Campinity is for college students. **[DECISION: minimum age, e.g. 18+, or 16+ with conditions. Also say how you handle accounts of users below it.]**

## 11. Changes to this policy

If we make important changes, we will tell you in the app (for example, on your Notice Board) before they take effect, and update the date above.

## 12. Contact

**[DECISION: contact email / address]**
