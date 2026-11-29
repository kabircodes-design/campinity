# Crash reporting plan

**Status: prepared locally, NOT active.** Decision 2026-11-29: crash reporting **yes**.

Nothing reports today:
- The app sends nothing unless it's built with `VITE_CRASH_REPORTING=on`.
- `reportClientError` isn't deployed.
- Crashlytics isn't in default Android builds, and even a Crashlytics build keeps collection off.

## Why two paths

| Where the error happens | Recommended tool | Why |
|---|---|---|
| **JavaScript**: the web app **and** the Android app's WebView (almost all of Campinity's code) | `reportClientError` callable → Cloud Logging → **Google Cloud Error Reporting** | Crashlytics doesn't capture JavaScript errors in a WebView, and there's no Crashlytics for the web. This path adds **no new vendor**: Google Cloud already runs Campinity. Error Reporting groups errors by stack and can alert. |
| **Native Android**: Java/Kotlin crashes (push service, call notifications, plugins) | **Firebase Crashlytics** | The standard tool for native crashes; works with Capacitor 8 / AGP 8.13 / Firebase BOM 34 (verified by a local build). |

**Alternatives considered:**
- **Sentry** for web: a capable product, but a new third-party processor, a separate account and a Privacy Policy change, with nothing gained over Error Reporting at this scale.
- The `@capacitor-firebase/crashlytics` plugin would bridge JavaScript errors into Crashlytics. It's an extra dependency, and JavaScript errors are already covered above, so it isn't needed now.

## What a report contains, and never contains

**Allowed fields only**:
- `kind` (error / unhandledrejection / react) and the error `name` and `code`;
- a **scrubbed** message (≤ 300 chars);
- a **scrubbed** stack (≤ 15 frames, no origins or query strings);
- a **route template** (`/messages/:id/info`, never ids or usernames);
- the platform (web / android), the app version and a timestamp.

**Never included:**
- the user id, name or email (the server logs only *signed in: yes/no*);
- passwords, ID tokens, App Check tokens, API keys, `oobCode` email links, Storage or private-media tokens;
- message text, request or response bodies, `error.customData` or `error.details`;
- photos, verification documents, phone numbers;
- IP addresses (the server uses a hashed IP only as a rate-limit key for signed-out callers).

**Scrubbing happens twice:**
- on the device (`src/diagnostics/scrub.js`);
- again on the server (`functions/functions/clientErrors.js`), which also caps sizes (≤ 8 KB) and rate-limits (30 per hour per user or IP hash).

**Native Crashlytics reports** contain the stack, device model, OS and app version. Don't call `setUserId` or add custom keys with personal data. The code does neither.

## What's implemented (local, tested)

| Piece | File | Notes |
|---|---|---|
| Scrubber | `src/diagnostics/scrub.js` | Tokens, keys, `oobCode`, emails, phone numbers, long ids; route templates; stack cleaning |
| Client reporter | `src/diagnostics/crashReporting.js` | Off unless `VITE_CRASH_REPORTING=on`; uncaught errors + rejections; at most 15 per session; each error once; never throws |
| **Error boundary** | `src/components/AppErrorBoundary.jsx`, `src/main.jsx` | **Active now (local).** A render error shows "Something went wrong · Reload Campinity" instead of a **blank app** (the failure seen on the Galaxy A15). It reports only if reporting is on. |
| Server endpoint | `functions/functions/clientErrors.js`, `exports.reportClientError` | Re-scrub, whitelist, rate limit; logs as `ReportedErrorEvent` for Error Reporting |
| Rate limit | `functions/functions/rateLimit.js` `LIMITS.clientError` | 30 / hour |
| Android Crashlytics (gated) | `android/build.gradle`, `android/app/build.gradle`, `AndroidManifest.xml` | `-PcampinityCrashlytics=true` adds the SDK and plugin; collection stays **off** (`firebase_crashlytics_collection_enabled=false`) unless `-PcampinityCrashlyticsCollection=true` is also set |

**Verified locally:**
- the default Android build has no Crashlytics classes and the manifest flag is `false`;
- the gated build compiles, includes Crashlytics, and the flag is still `false`.

**Tests:**
- `tests/launch-prep.test.jsx`: scrubbing, off by default, dedupe and cap, failing transport, error boundary;
- `tests/rules/launch-prep.emulator.test.mjs`: server re-scrub, whitelist, no user data in logs, rate limit, oversize refused.

## Configuration checks (Phase 2B, verified locally)

| Variant | Crash reporting |
|---|---|
| Web (production build) | Off: no `VITE_CRASH_REPORTING` in any env file (preflight FAILs if `.env*` sets it to `on`, unless run with `--include-crash-reporting`) |
| Android main app, debug and release | JS reporter off (same flag; the WebView runs the same bundle). Native: no Crashlytics SDK unless `-PcampinityCrashlytics=true`; collection off unless `-PcampinityCrashlyticsCollection=true` too (manifest placeholder → `false`) |
| Android build with the emulator config (`--mode e2e`) | Off: there is no `VITE_CRASH_REPORTING` in `.env.e2e.local` |
| Admin web / Admin Android app | **Not included at all**: `admin-app` never calls `initCrashReporting` and has no Crashlytics. This is deliberate (Admin screens show other users' data). Revisit only with a separate decision |

- **Dependencies:**
  - Crashlytics BOM `com.google.firebase:firebase-bom:34.0.0`;
  - Gradle plugin `firebase-crashlytics-gradle:3.0.2`, applied after `google-services`.
  - Both apply only in the gated build.
- **Scrubbing:** done on the device (`scrub.js`) and again on the server (`clientErrors.js`). Reports carry no uid, email, name, message text, URL query or document id (see the table above).
- **Preflight:** `node scripts/release/preflight.mjs` checks the manifest gate, the Gradle default and the client flag.

## Activation (each step needs your approval)

1. **Privacy Policy:** publish the crash-report paragraph (prepared in `PRIVACY_POLICY_DRAFT.md` §3.2 and §6) *before* step 4.
2. **Deploy** `reportClientError`. It is **excluded from the main Functions deploy** until this activation is approved (`scripts/release/preflight.mjs` `EXCLUDED_FUNCTIONS`). At activation time, `node scripts/release/preflight.mjs --include-crash-reporting` prints the command with it included, or deploy it alone: `firebase deploy --only functions:reportClientError --project campinity-app`.
3. **Firebase console → Crashlytics → Enable** for `com.campinity.app`.
4. **Web and Android JavaScript:** build with `VITE_CRASH_REPORTING=on` (e.g. `.env.production`, not committed if it holds anything else) and deploy / ship.
5. **Native:** build the release with `-PcampinityCrashlytics=true -PcampinityCrashlyticsCollection=true`. With R8 later, the Crashlytics plugin uploads mapping files.
6. **Alerts:**
   - Error Reporting → notification channel (email) for new error groups;
   - Crashlytics → velocity alerts.
7. **Verify on a test device:** trigger a test crash, confirm it arrives scrubbed, then remove the test hook.

**Rollback:** rebuild without `VITE_CRASH_REPORTING` and without the Gradle properties. The function can stay; it's harmless and rate-limited.

**Cost:** Cloud Logging's free allotment (50 GiB/month per project) covers this volume by a wide margin; Error Reporting and Crashlytics are free.
