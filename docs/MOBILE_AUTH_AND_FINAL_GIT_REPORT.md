# Mobile Auth Redesign, False Internet Error Fix and Final Git Push — Report

Date: 2026-11-28 · Branch: `feature/premium-website` · Worktree: `campinity-ui-restore`

## Verdict: **PASS WITH CONDITIONS**

All code and docs are committed and pushed. All automated suites pass, the Galaxy A15 device checks pass, and the desktop auth design is unchanged.

**Not done (by instruction):**
- no Firebase deployment;
- no change to production data or configuration;
- no Play Store submission.

**Conditions:**
- the deployment checklist (§11), each step with its own approval;
- the legal blockers (§10);
- the test limits listed in §2 and §7.

---

## 1. Root cause of the false "Check your internet connection"

**What happened:** On the Galaxy A15, the emulator build showed *"Can't reach Campinity — Check your internet connection"*. At the same time, the phone had validated Wi-Fi and the WebView reported `navigator.onLine === true`.

**Two separate problems combined:**

1. **The backend really was unreachable, not the internet.**
   - The emulator-backed APK talks to the local Firebase emulators through `adb reverse`.
   - The emulators had been stopped and the reverse mappings were gone.
   - The same thing happens in production during a backend outage or a timeout.
2. **The app reported every failure to reach Firebase as "no internet".** This affected:
   - Auth: `auth/network-request-failed`;
   - Firestore: `unavailable` and `deadline-exceeded`;
   - Functions: `functions/unavailable`;
   - plain fetch failures.

   They were all mapped to "check your internet" wording, in:
   - the full-screen unavailable state;
   - auth errors;
   - email verification;
   - `/auth/action`;
   - the Admin lock screen and backend gate;
   - chat loading;
   - change-email.

   **Nothing compared the failure with the device's actual network state.**

**Found while diagnosing — the native splash safety net never ran:**
- Logcat showed `"SplashScreen.then()" is not implemented on android` and `"App.then()" is not implemented`.
- Cause: a Capacitor plugin proxy was used as the resolved value of a promise. Promise resolution reads `.then` on it, and Capacitor treats that as a native method call.
- The Admin push client had the same bug.

## 2. Fix and recovery tests

### The fix

**Classification (`src/net/connectivity.js`).** A failure is first checked to be a real network failure. Then:
- device offline (`navigator.onLine === false`) → *"You're offline. Check your internet connection and try again."*
- device online → *"Campinity is temporarily unavailable. Please try again."*
- any other error (wrong password, permission denied, a Functions error with a reason) → never relabelled as connectivity.

**Applied in:**
- auth error messages;
- email verification (new `unavailable` result);
- `/auth/action` (new `unavailable` state);
- the full-screen unavailable state (its copy updates live on `online`/`offline` and carries `data-reason`);
- the Admin lock screen and backend gate, and the Admin sign-in message;
- chat loading;
- change-email.

**Automatic recovery, bounded:**
- retries immediately on the `online` event;
- otherwise backs off 15 s → 30 s → 60 s (cap);
- the attempt count survives the page reload a retry does, and resets after 2 quiet minutes;
- no retries while the device is offline;
- "Try again" is always available.

**No wrong redirects:** an unreachable profile is never treated as "no profile", so an onboarded user is never sent to campus verification. Presence writes still wait for the profile (Android testing fix, unchanged).

**No duplicate submissions:** `useAuthForm` now has a synchronous in-flight lock. Before, two taps in the same frame both passed the state-based guard.

**Plugin proxies:**
- `splashSafetyNet.js` and `adminPushClient.js` now resolve `{ plugin }` / `{ Push }` instead of the proxy itself.
- The test mocks now behave like real Capacitor proxies (a `then` that throws).

### Recovery tests on the Galaxy A15 (emulator APK)

