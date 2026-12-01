# iOS (App Store) release readiness — Windows-first

**Branch:** `release/phase2-launch-readiness`. **No iOS build, IPA or signed archive exists. Nothing has been built or verified on macOS or an iPhone.** There is no Apple Developer enrollment, and no cloud Mac service has been bought.

Legend: ✅ done on Windows · 🍎 needs macOS/Xcode · 🅰️ needs Apple Developer enrollment · 📱 needs a real iPhone · 👤 owner decision · 🚀 needs approval

## A. Done entirely on Windows (this branch)

| Item | Status |
|---|---|
| `@capacitor/ios` 8.5.2 added, aligned with core/android/cli 8.5.2 (Android build inputs unchanged) | ✅ |
| `npx cap add ios` → `ios/App` Xcode project with **Swift Package Manager** (no CocoaPods needed); `Package.swift` includes geolocation, push-notifications and splash-screen and pins `capacitor-swift-pm` 8.5.2 | ✅ generated · 🍎 not opened or built |
| Bundle ID = `com.campinity.app` (from `capacitor.config.json`) | ✅ 👤 confirm; must match the App Store Connect app and the Firebase iOS app |
| Privacy usage strings in `Info.plist`: camera, photo library, location when in use (Radar), microphone (calls) | ✅ 👤 review the wording |
| Web code already iOS-aware: safe areas (`env(safe-area-inset-*)`), `capture="environment"` camera input (supported by WKWebView), touch-first detection | ✅ code · 📱 untested |
| Web assets: `ios/App/App/public` is generated (gitignored). Refresh with `npx vite build && npx cap copy ios` | ✅ |

## B. Needs macOS + Xcode (cloud Mac is fine) 🍎

- Open `ios/App/App.xcodeproj`; let Xcode resolve Swift packages; set the team, bundle ID and signing (automatic).
- Raise the deployment target if needed (Capacitor 8 requires a recent iOS), and fix `UIRequiredDeviceCapabilities` (template default `armv7` → `arm64`).
- App icon (1024×1024 + asset catalog) and launch screen (storyboard) using the Campinity artwork.
- Capabilities: **Push Notifications**, **Background Modes → Remote notifications** (FCM via APNs), and **Associated Domains** if universal links are wanted later.
- `GoogleService-Info.plist` for push (needs a Firebase iOS app registration, which is a production change 🚀).
- `xcodebuild archive` → export IPA → upload with Xcode/Transporter or `xcrun altool`/App Store Connect API.

## C. Needs Apple Developer enrollment 🅰️

- Individual enrollment: the annual fee is listed by Apple as US$99, shown in local currency at enrollment. Forum reports cite ₹8,700/year in India; confirm in the Apple Developer app. In India enrollment is done through the **Apple Developer app**; forum reports show some Indian individual accounts hitting payment/"unable to continue" blocks, so allow time. ([Apple enrollment help](https://developer.apple.com/support/enrollment/))
- Certificates and provisioning (automatic in Xcode or Codemagic), the **APNs auth key** (.p8) uploaded to Firebase for push, App Store Connect app record, TestFlight, and the App Privacy "nutrition label".

## D. Needs a real iPhone 📱

TestFlight on a real device is strongly recommended for:
- the camera, photo picker and ID upload;
- push delivery (APNs doesn't work fully in the Simulator);
- Radar location permission;
- calls (microphone, WebRTC in WKWebView);
- keyboard and safe areas;
- app lifecycle and session restore.

The Simulator can cover layout and most flows. Final device testing can use **any** iPhone (owned or borrowed), installed through TestFlight. No Mac is needed on the tester's side.

## iOS-specific blockers found in the code

1. ⛔ **Google sign-in** uses Firebase's web popup/redirect inside the WebView. Google blocks this in embedded WebViews, and the origin is `capacitor://localhost`. It needs a native sign-in plugin (for example `@capacitor-firebase/authentication`) plus an iOS OAuth client ID and URL scheme. 🍎 🚀
2. ⛔ **App Store Guideline 4.8**: an app offering a third-party login (Google) must also offer an equivalent privacy-focused login; **Sign in with Apple** qualifies. Add Sign in with Apple (Firebase supports it) or remove Google sign-in on iOS. 👤 🅰️
3. ⛔ **Push**: there's no APNs setup and no Firebase iOS app. Until then iOS users get no push. 🚀 🅰️
4. 🟡 **Firebase Auth from `capacitor://localhost`**: email/password works over REST, but check the Web API key's HTTP-referrer restrictions (if any) allow the app. Optional `server.hostname`/`iosScheme` config. 📱
5. 🟡 **Calls**: WebRTC in WKWebView works on iOS 14.3+, but there's no TURN server in this release, so calls can fail behind strict NATs. 📱
6. 👤 Account deletion: App Store rule 5.1.1(v) requires in-app deletion for all accounts (Google-only accounts can't delete in-app today). See `LEGAL_LAUNCH_READINESS.md`.

## Cloud Mac options (no purchase made)

| Option | Cost (as published; verify before buying) | Setup | Signing | Upload to App Store | Notes |
|---|---|---|---|---|---|
| **Codemagic** (recommended) | Personal account: **500 free macOS M2 minutes/month**; pay-as-you-go ~US$0.095/min M2 | Low: web UI or `codemagic.yaml`, Capacitor/Ionic templates | Automatic code signing with an App Store Connect API key | Yes (built in), including TestFlight | One concurrent build on the free tier. ([pricing docs](https://docs.codemagic.io/billing/pricing/)) |
| **GitHub Actions macOS runners** | Free plan: 2,000 included minutes/month (macOS uses them faster); standard macOS runner listed at ~US$0.062/min | Medium: write a workflow (`xcodebuild`, Fastlane), manage secrets | Manual: certificates/profiles as encrypted secrets, or Fastlane match | Yes, via Fastlane/`altool` | The repo is public, so never echo secrets. ([runner pricing](https://docs.github.com/en/billing/reference/actions-runner-pricing)) |
| **Hosted Mac (MacinCloud etc.)** | Pay-as-you-go, pre-paid by hours/days (a third-party listing shows pay-as-you-go from ~US$4/day and a Managed Server plan from ~US$25/month; check MacinCloud's own pricing page) | High: remote desktop into a Mac; you run Xcode yourself | Interactive in Xcode | Yes (Xcode Organizer) | Useful for the one-time Xcode setup (icons, capabilities); billed for logged-in time. ([MacinCloud PAYG](https://macincloud.freshdesk.com/support/solutions/articles/8000044698-what-is-macincloud-s-pay-as-you-go-server-plan-)) |

**Recommendation:**
- Use a short **hosted-Mac session** (or a friend's Mac) once, to open the project in Xcode: icons, launch screen, capabilities, first signing.
- Then build on **Codemagic** (the free minutes likely cover early builds) with automatic signing and TestFlight upload.
- Test on **one real iPhone via TestFlight** before submission.
