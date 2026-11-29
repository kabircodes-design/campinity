# Play Console: declarations and launch procedure — Campinity (`com.campinity.app`)

> The **Admin app** (`com.campinity.admin`) is a separate Play Console app on a **private testing track only**: see `ADMIN_APP_PRIVATE_TRACK.md`. Nothing in this file applies to it unless that file says so.

Prepared from the app's actual behaviour (release branch). **Review every answer yourself before submitting** — you are the one declaring them to Google. Items marked **[YOU]** need your decision, account or payment.

## 1. Build facts

| Item | Value |
|---|---|
| Package name | `com.campinity.app` (unchanged) |
| versionCode / versionName | 1 / 1.0.0 — raise per upload: `./gradlew bundleRelease -PcampinityVersionCode=2 -PcampinityVersionName=1.0.1` |
| minSdk / targetSdk / compileSdk | 24 / 36 / 36 (meets Play's current target-API requirement) |
| Format | Android App Bundle (`android/app/build/outputs/bundle/release/app-release.aab`) |
| Signing | **Not signed yet: no upload key exists on this machine** (see §6) |
| Minify / R8 | Off (as before); no mapping file to upload |
| Backup | Disabled (`allowBackup=false` + data-extraction rules): the sign-in session is never copied to another device |

## 2. Permissions and their purpose

| Permission | Why | Play declaration |
|---|---|---|
| INTERNET, ACCESS_NETWORK_STATE, WAKE_LOCK, c2dm RECEIVE | App and push notifications (Firebase) | None |
| POST_NOTIFICATIONS | Notifications; asked at runtime from a user tap | None |
| CAMERA, RECORD_AUDIO, MODIFY_AUDIO_SETTINGS | Video/voice calls, voice notes; asked at first use | None |
| ACCESS_FINE / COARSE_LOCATION (foreground only) | Radar, only when the user turns it on and only while open | None (no background location) |
| USE_FULL_SCREEN_INTENT | Incoming-call alert | **Full-screen intent declaration** in App content: use case **"Calling (VoIP)"**. On Android 14+ Google grants it automatically only to apps whose core function is calling or alarms; if not granted, calls still ring as a heads-up notification and the app offers the settings switch (Settings → Notifications). |
| VIBRATE | Call/notification vibration | None |

Photo/video pickers use the system picker (no READ_MEDIA_* permissions). No SMS, call-log, contacts, background location, exact alarm or foreground-service permissions.

## 3. Data safety form

**Data collection:** Yes. **Encrypted in transit:** Yes. **Users can request deletion:** Yes — in the app (Settings → Delete account) and at `<SITE>/legal/delete-account`. **Data shared with third parties:** No — Google Firebase/Cloud, Vercel and OpenAI process data **on Campinity's behalf** (service providers), which Play doesn't count as sharing. **[YOU]** confirm with your adviser that the OpenAI photo check fits "service provider" for you.

| Play category → data type | Collected | Required? | Purposes |
|---|---|---|---|
| Location → **Precise location** | Yes (Radar, opt-in; kept 1 h) | Optional | App functionality |
| Personal info → **Name** | Yes | Required | App functionality, Account management |
| Personal info → **Email address** | Yes | Required | Account management, App functionality (verification emails) |
| Personal info → **User IDs** | Yes (user ID, username) | Required | App functionality, Account management |
| Personal info → **Other info** | Yes (bio, campus, course, year; ID document for campus verification) | Optional | App functionality, Fraud prevention, security and compliance |
| Messages → **Other in-app messages** | Yes (chats, comments) | Optional | App functionality |
| Photos and videos → **Photos**, **Videos** | Yes (profile, posts, stories, chats, listings) | Optional | App functionality; Fraud prevention, security (photo safety check, verification) |
| Audio → **Voice or sound recordings** | Yes (voice notes). Call audio is **not** collected (peer-to-peer, not stored) | Optional | App functionality |
| Files and docs → **Files and docs** | Yes (PDF notes, chat files, verification documents, certificates) | Optional | App functionality; Fraud prevention, security |
| App activity → **App interactions** | Yes (likes, follows, story views, points/streaks) | Required | App functionality |
| App activity → **Other user-generated content** | Yes (posts, listings, community content, reports) | Optional | App functionality |
| Device or other IDs | Yes (push token, device identifier) | Required | App functionality (notifications) |

Not collected: financial info, health, contacts, calendar, SMS/call logs, web browsing, in-app search history (stays on the device), crash logs/diagnostics from the app, approximate location separately, advertising ID.

## 4. Other App content declarations

| Declaration | Answer |
|---|---|
| Privacy policy URL | `<SITE>/legal/privacy` |
| Ads | No ads |
| App access | **Restricted (login required).** Email + password only (Google sign-in is hidden inside the Android app). Provide a reviewer account **[YOU — needs your approval to create on production]**: an email/password account with a completed profile and **verified campus** (so posting, chats and communities work), plus these instructions: "Log in with the email and password above. Home shows the campus feed; Messages has a test conversation; Radar asks for location permission only when opened." |
| Content rating (IARC) | Category: **Social / Communication**. Violence, fear, sexuality, gambling, drugs, language in developer content: **No**. Users can interact/exchange content: **Yes**. Shares users' location with other users: **Yes** (approximate distance in Radar, opt-in). Digital purchases: **No**. Unrestricted web browsing: **No**. Expected result: Teen / PEGI 12–16 / 12+ (social app with user content). |
| Target audience | **[YOU]** Recommended: **18 and over** only (college students). Choosing under-18 groups brings Families-policy obligations. |
| News app | No |
| Health / Financial features | No (Marketplace has no payments — students arrange trades themselves) |
| Government app | No |
| Data deletion (account deletion) URL | `<SITE>/legal/delete-account` |
| Full-screen intent | See §2 |

## 5. Internal testing release notes (en-IN / en-US)

```
First internal test of Campinity.
• Campus feed, stories, chats, voice/video calls, communities, Marketplace, Lost & Found and Radar
• New notification engine: grouped notifications, quiet hours, message previews on/off
• Incoming calls ring with Answer/Decline in the background
Please test sign-up, campus verification, messaging and calls, and report problems from Settings → Help & Support.
```

## 6. Signing — what's needed (nothing was generated)

> **Superseded by `docs/ANDROID_RELEASE_SIGNING.md` (2026-11-29).** That document adds: create the key in a folder **outside** the repository, prefer environment variables to `keystore.properties`, and use a separate key for the Admin app. The build now refuses unsafe setups.

No release/upload keystore exists on this machine (only the Android debug key). **[YOU]** create the upload key on your machine and keep it (and its passwords) in a password manager plus an offline backup:

```bash
keytool -genkeypair -v -keystore campinity-upload.jks -alias campinity-upload -keyalg RSA -keysize 4096 -validity 10000
```

Then create `android/keystore.properties` (gitignored) and build:

```properties
storeFile=C:/secure/campinity-upload.jks
storePassword=…
keyAlias=campinity-upload
keyPassword=…
```

```bash
npm run build && npx cap sync android
cd android && ./gradlew bundleRelease
jarsigner -verify -verbose -certs app/build/outputs/bundle/release/app-release.aab   # must say "jar verified"
```

Use **Play App Signing** (default for new apps): Google holds the app-signing key; you upload with the upload key. Afterwards, add the **SHA-1 and SHA-256 of both** the Play app-signing certificate (Play Console → Setup → App signing) and your upload certificate to Firebase Console → Project settings → Android app `com.campinity.app`. They're needed for App Check (Play Integrity) and a future native Google sign-in; push notifications don't need them.

## 7. Launch procedure (step by step)

1. **[YOU] Google Play developer account** — one-time US$25 registration fee, identity verification. Personal accounts created after Nov 2023 must run a **closed test with at least 12 testers for 14 continuous days** before they can apply for production access; organisation accounts need a D-U-N-S number but skip that requirement.
2. **[YOU] Approve and run the backend deploy** in `docs/RELEASE_CHECKLIST.md` §1–§3.6 (web + rules + functions). The Android build talks to production Firebase, so the deploy must come first.
3. **[YOU] Set `VITE_SUPPORT_EMAIL`** (Vercel + local `.env.production`) and redeploy the web, so `/legal/privacy` and `/legal/delete-account` show your contact.
4. Create the upload key (§6), build the signed AAB, verify it.
5. Play Console → Create app: name "Campinity: Campus Social", default language, App, Free.
6. Complete **App content** (§3, §4) and **Store listing** (`STORE_LISTING.md`, graphics, screenshots).
7. **Internal testing** → create release → upload AAB → release notes (§5) → add your testers' emails → roll out. Install from the opt-in link on the A15 and run the production checks (`docs/RELEASE_CHECKLIST.md` §4, FCM and calls).
8. **Closed testing** (12+ testers, 14 days) if your account type requires it.
9. **Production** → create release from the tested bundle → staged rollout (e.g. 10 % → 50 % → 100 %).
10. After Google review: watch Android vitals, Firebase Functions logs (`[notifications]`), and reports.
