# Campinity — Phase 3 report: account isolation, push-token ownership, Admin Marketplace race, deployment checklist

| | |
|---|---|
| **Date** | 26 November 2026 |
| **Workspace / branch** | `C:\Users\Admin\Campinity\campinity-ui-restore`, `feature/premium-website` (written on top of `7e2d5f8`). Nothing pushed, merged or deployed. No production access. The original `campinity` folder and `main` were not touched. **Since committed locally:** Phase 1 as `93f8edc`, Phase 3 as `1de0f4e`, and the Phase 3.5 hardening as `bd24be2` (§7). |
| **Superseded in part** | **Phase 3.5 (§7) replaces two things in this report:** the Google sign-in exception (§3.2 and §6) and the original push-token trigger behaviour (§3.4). |
| **Plan** | `docs/PHASE_3_PLAN.md` (written before implementation) |
| **Approved decisions implemented** | **9** single active account (sign out first + hard reload); **10** no account switcher; **11** server-side push-token ownership; **12** Google `select_account`; **13** fixes prepared for the next release (no deploy); plus **P1-6** and the deployment checklist. |
| **Not touched** | Campinity Official (Phase 5); Admin authentication / device-bound sessions; `admin-app/` (separate Admin Android app with its own Admin session lifecycle); Firestore and Storage **rules**; all other P1/P2 items. |
| **Environment note** | The local emulators, Vite and Chrome had stopped when the previous session ended, which also wiped the in-memory emulator data. I restarted them and reseeded the test accounts with the existing seed scripts. Probe data created during tests was removed afterwards; no other emulator data was changed. |

---

## 1. Summary

| Item | Status |
|---|---|
| One centralised sign-out (`logOut` / `endSession`) used by **every** sign-out path, with a hard reload | **Done and verified** (unit, browser) |
| Never switch accounts without signing out first (login, signup) + hard reload | **Done and verified** (unit, browser) |
| UID-bound profile state; stale callbacks ignored; direct-switch reload; authenticated shell keyed by UID | **Done and verified** (unit, browser) |
| Server-side push-token ownership (`onDeviceTokenWritten` + collection-group index) | **Done and verified** (emulator test, live in browser + Functions emulator) |
| Google account chooser (`prompt: select_account`) | **Done and verified** (unit, live app) |
| P1-6 Admin Marketplace stale-response race | **Done and verified** (unit, real browser) |
| Deployment checklist (`docs/RELEASE_CHECKLIST.md`) | **Updated** |

---

## 2. Reproduction (before any change)

| Bug | How it was reproduced | Result before the fix |
|---|---|---|
| Account-scoped data carried to the next account | Browser (local emulators): Alice sets data → logs out → Bob logs in | Bob **inherited** Alice's `recentEmojis` and `notificationPromptDismissed` |
| Sign-out paths bypass the device release and don't reload | Browser: Alice registers a phone token → **Security → Log out of this device** | **No** hard reload; Alice's device record stayed **enabled** |
| Same push token under two accounts | Browser + Functions emulator: Bob signs in on the same "phone" and registers the same token | **Both** records enabled, so Alice's pushes would reach Bob's phone. Emulator test with the real notification engine: an Alice notification was sent to the shared token. |
| Stale profile on a direct A→B switch | Unit test (real `useAuthUser`, Firebase mocked) | While B was signed in, **A's profile stayed exposed**, including during B's listener retry; a late A callback **overwrote B's profile** |
| No reload on a direct switch (e.g. another tab) | Unit test | No reload |
| Login/signup with another account still signed in | Unit test (real `LoginPage`/`SignupPage`) | **No sign-out first**, in-app navigation |
| Google account chooser | Unit test | `prompt` missing |
| P1-6 Admin race | Unit test (out-of-order responses) + real browser (audit) | Stale brand list shown under Student sellers; stale "submitted" list replaced "All" |

New regression tests on the unfixed code: **18 failed / 5 passed** (unit, 23 tests), **4 failed / 1 passed** (emulator). The passes are the controls, and the emulator "reproduction" test, which demonstrates the leak.

---

## 3. Changes, by item

### 3.1 One sign-out path (`src/firebase/accountService.js`)
- **`endSession()`**, in order:
  1. releases this device's push registration (native, best effort, before sign-out, since the rule is owner-only);
  2. `clearAccountLocalData()`;
  3. `clearPrivateMediaCache()`;
  4. `signOut(auth)`.

  It doesn't navigate.