| Scenario | How | Result |
|---|---|---|
| Cold start, device online, backend unreachable | `adb reverse` removed, app force-stopped and launched | **PASS.** "Campinity is temporarily unavailable" (`data-reason="unavailable"`); no "check your internet"; stayed on `/`, not campus verification |
| Backend comes back | Reverse mappings restored, no tap | **PASS.** Recovered on its own in ~7 s → `/home` |
| Login while the backend is down | Reverse removed, tapped "Log in" | **PASS.** "Campinity is temporarily unavailable. Please try again."; no offline pill |
| Device offline | WebView network emulation offline (`navigator.onLine` false) | **PASS.** Offline pill shown; login says "check your internet connection" |
| Back online | Emulation off | **PASS.** Pill disappears |
| Double/triple tap on a slow request | Three clicks on "Log in" | **PASS.** One `signInWithPassword` request |
| Warm start | Home → relaunch | **PASS.** `/home` in ~2.7 s, no splash window |
| Splash plugin errors | Logcat after a cold start | **PASS.** No `.then()` "not implemented" errors |
| Emulator stopped and restarted | Emulators were stopped before the session and restarted mid-test | **PASS.** Same as rows 1–2 |

**Limitations — honest notes:**
- **Real airplane mode and Wi-Fi/mobile-data switching were not toggled.** The phone is driven over *wireless* ADB, and turning off the radio would cut the test link. The offline cases were checked with WebView network emulation, which sets `navigator.onLine` the same way. The `online`/`offline` handling is also covered by unit tests. **A manual airplane-mode check on the phone is recommended.**
- **"Delayed backend" (slow but answering)** is covered by the unit test for the bounded backoff, not by a throttled network on the device.

## 3. Mobile design changes (Login and Sign up)

**Scope:**
- Phones only: `(max-width: 767px)`, exported as `AUTH_MOBILE_QUERY`.
- **Opt-in per page:** `<AuthLayout mobileVariant="login" | "signup">`.
- Other auth screens (forgot password, verify email, onboarding) keep their existing layout.

**Layout:**
- **`MobileShell`** in `src/auth/components/AuthLayout.jsx`:
  - a brand header: logo, website theme switch (web only), the Campinity mascot (`CampusBuddy`: *welcome* on Login, *happy* on Sign up), the tagline, and an offline pill when the device has no network;
  - then a rounded **form sheet** with the eyebrow, title, subtitle, the page's form, footer and legal line.
- **`src/auth/auth-mobile.css`:**
  - every rule is scoped to `.au-m` and to the phone breakpoint;
  - safe-area insets;
  - 52–54 px fields and buttons, 44 px checkbox row;
  - a smaller header for very small phones (< 360 px) and short screens or keyboard up (height ≤ 560 px).

**Unchanged — the same page components run in both layouts:**
- Login: email/password, show/hide password, Remember me, Forgot password, Google (web) or the "set a password" note (Android app, existing rule), verification notices, network errors, the sign-up link.
- Sign up: name/email/password/confirm, the strength meter, existing validation, Google (web), and the consent line with Terms, Privacy Policy and Community guidelines links.
- Firebase Auth, account switching, device ownership, the Google account-switch confirmation and email verification are unchanged. Only the frame differs.
- **Consent:** sign-up still records consent through the existing statement ("By creating an account you agree to…"). No checkbox was added, because that would change the approved desktop flow; see §10.

**On-device results:**
- Login and Sign up use the mobile layout at 384 px, with no horizontal scroll.
- All controls present; the password toggle works.
- A new emulator account went through Sign up → `/verify-email` (flow unchanged).
- Sign-out and sign-in work; the phone was left signed in as the test user it started with.

## 4. Desktop preservation

**Method:** a deterministic layout fingerprint of `/login` and `/signup`:
- the bounding box and key computed styles of every element in the auth frame;
- captured in headless Chrome at 1440, 1280, 1024 and 768 px, light and dark;
- captured **before** any change (two baselines, identical to each other) and **after**.

**Result: `IDENTICAL`** in all 16 desktop and tablet states. Only the phone widths (412 and 360 px) changed, as intended.

**Code:**
- The desktop `Shell` markup and `auth.css` are untouched.
- `Shell` now calls the shared `useThemeAndTitle` hook: the same hooks, in the same order, as before.

## 5. Privacy correction

