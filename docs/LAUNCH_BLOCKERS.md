# Launch blockers — Android and iOS public launch

Consolidated from the Phase 2 audits (2026-12-01). Legend: 👤 owner decision · ⚖️ legal review · 🍎 macOS/Xcode · 🅰️ Apple enrollment · 📱 real device · 🚀 production approval.

## Must be resolved before any store launch

| # | Blocker | Platform | Needs | Detail |
|---|---|---|---|---|
| 1 | **Google sign-in doesn't work inside the app** (web OAuth in an embedded WebView; no SHA fingerprints) | Android, iOS | 👤 🚀 (plugin + Firebase config) | Native sign-in plugin, or hide Google sign-in in the apps. `ANDROID_RELEASE_READINESS.md` §1 |
| 2 | **Sign in with Apple (or equivalent)** required by App Store 4.8 if Google sign-in is offered | iOS | 👤 🅰️ | `IOS_RELEASE_READINESS.md` |
| 3 | **Account deletion for every account type + web deletion link** (Google-only accounts can't delete in-app; deletion is partial) | Both stores | 👤 🚀 | `LEGAL_LAUNCH_READINESS.md` |
| 4 | **Published Privacy Policy and Terms** (currently drafts with pending facts) | Both stores | 👤 ⚖️ | `LEGAL_LAUNCH_READINESS.md` |
| 5 | **Minimum age decision** (content rating, target audience, Terms) | Both | 👤 ⚖️ | — |
| 6 | **Play: 12 testers opted in for 14 days** (personal accounts created after 13 Nov 2023), or use an organization account | Android | 👤 | Play rule, not a pilot plan |
| 7 | **Release signing** (upload key, Play App Signing) and AAB build | Android | 👤 | No key generated (not authorized) |
| 8 | **iOS build pipeline**: Apple enrollment, cloud Mac/Xcode setup, iOS Firebase app, APNs | iOS | 🅰️ 🍎 🚀 | `IOS_RELEASE_READINESS.md` |
| 9 | **Production rollout of this branch**: website, then rules, then named admin and Radar functions | Both | 🚀 | Without the website deploy, production keeps the broken Radar and the old `/admin` client |
| 10 | **ID-photo retention decision** (and deletion on account deletion) | Both | 👤 | Privacy-sensitive document |

## Should be resolved before launch (risk if not)

| # | Item | Needs |
|---|---|---|
| 11 | Backups (PITR + daily schedule), crash reporting, monitoring/alerts | 👤 🚀 |
| 12 | Functions single source of truth (production runs the feature-branch backend) and Node runtime alignment | 👤 |
| 13 | Feed, chat, stories, search and notifications: not tested in Phase 2 | test |
| 14 | Calls: no TURN server (calls may fail on strict networks) | 👤 |
| 15 | GitHub: public repo, unprotected `main` | 👤 🚀 |
| 16 | API key restrictions check; App Check | 👤 |
| 17 | Notice Board and other feature-branch features not in the launch build | 👤 |

## Resolved in Phase 2 (this branch, local tests)

- Admin security: device-bound sessions, owner-only allowlist, legacy endpoints removed, safe errors, brute-force limits. 35/35 + 16/16.
- Radar privacy and function: server-side distance, opt-in. 8/8.
- The four known issues: "Unknown user"; leftover ID captures on the phone (A15-verified); legacy admin pages / `useIsAdmin`; the "Submitting…" hang.
- The ID queue no longer changes records when listed.
- Legal pages (drafts) linked, with no address published.
- iOS project generated on Windows with privacy strings.
