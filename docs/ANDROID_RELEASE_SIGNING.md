# Android release signing (prepared — no production key exists)

**Status (Phase 2B, 2026-11-29):** the build is ready to be signed, but **no upload key has been generated**. Only the owner creates the key, on their own machine. Nothing in this document has been run with a real key.

Applies to both apps:

| App | Package | Env-var prefix | Local properties file (gitignored) | Key alias (suggested) |
|---|---|---|---|---|
| Campinity | `com.campinity.app` | `CAMPINITY_UPLOAD_` | `android/keystore.properties` | `campinity-upload` |
| Campinity Admin | `com.campinity.admin` | `CAMPINITY_ADMIN_UPLOAD_` | `admin-app/android/keystore.properties` | `campinity-admin-upload` |

## 1. The rules

1. **The key never enters Git, a repository folder, a cloud log or a Claude conversation.**
   - Run every command that touches the real keystore, or types its password, in **your own terminal, outside Claude Code**. Anything a Claude tool runs ends up in the conversation history.
   - Never paste a password, a keystore, or `keytool -list` output that contains a password into a chat, an issue or a commit.
2. **Keep the keystore outside the repository.** For example, use `C:\Users\<you>\secure\` and enable BitLocker on that drive.
   - The build **refuses** a keystore inside the repository, and refuses a relative path.
3. **Prefer environment variables for passwords** (§4a).
   - The `keystore.properties` fallback is gitignored, but it still sits inside the repo folder. Use it only if you accept that.
4. **Keep backups.** Store the keystore and both passwords in a password manager, plus **one offline copy** (e.g. an encrypted USB stick kept elsewhere).
   - With Play App Signing (both apps; §2), a lost **upload** key can be reset (§7, §8).
   - Custody and recovery: §8.
5. **Use one key per app.** Never reuse the main app's upload key for the Admin app.

## 2. Play App Signing (recommended, default for new apps)

- **Google holds the app-signing key**; you upload bundles (`.aab`) signed with your **upload key**.
- In Play Console → *Setup → App signing*, choose "Let Google manage and protect your app signing key".
- **Admin app — decided (2026-11-29): a private Google Play testing track, not sideloaded APKs.**
  - `com.campinity.admin` is a separate app in Play Console, also under Play App Signing, with its **own** upload key (`campinity-admin-upload`).
  - It ships only to a testing track, never to production. Checklist: `docs/play-store/ADMIN_APP_PRIVATE_TRACK.md`.
  - Because Google holds the app-signing key, a lost Admin upload key can be reset like the main app's (§7). Nobody distributes or installs Admin APKs by hand.

## 3. Create the upload key (owner, own terminal)

Run in a folder **outside** the repository. `keytool` prompts for both passwords, so they never land in shell history.

```powershell
New-Item -ItemType Directory -Force "$env:USERPROFILE\secure" | Out-Null
cd "$env:USERPROFILE\secure"
keytool -genkeypair -v -keystore campinity-upload.jks -alias campinity-upload -keyalg RSA -keysize 4096 -validity 10000
# Admin app (separate key):
keytool -genkeypair -v -keystore campinity-admin-upload.jks -alias campinity-admin-upload -keyalg RSA -keysize 4096 -validity 10000
```

`keytool` ships with Android Studio's JDK (`<Android Studio>\jbr\bin`). Afterwards, save both passwords and the `.jks` files to the password manager and the offline copy.

> `docs/play-store/PLAY_CONSOLE.md` §6 had the same `keytool` command without the folder step. Running it inside the repo would put the key in a repository folder (it's gitignored, but still there). This document supersedes it.

## 4. Give the build the key

### 4a. Environment variables (preferred) — set for one terminal session only

```powershell
$env:CAMPINITY_UPLOAD_STORE_FILE = "$env:USERPROFILE\secure\campinity-upload.jks"
$env:CAMPINITY_UPLOAD_KEY_ALIAS  = 'campinity-upload'
$p = Read-Host 'Upload keystore password' -AsSecureString
$env:CAMPINITY_UPLOAD_STORE_PASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($p))
$k = Read-Host 'Upload key password' -AsSecureString
$env:CAMPINITY_UPLOAD_KEY_PASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($k))
```

- For the Admin app, use the same four names with the `CAMPINITY_ADMIN_UPLOAD_` prefix.
- Close the terminal after the build; never set these permanently (`setx`) or in a profile script.

### 4b. `keystore.properties` (fallback)

- Copy `android/keystore.properties.example` → `android/keystore.properties` (or `admin-app/android/…`) and fill it in.
- `storeFile` must be an **absolute path outside the repository**.
- Environment variables win over the file, key by key.

### How the build enforces this

`android-release-signing.gradle` (repo root) is applied by both `app/build.gradle` files. It:

- reads the four values from the env vars or the properties file;
- sets `signingConfigs.release` **only** when the setup is safe;
- makes any `bundleRelease` / `assembleRelease` / `packageRelease` fail with a list of problems: not configured, path not absolute, keystore inside the repository, or file missing. The message never contains a password or the key's path;
- leaves debug builds unaffected (they use the standard debug key).

`-PallowUnsignedRelease=true` lets a release build finish **unsigned**. Use it only for local tests: such a bundle can't be uploaded or installed.

`node scripts/release/preflight.mjs` checks all of this without reading the passwords:

- every key file type is gitignored and nothing is tracked;
- the templates exist;
- `keystore.properties` points outside the repository.

**Verified locally (Phase 2B)** with a throwaway 1-day test key ("CN=Throwaway Test, O=Not Production") in a temporary folder, since deleted with its bundle:

- unsigned release refused;
- in-repo and relative paths refused;
- outside path signed;
- `keytool -printcert` showed the test certificate;
- the password never appeared in the output;
- the Admin app guard works;
- both debug builds unchanged.

## 5. Build a signed release (owner, own terminal)

Every Play upload needs a **higher versionCode**.

```powershell
# Main app — versionCode/versionName come from Gradle properties
npm run build
npx cap sync android
cd android
.\gradlew.bat bundleRelease -PcampinityVersionCode=2 -PcampinityVersionName=1.0.1
# → android\app\build\outputs\bundle\release\app-release.aab

