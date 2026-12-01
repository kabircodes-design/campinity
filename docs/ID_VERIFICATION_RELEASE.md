# ID verification release — Phase 1 final candidate (`release/phase1-final-hardening`)

**Status:** final release candidate. **Not pushed, merged or deployed.** Every production step below needs the owner's separate approval.

**Base:** production `main` at `f138f7c`. This branch is the already-pushed candidate `release/id-verification-main` (`b5f4eb5`, unchanged) plus the Phase 1 hardening commits.

**Commits**, oldest first:

| Commit | What it does | Kind |
|---|---|---|
| `985977a` | Sync `firestore.rules` with the ruleset **deployed in production** (2026-11-15). Repository only: no behaviour change. | Rules file only |
| `7fe306d` | Unify college-ID verification. Fixes onboarding submissions that the review queue never showed, removes college-email verification, and hardens the rules (**not deployed**). | App + rules |
| `9b84e67` | Fix the cold-load routing race: route decisions wait for the server-confirmed profile. | App |
| `136efc7` | Migration script safety: skip verified users, duplicates, and files the review screen can't preview. | Owner-run script |
| `b5f4eb5` | Release notes, rules package and device test plan (original candidate). | Docs |
| `43df8ff` | **Fresh-login routing fix.** A pending user is now sent to Create Profile after login, Google sign-in or email verification (server-first profile read; the presence heartbeat waits for the confirmed profile). | App + tests |
| `7535640` | **"Take a photo"** (rear camera) next to the gallery, sharing one pipeline. **Damaged photos are refused** instead of uploaded. | App + tests |
| *(this file)* | Phase 1 final results: tests, Samsung A15, real Admin app on the emulators. | Docs |

**Not included** (separate branches): the legal pages, the consent foundation and its rule, `/auth/action`, the founder-identity wording and the ownership inventory.

`985977a` is included because deploying rules from production `main`'s old `firestore.rules` would **re-expose exact Radar coordinates**. That file was behind what production runs.

## 1. What changes for users

- **Onboarding** (`/campus-verification`) and the **in-app Verify page** (`/verify-college`) use one pipeline (`src/verification/`).
  - Photos only: JPG, PNG, WebP or HEIC, resized on the device to a JPEG under 5 MB.
  - Stored privately, one folder per user and per request.
  - Submission is confirmed only after both the upload and the review request succeed. There is a progress bar and a Cancel option.
  - No duplicates while an ID is pending. Already-verified users see "already verified".
- **College-email verification is removed.** Account email verification (sign-up, login, password reset) is unchanged.
- **After submitting at onboarding,** "Continue" no longer overwrites the status with "skipped".
- **Direct links and refreshes** no longer bounce people through onboarding (routing race fixed).
- **If the profile can't be loaded,** a "We couldn't load your account" / "You're offline" screen offers Try again and Log out, instead of a wrong redirect. It clears itself when the profile arrives.
- **Right after login** (email, Google, or "I've verified my email"), a user whose ID is pending goes to Create Profile — not back to the verification step. If the server can't be reached, the app waits on the offline/retry screen instead of guessing.
- **"Take a photo"** opens the rear camera directly (Android app and phone browsers); "Choose a photo of your ID" still opens the gallery. If the camera is closed or camera permission is denied, a calm note explains how to allow it or use the gallery.
- **A damaged photo** ("We couldn't open that photo — it may be damaged…") is refused before anything is uploaded.

## 2. Rules deployment package (needs separate approval)

**Files:** `firestore.rules` and `storage.rules` at this branch's tip.

**Exact difference from what production runs today.** Compared with the deployed rulesets, ignoring comment-only lines:

