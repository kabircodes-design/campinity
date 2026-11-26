# Phase 3: scope and implementation plan

Approved decisions (from the Phase 2 review): **9** single active account + sign out first + hard reload; **10** no account switcher; **11** server-side push-token ownership; **12** Google `select_account`; **13** prioritise the switch fixes for the next release (no deploy); **14** phase order; plus P1-6 and the deployment checklist. Campinity Official is **out of scope** (Phase 5). Admin authentication is untouched.

## Scope

| # | Item | Files (planned) |
|---|---|---|
| 1 | **One sign-out function** `logOut({ to, notice })`, used by every sign-out path. In order it: (a) disables this device's push registration (native); (b) clears all account-scoped local and session storage (everything `campinity:*` / `campinity_*` **except** device-level keys: `appearanceMode`, `theme`, `themePack`, `siteTheme`, `deviceId`); (c) clears in-memory caches (private-media URLs); (d) `signOut(auth)`; (e) **hard reload** to `to` (default `/login`) with an optional `?notice=` instead of router state. | `src/firebase/accountService.js`, `src/auth/utils/accountLocalData.js`, `src/media/privateMedia.jsx` |
| 2 | **Every sign-out path uses it:** Settings logout (already), Security → Log out, Verify-email → "Use a different email", Change-email forced sign-out, account deletion (final sign-out). | `SecuritySettingsPage.jsx`, `VerifyEmailPage.jsx`, `ChangeEmailPage.jsx`, `accountService.deleteAccount`, `SettingsPage.jsx` |
| 3 | **Never switch accounts without signing out first.** If the login or signup page (or Google sign-in) is used while another account is still signed in (unverified or not onboarded), that account goes through the same cleanup and sign-out **before** the new sign-in. After the new account signs in, the app **hard-reloads** to its destination. | `LoginPage.jsx`, `SignupPage.jsx`, `auth/utils/googleAuth.js`, `accountService.js` |
| 4 | **UID-bound profile.** `useAuthUser` stores `{ uid, data }` and exposes `profile` only when it belongs to the signed-in UID. Any UID change clears it immediately, and the error/retry path can never keep the previous account's profile. | `src/auth/hooks/useAuthUser.js` |
| 5 | **Authenticated remount.** If the Firebase user changes directly from A to B in a running page (e.g. another browser tab signed in as B), hard-reload. The authenticated shell (`AppShell`) is also keyed on the UID. | `useAuthUser.js` or `AuthContext.jsx`, `App.jsx` |
| 6 | **Server-side push-token ownership.** A Firestore trigger on `users/{uid}/devices/{deviceId}`: when an enabled device record carries an FCM token, any **other** user's enabled record with the same token is disabled (`disabledReason: 'token-reassigned'`). Plus a collection-group index on `devices.fcmToken`. | new `functions/functions/deviceOwnership.js`, `functions/functions/index.js`, `firestore.indexes.json` |
| 7 | **Google account chooser:** `prompt: 'select_account'`. | `src/firebase/firebase.js` |
| 8 | **P1-6 Admin Marketplace race.** Each loader ignores responses that are no longer the latest request, and rows are cleared when the filter changes. | `src/admin/pages/AdminMarketplacePage.jsx` |
| 9 | **Deployment checklist update.** Branch name; full function list (12 from the audit + `createGroupChat`, `addGroupMembers`, the token trigger); index field override; Marketplace backfill; Phase 1 read-only data checks; rules/web/app coordination; production shipping of the account-switch fixes. | `docs/RELEASE_CHECKLIST.md` |

**Not in scope:**
- `admin-app/` (separate Android admin app with its own Admin session lifecycle; changing it would touch Admin authentication).
- Campinity Official.
- Every other P1 item.

## Order of work

1. Restart the local emulators, Vite and Chrome (they stopped with the previous session; emulator data is in memory, so the test accounts are reseeded).
2. **Reproduce first:** write regression tests that fail on the current code, and re-run the browser repros:
   - local data inheritance;
   - a device left enabled after a non-`logOut` sign-out, with the same token under two users;
   - stale profile on A→B with a listener error;
   - Google chooser parameter missing;
   - Admin list race;
   - each sign-out path not using `logOut`.
3. Implement items 1–8.
4. Re-run the regression tests (green) and the browser repros (fixed).
5. Run the full suites (unit, rules + Functions emulator, storage), the E2E driver and a build.
6. Update the deployment checklist (item 9).
7. Write the report `docs/PHASE_3_REPORT.md` listing every modified file and every test result.

## Tests to add

- **Unit (jsdom):**
  - `logOut` clears account-scoped keys, keeps device keys, disables the device (native), signs out, clears media URLs and reloads to the target;
  - every sign-out path calls `logOut`, plus a guard that no other file imports `signOut` from `firebase/auth`;
  - login and signup sign out an existing different session first, then hard-reload;
  - `useAuthUser` never exposes A's profile once the user is B, including when B's listener errors;
  - a direct A→B switch triggers a reload;
  - the Google provider has `prompt: select_account`;
  - Admin Marketplace: out-of-order responses never replace the current list.
- **Emulator (Firestore + real module):** token ownership. A's record is disabled when B registers the same token; B stays enabled; A's other devices and B's own other records are untouched; the notification engine no longer targets A's token; re-registration by A flips it back.
- **Browser (local emulators):** local-data inheritance after the fix; the Security-page logout disables nothing on web but the **server trigger** disables A's duplicate token when B registers; hard reload observed (window marker gone); the Admin race repro.

## Risks

- A hard reload adds about a second after sign-out (intended).
- Login now signs out a half-signed-in session first (intended).
- The token trigger needs the collection-group index in production (added to the checklist), and is deployed with the other functions.
