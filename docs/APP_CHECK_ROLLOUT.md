# App Check rollout plan (prepared, not enforced)

**Goal:** only genuine Campinity apps can call Firestore, Storage and the app's Cloud Functions, which blocks scripted abuse and scraping with stolen or throwaway accounts. App Check complements sign-in and security rules; it does not replace them.

## What is implemented (release branch, not deployed)

| Piece | File | Behaviour |
|---|---|---|
| Web client | `src/firebase/appCheck.js`, `src/firebase/firebase.js` | Starts App Check with **reCAPTCHA Enterprise** only if `VITE_APPCHECK_RECAPTCHA_SITE_KEY` is set (otherwise off). Skipped with emulators. Debug token in local dev when `VITE_APPCHECK_DEBUG=true`. |
| Android client | not installed yet | Needs the native **Play Integrity** provider: `@capacitor-firebase/app-check`, Android-side initialisation, and registering the app's SHA-256 fingerprint in Firebase. Web reCAPTCHA is not used inside the Capacitor WebView. |
| Functions | `functions/functions/index.js` (`onCall` wrapper) | The 8 app callables set `enforceAppCheck` from `APP_CHECK_ENFORCE` (default **false**). While off, about 2 % of calls **without** a token log `{"appCheck":"missing"}` to measure readiness. Admin-app functions (`onAdminCall`) are exempt: they already require the device-bound admin signature, and the admin APK has no App Check provider. |
| `mediaProxy` | n/a | Not App Check-gated: `<img>`/`<video>` can't send App Check headers. Its links are short-lived HMAC tokens. |

## Rollout steps (each needs owner approval)

1. **Register providers:**
   - **Web:** create a reCAPTCHA Enterprise key for the production domain(s) and the Vercel preview domain. reCAPTCHA Enterprise is free up to 10,000 assessments/month, then **billed**. App Check token refreshes are far fewer than page views, but confirm the expected volume.
   - **Android:** Play Integrity (free within Google's standard quota). Register the app's SHA-256 signing-certificate fingerprints: the debug key for testing and the Play app-signing key for release.
2. **Ship clients (monitoring only):**
   - set `VITE_APPCHECK_RECAPTCHA_SITE_KEY` in Vercel;
   - add the Android plugin and release a build.
3. **Watch metrics** for 1–2 weeks: Firebase console → App Check → *Verified / unverified requests* for Firestore and Storage, plus the `appCheck: missing` log count for Functions.
4. **Enforce, one product at a time,** once unverified traffic is only old app versions or abuse:
   - Functions: `APP_CHECK_ENFORCE=true` in `functions/functions/.env.campinity-app`, then redeploy the 8 app callables by name.
   - Firestore and Storage: the **Enforce** button in the App Check console. Instant and reversible.
5. **Rollback:** console **Unenforce**; for Functions, set `APP_CHECK_ENFORCE=false` and redeploy.

## Compatibility

- **Enforcing breaks clients without App Check:** old Android builds, scripts, and the Vercel preview if its domain isn't registered. Enforce only after the new Android build is the minimum supported version.
- **Admin app:** unaffected, since its functions are exempt. Firestore/Storage enforcement doesn't affect it either: it uses callables only.
- **Local tests and emulators:** unaffected (no key; enforcement off).