```diff
 # firestore.rules — match /verificationRequests/{requestId}
-      allow create: if isSignedIn() && request.resource.data.uid == request.auth.uid;
+      allow create: if isSignedIn() && request.resource.data.uid == request.auth.uid &&
+        request.resource.data.keys().hasOnly(['uid', 'collegeId', 'status', 'verificationMethod', 'documentPath', 'createdAt', 'reviewedAt', 'reviewedBy']) &&
+        request.resource.data.keys().hasAll(['uid', 'status', 'documentPath', 'createdAt']) &&
+        request.resource.data.status == 'pending' &&
+        request.resource.data.get('verificationMethod', 'college_id') == 'college_id' &&
+        request.resource.data.documentPath is string &&
+        request.resource.data.documentPath.matches('verificationDocuments/' + request.auth.uid + '/' + requestId + '/[^/]+') &&
+        request.resource.data.createdAt == request.time &&
+        request.resource.data.get('reviewedAt', null) == null &&
+        request.resource.data.get('reviewedBy', null) == null &&
+        (request.resource.data.get('collegeId', null) == null ||
+          (request.resource.data.collegeId is string && request.resource.data.collegeId.size() <= 128));

 # storage.rules — match /verificationDocuments/{uid}/{requestId}/{fileName}
-      allow read, write: if isOwner(uid);
+      allow read: if isOwner(uid);
+      allow create: if isOwner(uid) && resource == null &&
+        request.resource.size > 0 && request.resource.size < 6 * 1024 * 1024 &&
+        request.resource.contentType.matches('image/(jpeg|png|webp)');
+      allow update: if false;
+      allow delete: if isOwner(uid);
```

Every other rule is identical to production, checked line by line against the deployed rulesets. This is **purely a tightening**.

**What the rules guarantee** (emulator-tested, 25/25):
- Users can create a request only for themselves, pointing at their own folder, with server time.
- A request can't be created pre-approved, or with review fields filled in.
- Requests can't be changed by clients.
- ID photos must be images under 6 MB. They can't be overwritten, and can't be read or deleted by anyone but the owner. Admins read them through the Admin SDK.
- Users still can't set `verifiedCampus` on themselves (unchanged rule).

**Old app behaviour once these rules are live:**

| Client | Effect |
|---|---|
| Current production website (`f138f7c`): onboarding upload | **Rejected.** It writes the old shape, which the review queue never showed anyway. The old screen displays a permissions error. |
| Current production website: in-app `/verify-college` | Its request shape is **still accepted**. PDF uploads and photos of 6 MB or more are **rejected**; the review screen couldn't preview them anyway. |
| Android builds already installed (version not verified) | Same as the website build they were made from. |
| This release | Fully accepted. |

**Order:**
1. Deploy the website (new client).
2. Smoke-test.
3. Deploy the rules.

The new client also works under today's rules, so the website can go first safely.

**Command** (owner-run, after approval):

```
firebase deploy --only firestore:rules,storage --project campinity-app
```

**Rollback:** restore the previous rules and deploy them again with the same command:

```
git show 985977a:firestore.rules > firestore.rules
git show f138f7c:storage.rules > storage.rules
```

These match the deployed rulesets:
- `storage.rules` (2026-09-21) is byte-identical;
- `firestore.rules` (2026-11-15) has identical rules; only three comment lines were corrected (they said "not deployed").

**Indexes:** none needed. The client queries `verificationRequests` by `uid` only; the admin query is unchanged.

## 3. The stuck production request: recommendation

A read-only dry run on 2026-12-01 found:

- **1** legacy onboarding request: pending, submitted 2026-11-19, invisible to the review queue.
- Its user is **already verified**: a later in-app request from the same user was **approved**.
- Its file `studentIds/<uid>` exists, but is a **6.3 MB** JPEG, above the review screen's 6 MB preview limit.
- The updated script reports: *"user is ALREADY VERIFIED — skipped … 0 request(s) would be repaired."*

**Recommendation: do not run the migration, and do not ask this user to re-submit.** They are verified.

The leftover request is harmless:
- the queue can't see it;
- the new app doesn't block on it.

Optionally, with approval, close it as superseded later.

The original ID photo (`studentIds/<uid>`) is still stored. Its deletion falls under the pending 180-day verification-document retention decision.

## 4. Test results (2026-12-01, this branch)

All automated and device tests ran against **local Firebase emulators** (demo project `demo-campinity-e2e`). No production data, accounts or credentials were used. Network capture showed no request to any Firebase or Google Cloud backend; the only external hosts were Google Fonts and Google's public sign-in scripts.

**Automated**