| Where | Change |
|---|---|
| `src/legal/policies.js` → "How we use information" | "automatically checking profile photos of not-yet-verified users" → "reviewing every new profile photo and campus avatar by hand: a Campinity Admin approves or rejects it before it appears on your profile" |
| `src/legal/policies.js` → "Service providers" | OpenAI removed |
| `src/legal/policies.js` → retention | "Photos that fail the automatic safety check: deleted after 7 days" → never-submitted uploads deleted after 7 days; rejected or withdrawn photos deleted at the decision |
| `docs/PRIVACY_POLICY_DRAFT.md` §4, §5, §6 | The same corrections. §6 flags a **[DECISION]**: photo-review records have no automatic deletion today |
| `docs/TERMS_LAUNCH_BLOCKERS.md` | The "inconsistency" section now records the correction |

**Basis for the new text:**
- The statements match `photoReview.js`: every new photo goes through manual review, verified students included.
- They also match `retentionCleanup.js`: a 7-day sweep of the upload area.
- **No new privacy promises.** The Terms placeholders are untouched and the Terms stay marked as a draft.

**Regression test:** `tests/terms-page.test.jsx` fails if "OpenAI" or an automatic check reappears.

## 6. Automated test results

| Suite | Result |
|---|---|
| Unit / UI (vitest, 46 files) | **641 / 641 passed** |
| Firestore rules + Functions (emulator) | **714 / 714 passed** |
| Storage rules (emulator) | **33 / 33 passed** |
| Web production build (`vite build`) | **OK** (the chunk-size warning was already there) |
| Admin production build | **OK** |
| Android debug builds (main and Admin) | **OK** (JDK 21) |

**Tests added or updated:**
- **New:**
  - `tests/connectivity.test.jsx` (6) — classification, live screen copy, bounded backoff, double submit;
  - `tests/mobile-auth.test.jsx` (12) — phone and desktop layouts, every control, validation, unavailable vs offline, Android app, other screens not opted in.
- **Changed:**
  - the splash safety-net test and the Admin push mocks now use Capacitor-like proxies;
  - three older tests asserted the old wrong behavior ("No connection" / "You're offline" while online). They now check both cases;
  - the existing auth, account-switching, Google-confirmation and email-verification suites all pass.

**Notes:**
- In one full run, `admin-control-ui.test.jsx` (unchanged) hit the default 5 s timeout under load. It passed alone and in the next full run.
- The Storage tests were run while the device emulators were stopped, to avoid the shared-folder conflict found earlier.

## 7. Android build and install results

| App | Build | Installed? |
|---|---|---|
| Main, **emulator config** (local emulators via `adb reverse`) | debug, from the committed source | **Yes, in place** (`adb install -r`). `firstInstallTime` unchanged (2026-10-23), so app data was kept. No uninstall, no data cleared |
| Admin, **production config** | debug | **No, built only.** The installed Admin app still has its enrollment and session (last updated 2026-11-27 23:10, unchanged). Installing would point the new Admin code at a production backend without the new functions. Install after deployment |

**Device regression results (Galaxy A15):**

| Check | Result |
|---|---|
| Login, Sign up, network recovery | See §2 and §3 |
| Fixed-frame cropper (final build) | **PASS** — opens; dragging to every edge keeps the frame covered |
| Splash | **PASS** — signed-in cold start reaches `/home` in ~1.5 s with no splash; warm start returns to `/home` |
| Group error handling | **PASS** — a non-admin member sees no photo control and no raw `PERMISSION_DENIED` text; the group photo is unchanged |
| Phase 4B UI | **PASS** — the mascot shows on the new auth header and the unavailable screen. `/notifications`, `/profile` and `/messages` render with no raw Firebase error text and no uncaught console errors |

**Not checked on the device:** the test account has content everywhere, so the mascot empty states couldn't be reached there. They are covered by `tests/phase4b-motion.test.jsx`.

**Important:** the installed main APK is an **emulator build**. It only works while the local emulators run and the ADB reverse mappings for ports 9199, 8189, 9299 and 5101 are set up. Otherwise it correctly shows "Campinity is temporarily unavailable".

## 8. APK paths and package IDs

The APKs were written to the session scratchpad. They are build artifacts, not committed, and may be cleared by a reboot.