# Admin app — versionCode via a Gradle property since Phase 2E (default 1): bump it for every new upload
npx vite build --config admin-app/vite.config.mjs
cd admin-app; npx cap sync android; cd android
.\gradlew.bat bundleRelease -PcampinityAdminVersionCode=2 -PcampinityAdminVersionName=1.0.1     # .aab for the private Play testing track (§2); no sideloaded APKs
```

Use JDK 21 (`JAVA_HOME` = Android Studio's `jbr`). Release builds must use the **production** web build: never `--mode e2e`, and never with `VITE_USE_FIREBASE_EMULATORS`. The preflight checks this.

## 6. Verify the artifact

```powershell
keytool -printcert -jarfile app\build\outputs\bundle\release\app-release.aab   # owner = your upload certificate
jarsigner -verify app\build\outputs\bundle\release\app-release.aab            # "jar verified."
```

## 7. Fingerprints for Firebase and Play

- **Upload certificate:** run `keytool -list -v -keystore <path> -alias campinity-upload`. It prompts for the password and prints SHA-1 and SHA-256; copy only those two lines.
- **App-signing certificate:** Play Console → *App integrity → App signing*.
- Add **both** certificates' SHA-1 and SHA-256 to Firebase Console → Project settings → Android app `com.campinity.app` (and `com.campinity.admin` once registered; see `DEPLOYMENT_RUNBOOK.md` §2). They're needed for App Check (Play Integrity) and any future Google sign-in on Android.
- **Lost or compromised upload key:**
  - Play Console → *App integrity → Request upload key reset*;
  - create a new key (§3) and export its certificate: `keytool -export -rfc -keystore new.jks -alias campinity-upload -file upload_certificate.pem`;
  - upload the `.pem` and update the Firebase fingerprints.

## 8. Key custody and recovery

| | Main app upload key | Admin app upload key |
|---|---|---|
| File | `campinity-upload.jks` | `campinity-admin-upload.jks` |
| Held by | The owner only | The owner only |
| Primary copy | Owner's computer, outside every repository, encrypted disk | Same, separate file |
| Backups | Password manager (file attachment + both passwords) **and** one offline encrypted copy stored elsewhere | Same, separate entries |
| Lost or compromised | Play upload-key reset (§7); app users unaffected | Same; Admin installs unaffected |
| Never | In Git, a repo folder, cloud storage without encryption, a chat, an email, CI logs, or shared with a contractor | Same |

**Custody rules:**

- Only the owner creates, holds and uses the keys. If someone else ever has to build releases, give them their **own** upload key through a reset, never a copy of yours.
- Record in the password manager the alias, the creation date, the SHA-256 fingerprint and where the offline copy is. Never record the password in the same place as the offline copy.
- Check the backups yearly. In your own terminal, `keytool -list -keystore <backup copy> -alias <alias>` must open the backup with the stored password. Note the check date in the password manager.
- **Suspected compromise** (laptop stolen, file shared by mistake):
  1. Request an upload-key reset in Play Console at once.
  2. Remove the old fingerprints from Firebase once the new key is active.
  3. Note it in the release log. A leaked upload key alone can't push an update: Google re-signs with the app-signing key and only accepts uploads from the registered upload key, which the reset replaces.
- **Owner unavailable** (business continuity): decide who may request a reset through your Play Console account recovery. **[DECISION: name a trusted backup person or company process; not decided.]**
- **Recovery** (key lost, no backup): Play Console → *App integrity → Request upload key reset*; create a new key (§3); upload its `.pem`; update the Firebase fingerprints. Google processes resets on its own timeline: allow for some days without releases.

## 9. Approval-gated steps (none done)

1. Generate the two upload keys (owner, own terminal).
2. Create both apps in Play Console and enrol in Play App Signing; Admin app on a private testing track only (`docs/play-store/ADMIN_APP_PRIVATE_TRACK.md`).
3. Add the fingerprints in Firebase (and register the Admin app; `DEPLOYMENT_RUNBOOK.md` §3).
4. Build and upload the first signed bundles: the main app to internal testing first, the Admin app to its private track.

## 10. Release checklist (each upload, both apps)

1. **Same commit** as the backend that is live (or about to be), and `git status` clean.
2. `node scripts/release/preflight.mjs` → **0 FAIL**. With keys configured, the two signing WARNs become PASS.
3. Web bundle built in **production** mode (never `--mode e2e`); `npx cap sync android` (main) / `npx cap sync android` in `admin-app` (Admin).
4. **versionCode higher** than the last upload:
   - main: `-PcampinityVersionCode=N -PcampinityVersionName=x.y.z`;
   - Admin: `-PcampinityAdminVersionCode=N -PcampinityAdminVersionName=x.y.z`.

   Record N in the release notes.
5. Signing env vars set **for that terminal session only** (§4a); `bundleRelease`.
6. Verify the signed bundle (§6): `keytool -printcert -jarfile` shows **your upload certificate**; `jarsigner -verify` says "jar verified".
7. Upload: main → **internal testing** first; Admin → its **private testing track** (`play-store/ADMIN_APP_PRIVATE_TRACK.md`).
8. After the first upload of each app: copy the **Play app-signing** SHA-1/SHA-256 into Firebase (§7).
9. Install from Play on a test device; smoke test (`PHASE_2E_COMPLETE_READINESS_REPORT.md` §10).
10. Close the terminal (drops the env vars); nothing signing-related was written to the repo (`git status` clean).