| Suite | Result |
|---|---|
| Production build | Passes. No emulator wiring in the output. |
| Unit suite (scratch Vitest harness, includes feature-branch tests) | 135 passed, 22 failed. The 22 are tests for features not in this release; they fail identically on the original candidate and on production `main`. **0 regressions.** |
| Of which: login routing (`tests/login-routing.test.jsx`) | 17/17. 15 of these fail on the original candidate, as intended. |
| Of which: camera, gallery and damaged photo (`tests/id-camera-capture.test.jsx`) | 11/11. 7 fail on the original candidate. |
| Of which: routing race / ID verification | all pass |
| Firestore + Storage rules (emulator) | 25/25 |
| Migration script (emulator) | 9/9 |
| Browser: cold-load routing | 12/12 |
| Browser: ID verification flow | 27/27 |
| Browser: login routing matrix (pending, switch, not started, skipped, completed, offline, Google sign-in via the Auth emulator, email-verification continuation) | 14/14 |
| Browser: integration (queue logic, reject, resubmit, approve, account switching, Skip) | 16/16. The test that failed on the original candidate ("pending user lands on Create Profile") now passes. |
| Browser: full sign-up/login journey | 37/37 |
| **Real Admin app** (`/admin`) with the **Functions emulator** (Node 20) | 34/35 (see below) |

**Real Admin app on the emulators** (Auth, Firestore, Storage, Functions; Node 20; development-only wiring, not committed):
- PASS: first-time setup through the lock screen; session issued.
- PASS: only a hash and salt stored; reload re-locks; wrong password refused.
- PASS: queue opens and lists submissions; private photo preview; Approve; Reject with a reason.
- PASS: student sees approved, or rejected with the form back; re-submission returns to the queue.
- PASS: non-admin account and guessed password refused.
- PASS: admin calls without a session, or with a forged one, refused; the admin password can't be replaced once set.
- PASS: a student can't approve themselves (callable, own request, own profile flag, fake approved request — all denied) and can't read another student's photo.
- PASS: all Functions calls went to the local emulator.
- **FAIL, pre-existing, not in this release:** the legacy `platformAdmins` routes (`/verification-requests`, `/college-requests`, `/moderation`) deny real admins. `useIsAdmin`'s effect has `[]` dependencies, so it reads `auth.currentUser` once. The code is identical in production `main`; these routes aren't linked in the app; `/admin` is unaffected.

**Samsung Galaxy A15, real device** (emulator-config debug build of this branch; the previous app build was restored afterwards):

| Check | Result |
|---|---|
| Sign up, verify email, ID step shows gallery + **Take a photo** + Skip | PASS |
| **Direct camera capture:** "Take a photo" opens the Samsung rear camera with no picker; shutter, OK; preview + submit | PASS |
| Camera permission denied (Android dialog, "Don't allow") → calm note, no error, gallery usable | PASS (permission restored afterwards) |
| Gallery upload (system photo picker) | PASS |
| Large photo compression: 10.0 MB 4800×3600 → 2000×1500 JPEG, 0.88 MB | PASS |
| Invalid file: damaged .jpg from the picker → "may be damaged", nothing uploaded | PASS |
| Invalid file: PDF / GIF | The Android photo picker doesn't offer them. App-side rejection is covered by unit and browser tests. |
| Upload interruption: Storage unreachable → stalled (Cancel offered) → connection back → completed by itself (8.8 s), one request | PASS |
| Cancel: "Upload cancelled. Nothing was submitted.", no request; retry → one pending request | PASS |
| Pending state: "under review", Continue, no Skip, no form | PASS |
| Admin queue visibility (real Admin app, desktop) | PASS. During onboarding the request is listed as "Unknown user" (see known issues). |
| Actual Admin **rejection** → phone shows "previous ID wasn't approved" + form | PASS |
| Re-submission → back in the queue | PASS |
| Actual Admin **approval** → phone: "You're already verified", "Verified Campus Member", Home banner gone | PASS |
| Account switching: verified account → Log out → pending account with incomplete profile → **Create Profile** | PASS (the fixed issue, on the device) |
| Offline: backend unreachable at cold start → "We couldn't load your account"; offline → "You're offline / Waiting for connection…"; back → continues by itself | PASS |
| App restart (cold start) → the right page; splash dismissed | PASS |