| APK | Package ID |
|---|---|
| `…\scratchpad\apks\campinity-main-emu-debug-20261128-1416.apk` | `com.campinity.app` (verified with `aapt2`) |
| `…\scratchpad\apks\campinity-admin-prod-debug-20261128-1418.apk` | `com.campinity.admin.debug` (verified with `aapt2`) |

Full folder: `C:\Users\Admin\AppData\Local\Temp\claude\3602a5bfe2966716\d9197d72-2178-4bdb-9e08-0773f6325fb2\scratchpad\apks\`

## 9. Commits and pushed branch

**Remote:** `origin` → `https://github.com/kabircodes-design/campinity.git`
**Branch:** `feature/premium-website`
- new on the remote, created by a normal push;
- no force push, no history rewritten;
- nothing pushed to `main`, nothing merged.

| Commit | Contents |
|---|---|
| `98ad32a` | feat(backend): manual photo review, Admin push, Phase 4A security rules (+ rules, Storage and Functions tests) |
| `ef0a1ed` | feat(admin): Admin push notifications and profile-photo review queue |
| `953e1f5` | fix(auth): truthful connectivity errors; dedicated mobile Login and Sign up |
| `a00be81` | feat(app): Phase 4A/4B client, fixed-frame cropper, Terms, device fixes |
| `28dd663` | docs: Phase 4A/4B, Android device test, pre-deployment and legal drafts |
| *(this report)* | docs: the report itself, pushed as the next commit on the same branch |

**Verification:** after the push, `git ls-remote origin feature/premium-website` returned `28dd663418a237f5698c241b7c7f93c98368da8f`, equal to local `HEAD`. The push also carried 62 older local commits from earlier phases that had never been pushed (67 new commits in total).

**Pre-push review:**
- every modified and untracked file was reviewed;
- the whole range was scanned for keys and private keys: only documentation placeholders (`storePassword=…`) were found;
- no `.env`, keystore, credentials, APK, log or build output was committed;
- `google-services.json` was already tracked and is unchanged;
- the device serial in `ANDROID_DEVICE_TEST_REPORT.md` was removed before committing.

## 10. Remaining blockers

1. **Production deployment.** Not done; see §11. The new app code depends on the new functions and rules.
2. **Legal:**
   - Terms placeholders: operator, address, contact email, grievance officer, minimum age, governing law, courts, appeals, notice period, effective date (`TERMS_LAUNCH_BLOCKERS.md`);
   - a lawyer's review of the Terms and the Privacy Policy;
   - a retention decision for photo-review records and verification documents;
   - whether to record which Terms version each user accepted (schema and rules change).
3. **Admin app in production:** register it in production Firebase and add its `google-services.json` before Admin push can work.
4. **Manual checks still recommended:**
   - real airplane-mode and Wi-Fi/mobile-data switching on the phone;
   - a production smoke test after deployment.
5. **Data:**
   - the private-community backfill (dry run first);
   - review of the read-only gamification recount report; any correction is a separate approval.
6. **CSP** stays report-only until the preview has run for a while.

## 11. Deployment checklist (prepared only; each step needs separate approval)

1. **Firestore indexes** — wait for every index to show *Enabled*.
2. **Functions, before the rules:**
   - Phase 4A: photo review, gamification triggers, private media, mention filtering, group and Radar callables;
   - Admin push: `adminRegisterPushDevice`, `adminUnregisterPushDevice`, `adminPushOn*`, updated `notifyOnBrandApplication` and `adminRevokeDevice`;
   - `moderateProfilePhoto` now needs **no** `OPENAI_API_KEY`.
3. **Private-community backfill** — dry run, then `--execute --confirm` only with approval.
4. **Firestore rules.**
5. **Web** (Vercel, including `vercel.json` headers), then a **production-config main APK** and the **Admin app** built from the same commit. Register the Admin app in Firebase first; the Admin unlocks once to register for push.
6. **Storage rules** and `onPrivateMediaFinalized`, after testers have the new builds.
7. **Gamification recount** — review the read-only report; any write is a separate approval.
8. **CSP** — enforce only after the report-only soak.
9. **Production smoke test** on the A15: login, signup, verification, photo review, Admin push, offline vs unavailable copy.

**Stopping here, as instructed. Waiting for separate approval before any production deployment.**
