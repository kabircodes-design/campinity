# Admin security audit — Phase 2

**Branch:** `release/phase2-launch-readiness` (from `9430b99`). **Nothing is deployed.** Every production step needs the owner's separate approval.

**Status legend:** ✅ complete and tested · 🟡 implemented, not yet tested · ⛔ blocked · 👤 needs an owner decision · 🍎 needs macOS/Xcode · 🚀 needs production approval

## 1. What production actually runs

A read-only inventory of project `campinity-app` (2026-12-01) shows **52 Cloud Functions**. They come from two different sources:

| Runtime | Count | Source | Includes |
|---|---|---|---|
| Node 22 | 39 | `feature/premium-website` (not the release branch) | **All** `admin*` functions, `radarNearby`, the device-bound login: `adminLogin` → `adminLoginFinish`, enrollment, devices |
| Node 20 | 13 | main / release lineage | `checkAdminStatus`, the legacy password and passcode functions, email verification, push, photo moderation |

Findings:

- **The Admin backend in production is device-bound** (`adminDevice.js` on the feature branch), not the password-only design in the release branch's `index.js`. The password-only `adminLogin` that the Phase 1 report flagged is **not deployed**.
- **Legacy endpoints are still deployed:**
  - `setAdminPassword` and `checkAdminPasswordExists` (Node 20). The latter still has a `TEMPORARY DEBUG` branch that returns internal error codes and messages to the browser.
  - `setAdminPasscode`, `checkAdminPasscodeExists` and `verifyAdminPasscode`: an old passcode system nothing uses, with no rate limit.
- **The release branch's `/admin` client** (`f138f7c` / `9430b99`) calls the password-only `adminLogin`. It cannot sign in to the deployed backend.
- **A full `firebase deploy --only functions` from the release lineage** would replace the device-bound Admin login with the password-only one and delete 13 production functions. **Never do that.** See `PRODUCTION_INFRASTRUCTURE_READINESS.md`.

## 2. Audit of the deployed design (device-bound)

| Area | Finding | Status after Phase 2 |
|---|---|---|
| Authentication | Firebase sign-in + scrypt admin password + enrolled device key (P-256) with a signature over a one-time server challenge | ✅ ported, tested |
| Authorization (who is admin) | **Gap:** any account that obtained an enrollment code and the password could enrol a device. There was no owner allowlist. | ✅ **fixed:** `platformAdmins/{uid}` is required at enrol start and finish, at login start and finish, and **on every privileged call** |
| Session creation | Server-stored; token stored only as a SHA-256 hash; bound to the uid and the device | ✅ |
| Expiry | 30 min idle, 8 h absolute, both server-enforced | ✅ tested |
| Revocation | Device revoke deletes its sessions immediately. Phase 2 adds: removing the account from `platformAdmins` ends its live session on the next call. | ✅ tested |
| Device binding | Every call carries `{ts, nonce, sig}` over the token hash, timestamp, nonce and body hash. Skew ±2 min; nonce single-use per session. | ✅ tested (forged, replayed, stale, tampered, cross-account) |
| Password validation | scrypt, salt, timing-safe compare. Phase 2: minimum 12 characters, atomic `create()` (can never overwrite), allowlisted accounts only. | ✅ |
| Rate limiting | Per uid: 5 failed steps in 15 min → 15 min lock. An enrollment code dies after 3 wrong passwords. The code is checked before the password, and the device before the password. | ✅ tested |
| Privileged functions | All 24 admin action functions call `requireValidAdminSession(sessionToken, request)` **before** any Firestore/Storage access (checked mechanically). | ✅ tested: 27 admin endpoints refuse a student |
| Firestore / Storage admin access | No rule grants `platformAdmins` (or any client) privileged access. The admin collections (`platformAdmins`, `adminSession`, `adminDevices`, `adminEnrollmentCodes`, `adminAuthChallenges`, `adminAuthAttempts`, audit log) fall to the catch-all `allow read, write: if false`. | ✅ (no rules change needed) |
| Legacy endpoints | Passcode functions are removed from the source. `checkAdminPasswordExists` / `setAdminPassword` now need the allowlist and return safe errors. The legacy pages `/verification-requests`, `/college-requests` and `/moderation` (client-side privileged writes that the rules always denied) are retired and redirect to `/admin`. | ✅ source · 🚀 deleting the 3 deployed passcode functions needs approval |
| Error leakage | The `DEBUG` branch is removed. Admin auth endpoints are wrapped: unexpected errors return a generic message (details only in the server log). No function returns `err.message` to the client (checked mechanically). | ✅ tested |
| Client-side flags | `useIsAdmin` / `checkAdminStatus` only choose which UI to show; they never authorize anything. `useIsAdmin`'s stale-state bug (`[]` deps) is fixed. | ✅ |
| Admin session in the browser | The session token is kept in `localStorage` until expiry (needed to survive reloads). It is useless without the device's non-extractable key. Same-origin XSS could use both, so XSS hygiene remains important. | 👤 accepted risk (documented) |
| Owner is the sole admin | Enforced server-side by `platformAdmins`, which only the owner's Google Cloud credentials can change | ✅ · 🚀 see setup below |

