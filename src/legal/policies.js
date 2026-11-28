/**
 * Public legal pages (/legal/:doc, also /settings/legal/:doc).
 *
 * The privacy policy and account-deletion page describe what the RELEASE
 * build does (docs/PRIVACY_POLICY_DRAFT.md is the reviewed source; keep
 * them in step). They're the URLs given to Google Play:
 *   Privacy policy:   <site>/legal/privacy
 *   Account deletion: <site>/legal/delete-account
 *
 * Support contact: VITE_SUPPORT_EMAIL (build setting). Until it's set, the
 * pages point to the in-app "Report a problem".
 */
export const SUPPORT_EMAIL = (import.meta.env.VITE_SUPPORT_EMAIL || '').trim()
export const POLICY_UPDATED = '24 November 2026'

const contact = SUPPORT_EMAIL
  ? `Email ${SUPPORT_EMAIL}, or use Settings → Help & Support → Report a problem in the app.`
  : 'Use Settings → Help & Support → Report a problem in the app.'

export const DOCS = {
  guidelines: {
    title: 'Community guidelines',
    intro: 'Campinity is a space for students to connect. Keep it respectful, safe and genuine.',
    sections: [
      ['Be yourself', 'Use your real identity. Don’t impersonate other students, staff, clubs or Campinity.'],
      ['Respect people', 'No harassment, bullying, hate speech, threats or targeted abuse — in posts, comments, chats or calls.'],
      ['Keep it safe', 'No sexual content involving anyone without consent, no content involving minors, no promotion of self-harm or violence.'],
      ['Be honest', 'No scams, spam, fake listings or misleading information. Marketplace and Lost & Found posts must be real.'],
      ['Respect privacy', 'Don’t share someone’s personal details, private messages or photos without their permission.'],
      ['Academic integrity', 'Share notes to help others learn — not to cheat on exams or assignments, or to share material you don’t have the right to share.'],
      ['Reporting', 'Use Report on any post, comment, profile or listing. Reports are reviewed by the Campinity team, who may remove content or restrict or suspend accounts.']
    ]
  },

  privacy: {
    title: 'Privacy Policy',
    intro: `How Campinity collects, uses and protects your information. Last updated ${POLICY_UPDATED}.`,
    full: true,
    sections: [
      ['Who we are', 'Campinity is a social app for college students: a campus feed, stories, messages and calls, communities, Marketplace, Lost & Found and Radar. This policy covers the Campinity Android app and website.'],
      ['Information you give us', [
        'Account: your email address and password (or Google sign-in).',
        'Profile: name, username, photo or campus avatar, bio, campus, course and year.',
        'Campus verification: the ID document or certificate you upload so we can verify you study at your campus.',
        'What you create: posts (text, photos, PDFs), comments, stories, messages (text, photos, files, voice notes), Marketplace and Lost & Found listings, community content and reports.',
        'Settings: notification preferences (including quiet hours and your time zone), privacy settings, blocked users and close friends.'
      ]],
      ['Information collected automatically', [
        'Activity status: a “last active” time, which you can hide in Settings → Privacy.',
        'Radar location, only if you turn Radar on: your device’s precise location while Radar is open. Others never see it — only an approximate distance in 50 m steps. It is deleted one hour after your last update.',
        'Device information (Android): a device identifier and push-notification token, app version and OS version, used to send notifications.',
        'Progress: points, levels, streaks and badges calculated from your activity.',
        'Story views and likes.',
        'Service logs kept by our servers for errors and security, which can include your user ID and the action performed.',
        'On your device only: drafts, recent searches and display preferences, cleared when you sign out.'
      ]],
      ['Calls', 'Voice and video calls connect devices directly where possible (WebRTC). Your IP address is visible to the other participants and to Google’s public STUN servers that help devices connect. Call audio and video are not stored by Campinity.'],
      ['Notifications', 'Our servers create your notifications from activity on Campinity (for example “Aarav liked your post”). Push notifications are delivered through Google Firebase Cloud Messaging and can include the sender’s name and a preview of a message — you can turn previews off. Incoming calls ring your phone with the caller’s name and photo. Nobody else can create notifications for you, and people you have blocked never generate them.'],
      ['How we use information', [
        'To run Campinity and its features.',
        'To verify that you are a student at your campus.',
        'To keep Campinity safe: reviewing reports, moderating content, restricting or suspending accounts that break the Community guidelines, and reviewing every new profile photo and campus avatar, and every new community, club and group picture, by hand: a Campinity Admin approves or rejects it before it appears.',
        'To send service emails (email verification and password reset).',
        'To fix problems and protect the service.'
      ]],
      ['We do not', 'We do not show ads, use advertising IDs or third-party analytics, or sell your information.'],
      ['Who can see your information', [
        'Your profile (name, username, photo, bio, campus, course, badges, last active): signed-in Campinity users.',
        'Posts and comments: signed-in users. Stories: the audience you choose (everyone, followers or Close Friends).',
        'People you block, and people who block you, can’t see your stories or reach you.',
        'Who viewed or liked your story: only you.',
        'Messages, chat photos, files and voice notes: only the people in that conversation. Private media opens through links that expire after about 10 minutes.',
        'Your email address, Radar location, verification documents and notifications: only you (and the Campinity team where needed to review a report or verification).',
        'The Campinity team uses a separate, secured admin app; every admin action is recorded in an audit log.'
      ]],
      ['Service providers', [
        'Google Firebase / Google Cloud: accounts, database (stored in Mumbai, India), file storage, server functions (run in the USA), push notifications and logs.',
        'Vercel: hosts the website.',
        'Google Fonts: serves the website’s fonts.',
        'We may disclose information if the law requires it, or to protect people’s safety.'
      ]],
      ['How long we keep information', [
        'Account and profile: while your account exists.',
        'Stories: shown for 24 hours, deleted with their likes, views and media 7 days later.',
        'Radar location: deleted 1 hour after your last update.',
        'Profile photos and community, club and group pictures sent for review: an upload that is never submitted is deleted after 7 days; a rejected or withdrawn photo is deleted when that decision is made.',
        'Content removed by moderators: a private copy is kept for 180 days as evidence for appeals, safety and legal requests, then deleted automatically, unless a legal hold applies.',
        'Notifications: until you delete them or your account.',
        'Service logs: Google Cloud’s standard log retention.',
        'We do not currently keep database backups, so deleted data cannot be restored.'
      ]],
      ['Deleting your account', 'Settings → Delete account (at the bottom). See “Delete your account” (/legal/delete-account) for exactly what is deleted and what is kept.'],
      ['Your choices', [
        'Edit your profile; choose who can message you; hide your activity status; block, mute and report people.',
        'Choose which notifications you get, hide message previews, set quiet hours, or turn notifications off in your phone’s settings.',
        'Turn Radar off at any time.',
        'Delete your account.'
      ]],
      ['Security', 'Information is encrypted in transit (HTTPS/TLS). Database and file access is limited by security rules so each person can only read what they’re allowed to. Admin access needs a password, a registered device and a signed-in account. No system is perfectly secure.'],
      ['Children', 'Campinity is for college and university students. It is not directed at children.'],
      ['Changes', 'We will update this page and tell you in the app about important changes.'],
      ['Contact', contact]
    ]
  },

  'delete-account': {
    title: 'Delete your account',
    intro: 'How to delete your Campinity account and data.',
    full: true,
    sections: [
      ['In the app', 'Open Settings → Delete account (at the bottom), confirm with your password (or Google), and type DELETE. Deletion runs on our servers; if anything fails, you stay signed in and can try again.'],
      ['On the website', 'Sign in on the Campinity website and go to Settings → Delete account (at the bottom). The same deletion runs.'],
      ['Can’t sign in?', contact],
      ['What is deleted', [
        'Your account, profile, username, settings, blocked list and close friends.',
        'Your posts (with their comments), your comments elsewhere, likes and follows.',
        'Your stories, story likes and views; your Marketplace and Lost & Found listings; saved items; Radar location; points and badges; notifications.',
        'Campus-verification requests and documents, and every file you uploaded (except a group photo still used by a group).',
        'The messages you sent. Other people’s messages stay in their conversations; a 1:1 chat stays for the other person, shown as with a deleted account. You leave group chats and communities (a community you own passes to another admin or member).'
      ]],
      ['What is kept', [
        'Reports you filed, without your name, and records of moderation actions — for safety.',
        'A private copy of content removed by moderators, for up to 180 days (longer only under a legal hold).',
        'Notifications already in other people’s inboxes about your past activity, shown as “Student”.'
      ]]
    ]
  },

  terms: {
    title: 'Terms (summary)',
    intro: 'A plain-language summary of the main rules for using Campinity.',
    sections: [
      ['Eligibility', 'Campinity is for students. Keep your account details accurate and your password private.'],
      ['Your content', 'You own what you post. By posting, you let Campinity display it to the audience you choose.'],
      ['Acceptable use', 'Follow the Community guidelines. Don’t misuse the service, attempt to access other accounts, or interfere with how Campinity works.'],
      ['Moderation', 'Campinity may remove content and restrict, suspend or close accounts that break the rules.'],
      ['Changes', 'Features may change as Campinity grows. Important changes will be announced in the app, for example on your Notice Board.']
    ]
  }
}
