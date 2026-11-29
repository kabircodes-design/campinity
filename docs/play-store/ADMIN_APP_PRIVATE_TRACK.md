# Campinity Admin on a private Google Play testing track (`com.campinity.admin`)

**Decision (owner, 2026-11-29):** the Admin app is distributed **only through a private Google Play testing track**. No sideloaded APKs, and **never the production track**.

**Status:**

- Prepared documentation only.
- **Nothing has been created in Play Console, nothing uploaded, no key generated, no Firebase app registered.**
- Every step below needs the owner's approval and is done by the owner in their own Play Console account.
- No Play Console account details are recorded here. Fill them in yourself where marked **[YOU]**.

The device-bound Admin authentication is **unchanged** by the distribution channel:

- passcode/password + an enrolled device key in Android Keystore + a short session;
- Admin authorization stays on the server (`requireValidAdminSession` on every Admin call).

Play only delivers the app.

## 1. Why a private testing track

- Google holds the app-signing key (Play App Signing), so a lost upload key can be reset (`ANDROID_RELEASE_SIGNING.md` §7–8).
- Updates install over the previous version. The Admin device key and enrollment survive updates; they're lost only on uninstall or *Clear data*.
- Access is limited to named Google accounts (the tester list). The store listing stays invisible to everyone else.

## 2. Play Console checklist (owner)

| # | Step | Notes |
|---|---|---|
| 1 | **[YOU]** Create a **separate app** in Play Console: name "Campinity Admin" (or your choice), package `com.campinity.admin`, app type *App*, free | The package name is fixed at the first upload and can't change. `com.campinity.admin.debug` is debug-only and is never uploaded |
| 2 | **Play App Signing:** accept "Let Google manage and protect your app signing key" | Upload key: `campinity-admin-upload`, its own key, never the main app's (`ANDROID_RELEASE_SIGNING.md` §3) |
| 3 | Choose the track: **Internal testing** (recommended: named testers by email list, fast availability) or a **Closed testing** track limited to an email list | Don't create an open testing track. **Never promote to production** |
| 4 | **[YOU]** Testers: an email list containing **only the Google accounts of enrolled Campinity Admins** | Keep the list minimal; remove people the day they stop being Admins (and revoke their device in *Admin → Devices*) |
| 5 | Complete the **App content / declarations Play Console asks for** before the first testing release (it shows the list) | Don't copy the main app's answers blindly. Answer for what the Admin app actually does: it shows other users' data to Admins; no ads; no public sign-up. **[YOU]** answer each one; nothing is pre-filled here |
| 6 | **App access** (if asked): explain that the app needs an Admin account **and** an enrolled device, so reviewers can't sign in | Don't hand out a working Admin credential to reviewers. **[DECISION: how to answer Play's app-access questions for a locked Admin tool. Confirm what Play requires for testing-only apps when you get there.]** |
| 7 | **Pre-launch report** (automatic test devices): consider turning it off for this app (Play Console → Testing → Pre-launch report → Settings), if your console offers the setting | Test devices only reach the lock screen; they can't enroll without an enrollment code. Turning it off avoids noise. **Confirm the setting exists in your console** |
| 8 | Build the signed bundle from the **same commit** as the backend it talks to (`ANDROID_RELEASE_SIGNING.md` §5) | `bundleRelease` → `.aab`. Production web config (never `--mode e2e`). Run `node scripts/release/preflight.mjs` first |
| 9 | **versionCode:** a Gradle property since Phase 2E: `-PcampinityAdminVersionCode=N -PcampinityAdminVersionName=x.y.z` (default 1 / "1.0"). **Raise it for every upload after the first** | Play refuses a versionCode it has seen before |
| 10 | Upload the `.aab` to the chosen testing track → release notes → roll out to testers | **Approval required. Not done** |
| 11 | Fingerprints: copy the **app-signing** SHA-1/SHA-256 (Play Console → App integrity) and the upload certificate's into Firebase for `com.campinity.admin` | Needs the Firebase app registration (§3) |
| 12 | Testers accept the invitation (opt-in link) and install from Play | The link is shown on the track's *Testers* tab |

**Requirements Play may impose that couldn't be checked from here** (the account isn't accessible, and Play's rules change):

- the target API level required for new uploads;
- whether your developer account type needs identity verification;
- which declarations a testing-only app must complete.

Play Console states each one when you get there. The production-access rules for new personal accounts (a closed test with a minimum number of testers over a period) apply to **production** releases. The Admin app is never released to production, so they shouldn't block it. **Confirm in your console.**

## 3. Firebase registration (separate approval; `DEPLOYMENT_RUNBOOK.md` §3)

- Admin push needs `com.campinity.admin` registered as an Android app in the production Firebase project, and its `google-services.json` in `admin-app/android/app/` **before** building the bundle.
- Without it, the Play build works but receives no Admin push notifications.
- Add both fingerprints from step 11 afterwards.

## 4. First install from Play: enrollment (existing flow, unchanged)

The Play build is the release package `com.campinity.admin`. The phone's current test app is the **debug** package `com.campinity.admin.debug`, a separate app with its own device key. So:

1. Install from Play. It appears as a **new** app next to the debug one.
2. Enroll it as a **new device** with the existing flow (`admin-app/README.md`):
   - sign in on the Play app; it shows a code;
   - on an already-authorized device, open **Admin → Devices → Approve a new device** and enter that code;
   - with no other authorized device, use the owner script `admin-device-owner.cjs create-code` (README → *First-device enrollment*).
3. Once the Play app works, revoke the debug app's device in *Admin → Devices* if it's no longer needed, then uninstall the debug app. Uninstalling destroys its key.
4. **Lost phone:** follow `admin-app/README.md` → *Lost phone / recovery*. Revoke the device first, then enroll the new phone's Play install.

Never uninstall or *Clear data* on the working Admin app unless you have another enrolled device: the device key would be gone.

## 5. Updating

1. Bump the versionCode.
2. Build `bundleRelease` from the release commit.
3. Upload to the same track and roll out.

Testers get the update through Play. Enrollment and sessions are untouched: the key stays in Android Keystore across updates.

## 6. Not done (each needs approval)

- Play Console app creation.
- Tester list.
- Declarations.
- Upload and rollout.
- Upload-key creation.
- Firebase app registration and fingerprints.