**Known issues (not blockers; separate follow-ups):**
1. **"Unknown user" in the Admin queue** for IDs submitted during onboarding, before Create Profile. The deployed `adminListVerificationRequests` takes the name from the profile document, which has no name yet. The photo, uid and review all work. Fix needs a Functions change or saving the sign-up name; Functions are not deployed in this release.
2. **Camera photos stay in the app's private storage.** Capacitor's capture writes `Android/data/com.campinity.app/files/Pictures/JPEG_*.jpg` and doesn't delete it. It isn't in the gallery and is removed on uninstall. Follow-up: delete after upload.
3. **Admin access is password-only by design** (the "SIMPLIFIED ADMIN AUTH" block in `functions/functions/index.js`): no `platformAdmins` check and no login rate limit, and `checkAdminPasswordExists` still returns debug error details. Needs a separate, approved Functions change and deploy.
4. **Legacy `platformAdmins` routes deny real admins** (above). Pre-existing; small client fix (`useIsAdmin` dependencies).
5. **Test-environment note:** if the app's connection disappears silently mid-submit (seen only when adb's wireless tunnel dropped), the request is saved but the screen can stay on "Submitting for review…" until the app is reopened. A real network change raises Android connectivity events that the SDK reacts to; not reproduced outside the tunnel.

## 4a. Samsung Galaxy A15: manual checklist (for re-running, e.g. after deployment)

**Environment, choose one:**
- **A. Local, recommended before release.** A debug build of this branch on the A15, pointed at the local Firebase emulators (`adb reverse`). No production data is touched.
- **B. After an approved deployment.** Use the website in Chrome on the A15, or a debug APK with the production config, with a **dedicated test account**. These are **real production writes**: reject the test request in Admin afterwards.

**Prepare:**
- a clear photo of a college ID (or a stand-in card), under 5 MB, in the gallery;
- a large photo over 6 MB;
- a PDF;
- a GIF or screenshot of another type.

| # | Step | Expected |
|---|---|---|
| 1 | Create a new account, verify the email, and arrive at "Verify you're a real student". | Only the ID-photo option appears; no college-email field. "Skip for now — verify later in the app" is visible. |
| 2 | Tap the photo box and choose **Gallery / Files**, then the ID photo. | A preview thumbnail, the file name and size, and **Submit for review** becomes enabled. |
| 3 | Tap **Take a photo**. Take a photo of the ID and confirm. | The rear camera opens directly. The photo appears as the preview. Denying camera permission shows a calm note; the gallery still works. |
| 4 | Choose the **PDF**. | "Please upload a photo of your ID card, not a PDF." Submit stays disabled. |
| 5 | Choose the **GIF**, or another unsupported type. | "That file isn't a supported photo…" |
| 6 | Choose the **large (over 6 MB) photo** and submit. | It uploads; the phone resizes it first. Success as in step 8. |
| 7 | Submit, then switch on **Airplane mode** mid-upload, or tap **Cancel upload**. | Cancel shows "Upload cancelled. Nothing was submitted." A dropped connection shows "The connection dropped… Nothing was submitted". No request appears in Admin. |
| 8 | Back online, submit again. | The progress bar fills, then **"ID submitted for review"** with **Continue**. "Skip" is no longer shown. |
| 9 | Tap **Continue**. | Create Profile opens. |
| 10 | **Close the app completely** (swipe it away) and reopen it, or refresh the page. | It goes straight to Create Profile, **not** back to the verification step. No error screen. |
| 11 | Complete the profile, then go to Home → **Get Campus Verified / Verify**. | "Your ID is under review", with the submission date and no upload form. |
| 12 | Close and reopen during step 11. | Still "under review". No second upload is possible. |
| 13 | In **Admin → Verification**, find the request. | Listed at the top of the queue. The photo opens in the reviewer. |
| 14 | **Approve** it in Admin, then reopen Verify on the phone. | "You're already verified"; the badge shows on the profile. |
| 15 | Turn off the internet and fully reopen the app. | "You're offline", with "Waiting for connection…". Turn the internet back on: the app continues by itself to the right page. |
| 16 | Sign in with an **already verified** account and open Verify. | "You're already verified". No form. |
| 17 | Sign up again, verify the email, and **Skip for now**. | Create Profile opens, then Home. Verify is still available later from the app. |

**Reporting a failure.** Note the step number, what you saw (a screenshot or screen recording), the time, the network (Wi-Fi or mobile data), and the app or website version. For upload problems, also note the photo's size and type.

## 5. Approvals needed (each separate)

1. Push `release/phase1-final-hardening` to GitHub. A Vercel **preview** is built automatically. (`release/id-verification-main` at `b5f4eb5` is already pushed and stays unchanged.)
2. Fast-forward `main` to this branch's tip, which deploys the production website.
3. Deploy `firestore.rules` and `storage.rules` (section 2), after step 2 is smoke-tested.
4. Optional: close the stale legacy request (section 3).
5. Build and distribute an Android build containing this release (signing and Play Console are out of scope here).
