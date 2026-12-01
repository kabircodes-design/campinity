/**
 * Campinity Privacy Policy — DRAFT 0.1 ("Draft — Not Yet Effective").
 *
 * Describes the PRODUCTION app as it actually runs (read-only production
 * inventory, 2026-11-30), NOT the unreleased feature branch. Sources:
 *  - deployed Firestore rules (ruleset of 2026-11-15) and Storage rules
 *    (2026-09-21), downloaded read-only;
 *  - the 52 deployed Cloud Functions and their deployed source;
 *  - project configuration: Firestore asia-south1 (Mumbai), Storage bucket
 *    US-EAST1 (USA) with 7-day soft delete, Functions us-central1 (USA),
 *    Cloud Logging _Default bucket 30 days, point-in-time recovery off, no
 *    backup schedules, Auth email links on Firebase's hosted action page;
 *  - the production web client (GitHub main), including the live bundle's
 *    email-verification provider ("firebase").
 *
 * Rules for editing:
 *  - Never describe the feature branch's privacy improvements (server-side
 *    deletion, short-lived media links, manual photo review, Radar retention
 *    of 1 hour, server-created notifications) until they are deployed.
 *  - Intended retention periods that are NOT implemented are labelled as
 *    such ("pending legal approval; not implemented").
 *  - Unknowns stay visible markers: {{TBC:key}} / {{UNVERIFIED:key}}.
 * Markup: see terms.js header.
 */