## 3. Changes in this branch

- `functions/functions/adminDevice.js`: ported from the deployed backend, plus the owner allowlist (`assertAllowlisted`, and in-transaction checks in `loginFinish`, `enrollFinish` and `requireValidAdminSession`).
- `functions/functions/index.js`:
  - The device-auth exports: `adminLogin`, `adminLoginFinish`, `adminLogout`, `adminGetCapabilities`, `adminEnrollDeviceStart`, `adminEnrollDeviceFinish`, `adminListDevices`, `adminRevokeDevice`, `adminCreateEnrollmentCode`.
  - Every admin action now passes the request (device proof).
  - The password-only session and the passcode functions are removed.
  - `setAdminPassword` and `checkAdminPasswordExists` are hardened.
  - Firestore types are imported modularly (same objects in production; works in the emulator).
  - `adminListVerificationRequests` is now **read-only** (it used to auto-approve on every listing) and falls back to the sign-up name/email.
- `functions/scripts/admin-device-owner.cjs`, `adminPasswordRotation.cjs`: owner-run scripts (Google Cloud credentials) to issue an enrollment code and rotate the password. Ported unchanged.
- Client: `src/admin/security/*`, `services/adminAuthService.js`, `services/adminCallable.js`, `hooks/useAdminSession.jsx`, `components/AdminLockScreen.jsx` (now with a "not authorized" state and a 12-character minimum), `pages/AdminDevicesPage.jsx` (list and revoke devices, approve a new one), `components/ui.jsx`, `navigation/overlayBackStack.js`, `net/connectivity.js`.

## 4. Tests (local emulators only)

| Suite | Result |
|---|---|
| `tests/emulator/admin-security.emulator.mjs`: real callables, real Auth tokens, real P-256 keys | **35/35** |
| Real `/admin` UI in a browser (setup → enrol with an owner-issued code → queue → private photo → approve → devices page → lock → wrong/right password; outsider sees "not authorized"; legacy route redirects; no Firebase traffic leaves localhost) | **16/16** |

The 35 checks cover:
- **Authorized:** owner → admin list.
- **Unauthorized:** a non-allowlisted account with a valid code, the correct password and a key is refused; a student is refused on all 27 admin endpoints; a signed-out caller is refused.
- **Session and proof misuse:** no proof, a proof from another key, a replay, a stale proof, the token used from another account, a body changed after signing.
- **Revoked:** an allowlist removal ends a live session and deletes it; a revoked device's session is refused; a revoked device can't sign in again.
- **Expired:** absolute and idle expiry.
- **Brute force:** 5 wrong passwords lock the account (even the right password is then refused); the enrollment code dies after 3; an unknown device is refused before the password.
- **Legacy:** the passcode functions return 404.
- **Error safety**, plus the two queue fixes.

## 5. Required configuration (no secret values here)

| Item | Where | Who |
|---|---|---|
| `platformAdmins/{ownerUid}` document (any content) | Firestore, written with the owner's Google Cloud credentials (console or Admin SDK). **Check it exists before deploying.** Without it the owner is locked out by design. | 👤 owner |
| Admin password | `adminSession/config` (scrypt hash). Already set in production. Rotation: `functions/scripts/adminPasswordRotation.cjs`. | 👤 owner |
| First device enrollment code | `node functions/scripts/admin-device-owner.cjs` with owner credentials | 👤 owner |
| Function secrets used elsewhere | `OPENAI_API_KEY`, `RESEND_API_KEY` (Secret Manager, already set). The emulator uses dummy values in a gitignored `.secret.local`. | — |

## 6. Rollout (each step needs approval) 🚀

1. Confirm `platformAdmins/{ownerUid}` exists (read-only check).
2. Deploy **only** the admin functions changed here, by name, to the same region and runtime:

   ```
   firebase deploy --project campinity-app --only functions:adminLogin,functions:adminLoginFinish,functions:adminLogout,functions:adminGetCapabilities,functions:adminEnrollDeviceStart,functions:adminEnrollDeviceFinish,functions:adminListDevices,functions:adminRevokeDevice,functions:adminCreateEnrollmentCode,functions:checkAdminPasswordExists,functions:setAdminPassword,functions:adminListVerificationRequests
   ```

   Note: this redeploys these from **Node 20** (the release `package.json`), replacing their current Node 22 builds. Owner decision: align the runtime first (recommended: Node 22, matching what production runs).
3. Then the remaining admin action functions (same command pattern), because each now requires the device proof. They already did in production (the feature-branch versions).
4. Delete the legacy passcode functions:

   ```
   firebase functions:delete setAdminPasscode checkAdminPasscodeExists verifyAdminPasscode --region us-central1 --project campinity-app
   ```

5. Smoke test from an enrolled device. Rollback: redeploy the previous functions from the feature branch commit that is deployed today.
