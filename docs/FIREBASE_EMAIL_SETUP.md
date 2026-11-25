# Campinity emails with Firebase's built-in sender: what you can change, and how

Campinity sends its account emails through **Firebase Authentication's built-in emails**:
- email verification (`sendEmailVerification`), see `EMAIL_VERIFICATION.md`;
- password reset (`sendPasswordResetEmail`).

Firebase sends them from its default sender. Nothing in this repository can restyle them, because the templates live in the Firebase Console. This page lists the Console changes, what each one does, and what isn't possible with this provider.

> None of these settings have been applied. Each one is a manual step in the Firebase Console, done by the project owner.

## What Firebase allows

| Template | Sender name | Subject | Reply-to | Message body | Action URL |
|---|---|---|---|---|---|
| Email address verification | ✅ | ✅ | ✅ | ❌ not editable | ✅ |
| Password reset | ✅ | ✅ | ✅ | ✅ editable (HTML) | ✅ (same setting) |

- **Verification body:** Firebase does not let you edit the body of the verification email ([Firebase Help: customize email templates](https://support.google.com/firebase/answer/7000714)). A fully branded verification email requires sending it yourself: generate the link with the Admin SDK and send it through a mail provider ([Firebase: generating email action links](https://firebase.google.com/docs/auth/admin/email-action-links)). That is the dormant Resend flow (`EMAIL_VERIFICATION.md`, "Later"), and it needs a verified sending domain.
- **Sender address:** changing it (not just the name) needs a custom domain verified in Firebase.
- **Link lifetime:** Firebase decides how long these links stay valid, and the app can't change it. Expired links are handled by the app: it shows "This link has expired" with a way to get a new one.

## 1. Email address verification template

Firebase Console → **Authentication → Templates → Email address verification → ✏️ Edit**:

- **Sender name:** `Campinity`
- **Subject:** `Verify your email for Campinity`
- **Reply-to:** leave empty, unless Campinity has a monitored support address. That address is `VITE_SUPPORT_EMAIL`, which isn't configured today.

Save.

## 2. Password reset template (body is editable)

Firebase Console → **Authentication → Templates → Password reset → ✏️ Edit**:

- **Sender name:** `Campinity`
- **Subject:** `Reset your Campinity password`
- **Message:** paste the HTML below. Firebase fills in `%DISPLAY_NAME%`, `%EMAIL%`, `%LINK%` and `%APP_NAME%`. The layout is table-based with inline styles, so it renders in Gmail, Outlook and Apple Mail and on phones.

```html
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f6fb;padding:32px 12px;font-family:Segoe UI,Helvetica,Arial,sans-serif;">
  <tr><td align="center">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:16px;border:1px solid #e6e9f0;">
      <tr><td style="padding:28px 32px 8px;">
        <p style="margin:0;font-size:20px;font-weight:800;letter-spacing:-0.02em;color:#0b1220;">Campinity</p>
      </td></tr>
      <tr><td style="padding:8px 32px 0;">
        <h1 style="margin:16px 0 8px;font-size:24px;line-height:1.25;color:#0b1220;">Reset your password</h1>
        <p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#475569;">Hi %DISPLAY_NAME%, we got a request to reset the password for your Campinity account (%EMAIL%). Choose a new one with the button below.</p>
        <table role="presentation" cellpadding="0" cellspacing="0"><tr><td style="border-radius:999px;background:#0b1220;">
          <a href="%LINK%" style="display:inline-block;padding:14px 26px;font-size:15px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:999px;">Reset password</a>
        </td></tr></table>
        <p style="margin:22px 0 6px;font-size:13px;line-height:1.6;color:#64748b;">Button not working? Copy this link into your browser:</p>
        <p style="margin:0 0 20px;font-size:12px;line-height:1.5;word-break:break-all;"><a href="%LINK%" style="color:#1d4ed8;">%LINK%</a></p>
        <p style="margin:0 0 24px;font-size:13px;line-height:1.6;color:#64748b;">The link works for a limited time and only once. Didn't ask for this? You can ignore this email — your password stays the same.</p>
      </td></tr>
      <tr><td style="padding:16px 32px 24px;border-top:1px solid #eef1f6;">
        <p style="margin:0;font-size:12px;line-height:1.6;color:#94a3b8;">Campinity — the social space for verified college students.</p>
      </td></tr>
    </table>
  </td></tr>
</table>
```

## 3. Optional: open links in Campinity's own pages (custom action URL)

Without this step, links open Firebase's generic hosted page. For verification, that page's **Continue** button then returns to `/verify-email?verified=1`. With this step, links open Campinity's branded handler at `/auth/action` (`src/auth/pages/AuthActionPage.jsx`). That handler supports every mode Firebase sends:

| Mode | What the handler does |
|---|---|
| `verifyEmail` | Same code path as `/verify-email`. |
| `resetPassword` | Choose a new password, with the same rules as sign-up, then log in. |
| `recoverEmail` | Restores the sign-in email, and offers a password reset. |
| `verifyAndChangeEmail` | Confirms the new email. |

**Order matters. This one setting changes the link in every Firebase email (verification, password reset, email changes):**

1. Deploy a web build that includes `/auth/action`. It's in this branch; it isn't deployed.
2. Open `https://<your web app>/auth/action` and check it shows "This link isn't valid". That proves the route is live.
3. Firebase Console → **Authentication → Settings → Authorized domains:** make sure your web app domain is listed. For example, `campinity-app.vercel.app` is already used for the continue links.
4. Firebase Console → **Authentication → Templates → Email address verification → ✏️ → Customize action URL** → `https://campinity-app.vercel.app/auth/action` → Save.
5. Test with a fresh account:
   1. sign up, open the email link, and confirm the original tab continues by itself;
   2. request a password reset, set a new password, and log in.

**To undo:** clear the custom action URL. Links go back to Firebase's hosted page.

Inside the Android app, emails open in the phone's browser, so the handler runs on the web app. That's expected: verification is read from Firebase when the app regains focus.

## What the app does around verification (no Console change needed)

- After sign-up, `/verify-email` waits and continues **by itself** once the link is opened:
  - **Same browser:** another tab finishing verification signals it straight away (`src/auth/verificationSignal.js`).
  - **Another device, or Firebase's hosted page:** it re-checks every 6 s for 2 minutes, then every 20 s up to 10 minutes, only while the tab is visible, and then stops.
  - **Coming back to the tab:** it re-checks on focus.
  - **Manual fallback:** "I've verified my email" always stays available.
- Access is granted only when Firebase reports `emailVerified === true` after `reload()`. Visiting a success page never grants anything.