export const PRIVACY_SECTIONS = [
  {
    id: 'who-we-are',
    title: 'Who we are',
    blocks: [
      'Campinity is an India-first social app for college students. It is founded, owned and operated by {{OWNER}}, an individual — Campinity is not a registered company. In this policy "Campinity", "we" and "us" mean {{OWNER}} as the operator of Campinity.',
      'Contact for privacy questions and requests: {{EMAIL}}. Address: {{TBC:address}}. Grievance officer: {{TBC:grievance}}.'
    ]
  },
  {
    id: 'scope',
    title: 'What this policy covers',
    blocks: [
      'This policy covers the Campinity website (currently campinity-app.vercel.app — a temporary address that will change when Campinity moves to its own domain) and the Campinity Android app {{UNVERIFIED:android}}.',
      'It does not cover the separate admin tools used only by the Campinity team, or third-party websites you open from Campinity.',
      'Campinity is not currently offered outside India and does not run any payment, checkout or delivery service, so this policy does not describe any payment data.'
    ]
  },
  {
    id: 'information-you-give',
    title: 'Information you give us',
    blocks: [
      [
        'Account: your email address and password. Passwords are handled by Firebase Authentication (Google); Campinity never sees or stores them. If you sign in with Google, we receive your Google account\'s email address, name and profile photo from Google.',
        'Profile: your name, username, profile photo or campus avatar, cover photo, bio, website, college, course, year, division, roll number (optional) and interests.',
        'Campus verification: a photo of your college or student ID card, and the college you selected. Optionally, certificates you submit for verified achievements.',
        'Content you create: posts (text, photos and documents), comments, likes, stories, story likes, notes and documents you share, saved items and collections, Marketplace listings, Lost & Found posts, community and club content, community join requests and college requests.',
        'Messages and calls: messages, photos, files and other media you send in chats and group chats, and message requests. For voice and video calls we store call set-up records (who called whom, when, the type of call and its status). Call audio and video are not stored — see "Calls" below.',
        'Reports: reports you file about posts, profiles or listings, and any details you add.',
        'Settings: who can message you, which kinds of notifications you get, blocked and muted people and communities, and close friends.'
      ]
    ]
  },
  {
    id: 'information-collected',
    title: 'Information collected automatically',
    blocks: [
      [
        'Activity status: a "last active" time and an online indicator stored on your profile while you use Campinity. Production Campinity does not currently offer a setting to hide it.',
        'Radar location: when you open the Radar page and Radar is set to Visible (the default each time you open it) and your browser or phone allows location access, your device\'s exact latitude and longitude, its accuracy, a location code (geohash) and the time are stored. Switching Radar to Hidden deletes the stored location.',
        'Device information (Android app): a device identifier, push-notification token, app version, operating-system version and platform, used to deliver push notifications.',
        'Notifications: when someone interacts with you (for example likes your post or follows you), their app creates a notification in your inbox containing their name and photo, the item it is about and a short preview. Our servers then send it as a push notification through Google Firebase Cloud Messaging. Incoming calls ring your phone with a push containing the caller\'s name.',
        'Progress and rewards: points (XP), streaks, levels and badges calculated from your activity.',
        'Story views: a record that you viewed a story.',
        'Service logs: our servers (Google Cloud Functions) keep technical logs for errors and security, which can include your user ID and the action performed.',
        'On your device: the app keeps some data only on your device, such as recent searches and display preferences.'
      ],
      'Campinity does not use advertising, advertising IDs or third-party analytics, and does not sell your information.'
    ]
  },
  {
    id: 'photo-check',
    title: 'Automatic profile-photo check (OpenAI)',
    blocks: [
      'If your campus is not yet verified and you upload a new profile photo, the photo is first stored privately. Our server then sends it to OpenAI\'s moderation service (model "omni-moderation-latest") through a short-lived private link, to check it for unsafe content.',
      [
        'If the check finds nothing unsafe, the photo becomes your profile photo.',
        'If it is clearly unsafe, the photo is deleted and not published.',
        'If it needs a closer look, it is not published and stays stored privately {{UNVERIFIED:held_photos}}.'
      ],
      'Profile photos of verified students are not sent to OpenAI. OpenAI processes the images under its own API terms; {{UNVERIFIED:openai_location}}.'
    ]
  },
  {
    id: 'how-we-use',
    title: 'How we use information',
    blocks: [
      [
        'To run Campinity: your account, profile, feed, stories, messages, calls, communities, notes, Marketplace, Lost & Found, Radar, notifications and progress features.',
        'To verify that you are a student at your college (the Campinity team reviews each verification request by hand).',
        'To keep Campinity safe: reviewing reports, moderating content, the automatic profile-photo check above, a filter that can stop posts and comments containing abusive words, and restricting or suspending accounts that break the Terms.',
        'To send service emails — email verification and password reset — which are sent by Firebase Authentication.',
        'To fix problems and protect the service (service logs).'
      ],
      'Legal basis: {{TBC:legal_basis}}. This draft makes no claim of compliance with any specific law.'
    ]
  },
  {
    id: 'who-can-see',
    title: 'Who can see your information',
    blocks: [
      'Campinity is designed for signed-in students. The list below describes what the system allows today, not only what the app shows on screen.',
      [
        'Your profile record — including your name, username, photo, bio, college, course, year, division, roll number, interests, last-active time and the email address you signed up with — can be read by any signed-in Campinity user\'s app. The app does not display your email address, but it is stored on this record.',
        'Posts, comments, likes, stories and community content (including content posted in private communities): any signed-in user. Private communities limit who can join and what the app shows, but their posts are stored with other posts.',
        'Who viewed a story: any signed-in user can read story-view records.',
        'Photos and files you post or send in chats: anyone who has a file\'s link can open it; the links do not expire. Chat photos and files can be opened by any signed-in user who knows the file\'s location, not only the people in the chat.',
        'Messages (text): only the people in the conversation.',
        'Notifications in your inbox: only you can read them.',
        'Your exact Radar location: only you. Other people\'s apps cannot read it. Our server can calculate rounded distances to nearby students for app versions that ask it to {{UNVERIFIED:radar_nearby}}; the website currently shows people from your campus instead.',
        'Verification documents and achievement certificates: you and the Campinity team.',
        'Reports you file: only the Campinity team. The person you report is not told who reported them.',
        'Call participants: the other participants can see your IP address (see "Calls").'
      ],
      'The Campinity team uses separate admin tools protected by a password, a registered device and a signed-in account. They can see account and profile details, reports and reported content, verification documents and certificates, and moderation history {{UNVERIFIED:team_access}}. Team actions are recorded in an audit log.',
      'We may also disclose information if the law requires it, or to protect people\'s safety.'
    ]
  },
  {
    id: 'calls',
    title: 'Calls',
    blocks: [
      'Voice and video calls use WebRTC and connect your device directly to the other participants\' devices. As a result your IP address is visible to the other participants and to Google\'s public STUN servers (stun.l.google.com), which help devices find each other. Call audio and video do not pass through or get stored on Campinity\'s servers.'
    ]
  },
  {
    id: 'providers',
    title: 'Service providers and where data is processed',
    blocks: [
      'We share information only with providers that run Campinity for us:',
      [
        'Google Firebase / Google Cloud — accounts and sign-in, database, file storage, server functions, push notifications and logs. The database is stored in Mumbai, India (asia-south1). Uploaded files (photos, documents, verification documents, certificates, chat media) are stored in the USA (us-east1). Server functions run in the USA (us-central1), so data is processed there when a function runs.',
        'OpenAI — the automatic profile-photo check for accounts that are not yet verified (see above).',
        'Vercel — hosts the Campinity website (standard web request data such as IP address, browser and requested page).',
        'Google Fonts — serves the website\'s fonts (your browser requests them from Google\'s servers).',
        'Google STUN servers — help call participants connect (IP address).'
      ],
      'Because files are stored and functions run in the USA, and OpenAI may process images outside India, your information is processed outside India.'
    ]
  },
  {
    id: 'retention',
    title: 'How long we keep information',
    blocks: [
      'Campinity does not currently run any automatic deletion jobs. Unless stated otherwise, information is kept until you delete it or your account.',
      [
        'Account and profile: while your account exists.',
        'Stories: shown for 24 hours, but stored (with their likes, views and media) until you delete them or your account.',
        'Radar location: until you switch Radar to Hidden or delete your account. It is not deleted automatically.',
        'Notifications: until you delete them or your account.',
        'Verification documents: currently kept with no automatic deletion. The owner\'s intended period — deletion 180 days after the verification decision — is pending legal approval and is not implemented.',
        'Profile-photo review records: the owner\'s intended period — deletion 90 days after the final decision — is pending legal approval and is not implemented.',
        'Achievement certificates: kept until a retention period is approved after legal review.',
        'Service logs: Google Cloud Logging keeps them for 30 days.',
        'Deleted files: the file store keeps deleted files recoverable for 7 days ("soft delete"), after which they are gone.',
        'Backups: we do not keep database backups (point-in-time recovery is off), so deleted database records cannot be restored.',
        'Other information: {{TBC:retention_other}}.'
      ]
    ]
  },
  {
    id: 'account-deletion',
    title: 'Deleting your account',
    blocks: [
      'You can delete your account in Settings → Delete Account by confirming your password and typing DELETE. The deletion runs in your browser or app, step by step; if it is interrupted, some information may remain — email {{EMAIL}} and we will finish it.',
      'If you signed up with Google and have no Campinity password, the in-app deletion cannot confirm your identity today: email {{EMAIL}} from your account\'s address to have your account deleted.',
      'Deleted:',
      [
        'your sign-in account and your profile record;',
        'your public posts with their comments, your comments on other posts, your likes and follows;',
        'every chat you were in, including all of its messages — this also removes those conversations for the other people in them;',
        'your notifications, username, Radar location and blocked list;',
        'your stories and story likes;',
        'your profile photo, any student-ID photo uploaded during sign-up before the current verification step, and the photos and documents attached to your posts.'
      ],
      'Not deleted by the in-app deletion today (email {{EMAIL}} to have them removed):',
      [
        'records that you viewed stories;',
        'campus avatars, cover photos, story media files and photos or files you sent in chats;',
        'verification requests and the ID photos submitted with them, achievement submissions and certificates;',
        'Marketplace and Lost & Found listings and their photos, community memberships and community content;',
        'points, badges and progress records, saved items and collections, muted people and close friends;',
        'reports you filed and records of moderation actions;',
        'notifications already in other people\'s inboxes about your past activity.'
      ]
    ]
  },
  {
    id: 'choices',
    title: 'Your choices and rights',
    blocks: [
      'In the app you can edit your profile, choose who can message you, block people, choose which kinds of notifications you get, switch Radar to Hidden, delete your content and delete your account. On Android you can also turn notifications off in your phone\'s settings.',
      'To ask for a copy of your information, a correction, or deletion of something the app cannot delete, email {{EMAIL}}. The rights Campinity commits to and the response time: {{TBC:rights}}.'
    ]
  },
  {
    id: 'security',
    title: 'Security',
    blocks: [
      [
        'Information is sent over encrypted connections (HTTPS/TLS).',
        'Database and file access is controlled by security rules — but, as described in "Who can see your information", several kinds of information are readable by any signed-in user, and photo and file links do not expire.',
        'Campinity team access requires a password, a registered device and a signed-in account.'
      ],
      'No system is perfectly secure. If you think your account has been accessed by someone else, change your password and email {{EMAIL}}.'
    ]
  },
  {
    id: 'children',
    title: 'Children',
    blocks: ['Campinity is for college students and is not directed at children. Minimum age: {{TBC:min_age}}.']
  },
  {
    id: 'changes',
    title: 'Changes to this policy',
    blocks: ['If we make important changes we will announce them in the app before they take effect, and update the version and date at the top of this page.']
  },
  {
    id: 'contact',
    title: 'Contact',
    blocks: ['{{OWNER}} — founder, owner and operator of Campinity — {{EMAIL}}. Address: {{TBC:address}}.']
  }
]