- **`logOut({ to = '/login', notice })`** = `endSession()` + **hard reload** (`window.location.replace`). The `notice` travels as `?notice=…` because a reload loses router state.
- `hardNavigate()` lives in `src/auth/utils/hardNavigate.js` and is re-exported.

**Every sign-out path now uses it:**

| Path | File |
|---|---|
| Settings → Log out | `src/pages/SettingsPage.jsx`, `logOut()`. The existing call now also reloads. |
| Security → Log out of this device | `src/pages/SecuritySettingsPage.jsx`, `logOut()` |
| Verify email → Use a different email | `src/auth/pages/VerifyEmailPage.jsx`, `logOut({ to: '/signup' })` |
| Forced sign-out after an email change | `src/pages/ChangeEmailPage.jsx`, `logOut({ to: '/login', notice: 'email-verified' })`. `LoginPage` reads `?notice=email-verified`. |
| Account deletion | `accountService.deleteAccount` → `endSession()`; `src/pages/DeleteAccountPage.jsx` → `hardNavigate('/login')` |

A guard test asserts that no file except `accountService.js` calls Firebase `signOut(auth)`.

**Account-scoped storage** (`src/auth/utils/accountLocalData.js`): changed from a list of account keys to an **allow-list of device-level keys**. Only `appearanceMode`, `theme`, `themePack`, `siteTheme` and `deviceId` survive; every other `campinity:*` / `campinity_*` key, including future ones, is cleared on sign-out and on an account change. **Behaviour change:** `recentEmojis`, `notificationPromptDismissed` and `profileGridLayout` are now treated as personal and cleared. One existing test expectation was updated accordingly.

### 3.2 Sign out first, then switch (`LoginPage.jsx`, `SignupPage.jsx`)
- **Login:** if an account is still signed in (the page is shown to unverified or mid-onboarding accounts) and the entered email is different, `endSession()` runs **before** sign-in, and the app lands with `hardNavigate`. Same email or nobody signed in: unchanged in-app navigation.
- **Signup:** a new account is always a different account. If anyone is signed in, `endSession()` runs first, then `hardNavigate('/verify-email')`. On that path the verify page starts in its default state, offering to (re)send, because router state doesn't survive a reload.
- **Google sign-in (superseded by Phase 3.5, §7: Google now asks to sign out first):** not changed to sign out first. An awaited sign-out before the popup would break the browser's user-gesture popup rule. A Google sign-in that switches accounts is covered instead by the direct-switch reload (§3.3), the account-data clearing on UID change, and the server token ownership (§3.4).

### 3.3 UID-bound profile and remount (`src/auth/hooks/useAuthUser.js`, `src/App.jsx`)
- The profile is stored as `{ uid, data }` and exposed only when `uid === user.uid`. It's cleared immediately on any UID change.
- The error/retry path can no longer keep the previous account's profile.
- Snapshot callbacks from a superseded listener (previous account or old retry) are ignored by generation.
- **Direct switch in a running page** (a non-null UID replaced by a different non-null UID, e.g. another tab signed in as someone else): `hardNavigate('/home')`. `/home` routes any auth state to the right screen.
- **`AccountScopedShell`** in `App.jsx` keys `AppShell` (and every page nested in it) on the signed-in UID, as defence in depth.

### 3.4 Server-side push-token ownership
- **New `functions/functions/deviceOwnership.js`**, exported as Firestore trigger **`onDeviceTokenWritten`** on `users/{uid}/devices/{deviceId}` (`functions/functions/index.js`).
  - On every write of an **enabled** record that carries an `fcmToken`, every **other** user's enabled record with the same token is set to `enabled: false, disabledReason: 'token-reassigned'`.
  - *Superseded by Phase 3.5 (§7):* this original version trusted the event snapshot, so late, duplicate or concurrent events could disable the current owner. The trigger now re-reads current state in a transaction, and only the most recent registration disables older ones.
  - It runs on every registration (the app re-registers on each start), so duplicates left over from before deployment are cleaned up too.
  - If the earlier account signs in again, it takes the token back the same way.
- **`firestore.indexes.json`:** field override for `devices.fcmToken` with a **collection-group** ascending index (the trigger's query), keeping the default collection-scope indexes.

### 3.5 Google account chooser (`src/firebase/firebase.js`)
`googleProvider.setCustomParameters({ prompt: 'select_account' })`.

### 3.6 P1-6 Admin Marketplace race (`src/admin/pages/AdminMarketplacePage.jsx`)
- **`useLatestRequest()`:** each load takes a ticket, and a response whose ticket is no longer current is dropped.
- Applied to all five loaders: Listings, application drawer, Brand applications, Sellers, History.
- The Applications and Sellers lists are cleared when a new filter starts loading, so the old list's buttons can't be used meanwhile.

### 3.7 Deployment checklist (`docs/RELEASE_CHECKLIST.md`)
- **Branch and status:** now `feature/premium-website`; notes that the changes are uncommitted and that **production (`main`) lacks the account-switch fixes**.
- **New §1.4, read-only production data checks:**
  - malformed follow records;
  - "direct" chats with ≠ 2 participants;
  - duplicate push tokens across users;
  - the Marketplace backfill dry run.
- **§3.2 indexes:** the 26 Marketplace indexes and the `devices.fcmToken` collection-group index.
- **§3.3 functions list regenerated and cross-checked against the exports: 96 functions.** It adds the 11 Marketplace and story-reaction functions, `createGroupChat`, `addGroupMembers` (they must be live **before** the rules) and `onDeviceTokenWritten`.
  - The three dormant email-verification functions are moved to "deliberately not deployed" (audit P2-10).
  - `getTurnCredentials` and `onPrivateMediaFinalized` stay excluded, as before.
- **New §3.3b:** the Marketplace backfill (after functions, before rules).
- **§3.4:** the Phase 1 rule changes and the **old-client incompatibility**.
- **§3.5:** the web ships the account-isolation fixes; rebuild Android from the same commit.
- **§4.8–4.10:** device verification steps for account isolation, plus groups and Marketplace.
- **§6:** rollback rows for the new functions and the backfill.

---

## 4. Files

### Modified by Phase 3

| File | Change |
|---|---|
| `src/firebase/accountService.js` | `endSession()`, `logOut({ to, notice })`, re-export `hardNavigate`; deletion ends via `endSession()` |
| `src/auth/utils/accountLocalData.js` | Device-level allow-list; clears all other app keys |
| `src/auth/hooks/useAuthUser.js` | UID-bound profile, generation guard, direct-switch reload |
| `src/App.jsx` | `AccountScopedShell` (AppShell keyed on UID) |
| `src/auth/pages/LoginPage.jsx` | Sign out a different signed-in account first; hard navigation on switch; `?notice=email-verified` |
| `src/auth/pages/SignupPage.jsx` | Sign out first if signed in; hard navigation on switch |
| `src/auth/pages/VerifyEmailPage.jsx` | "Use a different email" → `logOut({ to: '/signup' })` |
| `src/pages/SecuritySettingsPage.jsx` | Log out → `logOut()` |
| `src/pages/ChangeEmailPage.jsx` | Forced sign-out → `logOut({ to: '/login', notice: 'email-verified' })` |
| `src/pages/DeleteAccountPage.jsx` | `hardNavigate('/login')` after deletion |
| `src/media/privateMedia.jsx` | `clearPrivateMediaCache()` |
| `src/firebase/firebase.js` | Google `select_account` |
| `src/admin/pages/AdminMarketplacePage.jsx` | `useLatestRequest()` on all loaders; rows cleared on filter change |
| `functions/functions/index.js` | Export `onDeviceTokenWritten` (also contains the Phase 1 group-chat exports) |
| `firestore.indexes.json` | `devices.fcmToken` collection-group field override |
| `docs/RELEASE_CHECKLIST.md` | §3.7 above |
| `tests/account-local-data.test.jsx` | `recentEmojis` now expected cleared (behaviour change) |
| `tests/email-verification-ui.test.jsx` | "Use a different email" now expects sign-out + full page load to `/signup` |
| `tests/settings-notices-ui.test.jsx` | Security logout and change-email forced sign-out now expect sign-out + full page load |
| `tests/functions-node22.test.jsx` | + `onDeviceTokenWritten` (Firestore event triggers 28 → 29) |

### New in Phase 3

| File | Purpose |
|---|---|
| `functions/functions/deviceOwnership.js` | Token ownership logic |
| `src/auth/utils/hardNavigate.js` | Full page load helper |
| `tests/phase3-signout.test.jsx` | 14 tests: `logOut`, every path, guard, login/signup switch, Google |
| `tests/phase3-auth-user.test.jsx` | 5 tests: UID-bound profile, stale callbacks, direct-switch reload |
| `tests/phase3-admin-marketplace-race.test.jsx` | 4 tests: out-of-order responses, rows cleared |
| `tests/rules/phase3-device-ownership.emulator.test.mjs` | 5 tests: Firestore emulator + real modules (engine with fake FCM) |
| `docs/PHASE_3_PLAN.md`, `docs/PHASE_3_REPORT.md` | Plan and report |

(Still present from earlier phases, unchanged in Phase 3: the Phase 1 files and `docs/AUDIT_REPORT_2026-11-26.md`, `docs/PHASE_1_SECURITY_FIX_REPORT.md`, `docs/PHASE_2_INVESTIGATION_REPORT.md`.)

---

## 5. Test results (all local)

| Suite | Kind | Result |
|---|---|---|
| New Phase 3 unit tests, **before the fix** | Automated (jsdom, real modules, Firebase mocked) | 18 failed / 5 passed (bugs reproduced; controls green) |
| New Phase 3 unit tests, **after** | Automated | **23 / 23 passed** (14 sign-out, 5 auth-user, 4 Admin race). *Corrected: the first version of this report said 24 / 24, with 15 sign-out tests. The committed files contain 23, which matches the 18 + 5 before the fix.* |
| Device-ownership emulator test, before / after | Firestore emulator + real `deviceOwnership.js` + real notification engine (fake FCM) | 4 failed / 1 passed → **5 / 5 passed** |
| **Full unit suite** | Automated | **31 files, 437 / 437 passed**. Three existing tests were updated for the intended behaviour change (full page load instead of in-app navigation), plus one expectation for `recentEmojis`. |
| **Full Firestore rules + Functions emulator suite** | Emulator | **24 files, 543 / 543 passed** (538 + 5 new) |
| Storage rules suite | Emulator | **30 / 30 passed** |
| Live device switch (`scratchpad/phase3/device-switch.mjs`, a session-local harness, not in the repository), **before** | Real app page + e2e emulators + real Functions trigger | No reload; Alice's device enabled; after Bob registered the same token, **both enabled**; Bob inherited emojis and prompt state |
| Live device switch, **after** | Same | Security logout **hard-reloaded**; after Bob registered the token, Alice's record **`enabled: false (token-reassigned)`**, Bob's enabled; Bob inherited **nothing** |
| Account-switch timelines (Phase 2 harness, after) | Real browser | Logout → login: `logOut` hard-reloaded, 0 stale samples; direct switch: 0 stale samples |
| Google chooser in the running app | Real browser | `googleProvider` parameters = `{"prompt":"select_account"}` |
| Admin Marketplace race (audit harness), after | Real browser + emulator Admin session | Rapid Brand stores → Student sellers switch now shows **Alice Mehta** (before: the brand *Chai Collective*) |
| Admin panel review (`tests/e2e/admin-review.mjs`) + Admin Marketplace walkthrough | Real browser | **19 / 19** and **9 / 9** |
| E2E driver (`tests/e2e/driver.mjs`: login, identity, chat, media, story, storyview, radar, notifications) | Real browser + emulators | First run 35/38. The 3 media/story checks failed because the Storage emulator's temp folder had been deleted (the Storage-suite emulator cleans the shared `…\Temp\firebase\storage\blobs` on exit; uploads failed with `ENOENT`). After recreating the folder, the affected flows passed **15/15**, so **all 38 checks pass**. |
| Production builds | Automated | Web **pass**; admin app **pass** |
| Real Android device, real FCM, production | — | **Not tested** (not available/permitted). The token-ownership behaviour on a real phone is the §4.8 production verification step in the checklist. |

---

## 6. Behaviour changes and remaining limitations

**Behaviour changes:**
- Every sign-out now ends with a **full page reload** to the login (or signup) page, so it takes about a second.
- Logging in or signing up while another account is half signed in (unverified or mid-onboarding) **signs that account out first**. If the new sign-in then fails (e.g. wrong password), the previous account stays signed out.
- After a sign-up that replaced another session, the verify-email page starts in its default state (offers to send or resend) instead of showing "email sent".
- **Recent emojis, the notification-prompt choice and the profile grid layout** no longer carry over between accounts on the same device.
- The Admin Marketplace lists show a loading skeleton, rather than the previous filter's rows, while a new filter loads.

**Limitations and risks:**
- **On the web, `endSession()` doesn't touch push records,** because web devices never register for push. Releasing on Android depends on the device being online at sign-out. That's why the **server trigger** is the guarantee: the phone loses the old account's pushes as soon as the new account registers.
- *(Resolved in Phase 3.5, §7.)* **Google sign-in with a different account doesn't sign out first** (it would break the popup). It's covered by the direct-switch reload, the UID-change data clearing and server token ownership. The account chooser now makes the choice explicit.
- **`onDeviceTokenWritten` needs the new collection-group index in production** (checklist §3.2). Without it the trigger's query fails and the protection is inactive. It's also untested against **real FCM** and a **real Android device**.
- **Account deletion of a native device:** the device record is deleted by the server deletion. `endSession()`'s release step is then a no-op (errors are swallowed).
- **`admin-app/` keeps its own `signOut`** (out of scope: separate Admin app and session).
- **Old clients:** the current production web (`main`) and the 24 Nov APK don't have any of these client fixes until the new build ships. The server token trigger protects them as soon as it's deployed.
- Test-environment note: running the Storage-rules suite deletes the shared emulator blob folder that the E2E emulators use. Recreate it before E2E media tests.

**Not done (by instruction):** no commits, no deploys, no production access, no Campinity Official work, no Admin-auth changes, no other P1 items.

---

## 7. Phase 3.5 addendum: hardening (commit `bd24be2`)

The Phase 3 final audit found two weaknesses, and the owner approved fixing both. **This section supersedes the Google sign-in exception (§3.2, §6) and the original push-token trigger behaviour (§3.4).**

### 7.1 Google sign-in while another account is signed in

- **Before:** with an unverified or mid-onboarding account (A) still signed in on the login or signup page, "Continue with Google" opened Google's popup on top of that session. A was replaced without the app's sign-out cleanup, and the app navigated on in-app.
- **Now** (`src/auth/components/GoogleSwitchConfirm.jsx`, `LoginPage.jsx`, `SignupPage.jsx`):
  - If any account is signed in, Google is **not** opened. A confirmation shows instead: "Sign out to continue with Google", naming that account.
  - **Sign out and continue** runs the centralised `logOut` (device release, account-data cleanup, sign-out, full page load) back to the same page with `?notice=google-switch`. Nobody is signed in there, so the next tap opens Google with the account chooser (`prompt: select_account`).
  - **Cancel** changes nothing.
  - **A failed sign-out** shows an error, keeps the account signed in and never opens Google.
  - **Closing the popup** after the reload shows the existing error; nobody is signed in.
  - **Nobody signed in:** unchanged.
- **Why two taps:** browsers only allow the Google popup from a direct tap, so it can't open automatically after the reload.

### 7.2 Push-token ownership under real event delivery

- **Before:** the trigger trusted the event snapshot. Firestore events are at-least-once and unordered, so:
  - a late or retried event from the previous account could disable the **current** owner;
  - two events processed together could disable **both** accounts;
  - a stale event could act on a record that had already been released.
- **Now** (`functions/functions/deviceOwnership.js`; same function, index and wiring): one transaction does three things.
  1. Re-reads the triggering record. If it has been released or deleted, or now has another token, the event is stale and nothing happens.
  2. Re-reads every record with that token. If another account registered **more recently** (Firestore's server-assigned `updateTime`, document path as tie-break), nothing happens.
  3. Otherwise disables the other accounts' older enabled records, each verified in the same transaction.
- **Result:** late, duplicate, concurrent and reordered events converge on one owner, the most recent registration. A token reassigned since the event is never disabled. Failures are logged and retried.

### 7.3 Tests

| Suite | Before the fix | After |
|---|---|---|
| `tests/phase3_5-google-switch.test.jsx` (13 tests, login and signup pages) | 10 failed / 3 passed (the 3 are controls) | **13 / 13** |
| `tests/rules/phase3_5-device-ownership-races.emulator.test.mjs` (8 tests) + the 5 Phase 3 ownership tests | 6 failed / 7 passed | **13 / 13**, three consecutive runs |
| Full unit suite | — | **450 / 450** (32 files) |
| Full rules + Functions emulator suite | — | **551 / 551** (25 files) |
| Web and admin production builds | — | **Pass** |

### 7.4 Remaining limitations

- **Two taps** are needed to switch to Google, and the confirmation also appears when the person means to choose the same account again (the app can't know before the popup).
- **Not tested with real Google, in Safari, or with the popup-blocked redirect fallback.** That fallback may fail in browsers that block third-party storage.
- **No live browser check of the confirmation panel.** It would have needed a new unverified account in the shared emulator.
- **The ordering assumption:** for an enabled device record, the last write is its latest registration, which is true today. A future feature that writes to enabled device records for another reason would affect which record counts as "most recent".
- **Not yet verified on real delivery:** real Eventarc delivery, production Firestore and real FCM on a device are untested (release checklist §4.8).
