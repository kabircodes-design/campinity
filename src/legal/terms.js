/**
 * Campinity Terms & Conditions — DRAFT 0.1 ("Draft — Not Yet Effective").
 *
 * Source: the existing owner-reviewed draft (feature/premium-website,
 * src/legal/terms.js, version 0.1-draft), ported to production. Clauses are
 * kept as written EXCEPT where they were factually wrong for the live product
 * or for the owner's confirmed identity. Every such change is listed in
 * TERMS_CHANGES_FROM_PREVIOUS_DRAFT below so the owner can approve or revert
 * it; nothing else was rewritten.
 *
 * Inline markup (see LegalText.jsx):
 *   {{OWNER}}            operator name (legalMeta.js)
 *   {{EMAIL}}            contact email, as a mailto link
 *   {{TBC:key}}          visible "To be confirmed" marker (legalMeta PENDING)
 *   {{UNVERIFIED:key}}   visible "Not verified" marker (legalMeta UNVERIFIED)
 *   [[/path#id|label]]   internal link
 * A block is a paragraph (string) or a bulleted list (string[]).
 */

export const TERMS_SECTIONS = [
  {
    id: 'acceptance',
    title: 'Acceptance of these Terms',
    blocks: [
      'These Terms & Conditions ("Terms") are an agreement between you and {{OWNER}}, an individual who founded, owns and operates Campinity ("Campinity", "we", "us"). Campinity is not a registered company. These Terms apply to the Campinity website and app and every feature in them.',
      'By creating an account or using Campinity you agree to these Terms and acknowledge the [[/legal/privacy|Privacy Policy]]. If you do not agree, do not use Campinity.'
    ]
  },
  {
    id: 'service',
    title: 'What Campinity offers today',
    blocks: [
      'Campinity is an India-first social app for college students. It is not currently being launched in other countries.',
      'Today Campinity offers: a campus feed with posts, comments and likes; stories; messages, group chats and voice/video calls; communities and clubs; shared notes and documents; a Marketplace where students can list items; Lost & Found; Radar (finding students on your campus); notifications; and progress features such as points and badges.',
      'Planned or unfinished features are not part of the service until they are announced in the app and these Terms are updated. In particular, Campinity does not currently offer: business or brand selling; checkout, online payments or payment collection; escrow; seller payouts; order fulfilment, delivery or transaction guarantees; or service outside India.'
    ]
  },
  {
    id: 'eligibility',
    title: 'Eligibility and minimum age',
    blocks: [
      'Campinity is built for college students. You must be at least {{TBC:min_age}} to create an account.',
      'You may use Campinity only if you can lawfully agree to these Terms where you live. Whether a parent or guardian may agree on behalf of a younger student depends on the minimum age decided above and needs legal review.'
    ]
  },
  {
    id: 'account',
    title: 'Your account and accurate information',
    blocks: [
      'Create one account for yourself, use your real name and keep your profile details (college, course, year) accurate and up to date.',
      'Usernames must not impersonate other people, clubs, colleges or Campinity, and must not be offensive.',
      'You can delete your account from Settings → Delete Account, or by contacting us at {{EMAIL}}. What is deleted and what is kept is described in the [[/legal/privacy#account-deletion|Privacy Policy]].'
    ]
  },
  {
    id: 'verification',
    title: 'College verification',
    blocks: [
      'Some features are available only to students verified at their college — for example creating posts and opening notes and documents shared on campus.',
      'You can ask to be verified by uploading a photo of your college or student ID card. The Campinity team reviews each photo by hand; nothing is approved automatically. Submit only an ID that is genuinely yours.',
      'Verification is a check of the information you provide; it is not a guarantee by Campinity or your college of who another user is. We may remove a verification that turns out to be wrong, and false or borrowed documents can lead to suspension.'
    ]
  },
  {
    id: 'security',
    title: 'Your responsibilities and account security',
    blocks: [
      'Keep your password private and do not share your account. You are responsible for activity on your account.',
      'Tell us straight away at {{EMAIL}} if you think someone else has access to your account.',
      'Do not try to access other people\'s accounts, our systems or data you are not allowed to see, and do not interfere with how Campinity works (for example by scraping, automating accounts or overloading the service).'
    ]
  },
  {
    id: 'content',
    title: 'Your content and how we may use it',
    blocks: [
      'You own what you post: posts, comments, stories, messages, photos, notes, listings and other content ("your content").',
      'You give Campinity a non-exclusive, royalty-free, worldwide licence to store, display, reproduce and distribute your content only as needed to run Campinity — for example to show a post to the audience you chose, deliver a message or create thumbnails. This licence ends when your content is deleted, except for copies we must keep as described in the Privacy Policy.',
      'You are responsible for your content. Only post things you have the right to share, and do not post other people\'s personal details, private messages or photos without their permission.',
      'If your campus is not yet verified, a new profile photo is checked automatically for unsafe content before it appears on your profile, as described in the [[/legal/privacy#photo-check|Privacy Policy]].'
    ]
  },
  {
    id: 'prohibited',
    title: 'Prohibited behaviour',
    blocks: [
      'You must not:',
      [
        'harass, bully, threaten, stalk or intimidate anyone, or encourage others to do so;',
        'post hate speech, sexual content involving anyone without consent, any content involving minors, or content promoting self-harm or violence;',
        'impersonate another person, student, staff member, club, college or Campinity;',
        'scam, spam, mislead, or post fake listings, fake reports or fake verification documents;',
        'share someone\'s personal information, private messages or images without permission;',
        'use Campinity for academic dishonesty, including selling or sharing leaked exam papers or assignments for money;',
        'break the law or help someone else break it.'
      ]
    ]
  },
  {
    id: 'moderation',
    title: 'Blocking, reporting and moderation',
    blocks: [
      'You can block people, and report posts, profiles and Marketplace listings. The person you report is not told who reported them.',
      'Reports are reviewed by the Campinity team. We may remove content, limit features, or restrict or suspend accounts when rules are broken. We are not obliged to monitor everything posted, and we cannot review every report instantly.',
      'Some checks are automated — for example a filter that can stop posts and comments containing abusive words, and the automatic profile-photo check for accounts that are not yet verified. Removing existing content and restricting or suspending accounts are decided by people.'
    ]
  },
  {
    id: 'features',
    title: 'Stories, posts, chats and communities',
    blocks: [
      'Stories are shown for 24 hours. Posts stay until you or a moderator remove them.',
      'Chats are between the people in them. Message requests let people who do not know each other ask before chatting; you can decline or block.',
      'Communities and clubs are run by their owners and admins, who may set their own rules within these Terms and remove members from their community. Campinity may still act on anything that breaks these Terms.',
      'Calls connect devices directly where possible; Campinity does not record or store call audio or video.'
    ]
  },
  {
    id: 'private-communities',
    title: 'Private communities and member responsibilities',
    blocks: [
      'Private communities can be joined only by request and approval, and the app shows their content to members. They are not a way to share confidential information — see the [[/legal/privacy#who-can-see|Privacy Policy]] for how community content is stored.',
      'Members must not copy or share private community content outside the community without permission from the people who posted it.',
      'Owners and admins decide who joins and may remove members. Leaving or being removed ends your access to that community in the app.'
    ]
  },
  {
    id: 'marketplace',
    title: 'Marketplace and Lost & Found listings',
    blocks: [
      'Students can list their own items in the Marketplace and post Lost & Found items. Campinity only displays these listings; it does not sell anything itself.',
      'Describe items honestly and do not list prohibited items (including weapons, drugs, prescription medicines, tobacco, vapes and alcohol, counterfeits, fake or identity documents, academic fraud and adult services).',
      'Buyers and sellers talk to each other directly in Campinity. Agree the item, price, meeting place or delivery yourselves.',
      'We may remove listings and restrict accounts when these rules are broken.'
    ]
  },
  {
    id: 'payments',
    title: 'No payments, escrow or refunds',
    blocks: [
      'Campinity does not process payments. There is no in-app payment, checkout, escrow, payout, refund, return or buyer-protection system.',
      'Any payment, refund or return is agreed directly between buyer and seller, who are responsible for their transaction. Campinity is not a party to it and does not guarantee items, sellers or buyers.',
      'Meet somewhere safe, check items before you pay, and never share OTPs, PINs or passwords.'
    ]
  },
  {
    id: 'ip',
    title: 'Intellectual property and the Campinity brand',
    blocks: [
      'The Campinity name, logo, mascot, app design and software belong to {{OWNER}} or to Campinity\'s licensors. You may not copy, modify or use them (for example in another app, a fake page or a listing) without written permission.',
      'If you believe content on Campinity infringes your rights, email {{EMAIL}} with enough detail for us to find it.'
    ]
  },
  {
    id: 'termination',
    title: 'Suspension, termination and appeals',
    blocks: [
      'We may restrict or suspend your account, or close it, if you break these Terms, if we must do so by law, or to protect other users. Where it is safe to do so we will tell you why.',
      'You can stop using Campinity and delete your account at any time.',
      'To ask us to look at a decision again: {{TBC:appeals}}. Until a formal appeals process is published, email {{EMAIL}}.'
    ]
  },
  {
    id: 'availability',
    title: 'Service availability and disclaimers',
    blocks: [
      'We work to keep Campinity available and secure, but it is provided "as is" and "as available". Features may change, be paused or be removed, and the service may sometimes be unavailable.',
      'Content on Campinity is posted by users. We do not endorse it or guarantee that it is accurate, and we are not responsible for meetings, transactions or other dealings between users.',
      'Nothing in these Terms limits rights that you have by law and that cannot be limited by agreement.'
    ]
  },
  {
    id: 'liability',
    title: 'Limitation of liability',
    blocks: [
      'To the extent the law allows, Campinity is not liable for indirect or consequential losses, for loss of data or profits, or for anything caused by other users, third-party services or events outside our reasonable control.',
      'The exact limits of our liability under applicable law: {{TBC:law}}. This section needs {{TBC:legal_review}} before publication.'
    ]
  },
  {
    id: 'changes',
    title: 'Changes to these Terms',
    blocks: [
      'We may update these Terms as Campinity changes. We will show the date and version of each update at the top of this page and announce material changes in the app {{TBC:notice}} before they take effect. Material changes may require you to accept the updated Terms before you continue using Campinity.',
      'If you do not agree to updated Terms, you can delete your account.'
    ]
  },
  {
    id: 'law',
    title: 'Governing law and jurisdiction',
    blocks: ['These Terms are governed by {{TBC:law}}. Disputes will be handled by {{TBC:courts}}.']
  },
  {
    id: 'contact',
    title: 'Contact and grievance redressal',
    blocks: [
      'Campinity is founded, owned and operated by {{OWNER}}, an individual. Address: {{TBC:address}}.',
      'Questions about these Terms: {{EMAIL}}.',
      'Grievance officer: {{TBC:grievance}}.'
    ]
  }
]

/**
 * Changes made to the previous owner-reviewed draft, and why. Each one needs
 * the owner's approval (or reversal) — shown in the release report, never on
 * the public page.
 */
export const TERMS_CHANGES_FROM_PREVIOUS_DRAFT = [
  ['acceptance', 'Operator placeholder replaced by "Kabir Saiyed, an individual"; added "not a registered company" (owner-confirmed identity). "and the Community guidelines" removed: no guidelines page exists in production.'],
  ['service', 'NEW section: separates today\'s services from planned/unfinished ones (owner instruction: no future commerce or international service presented as live).'],
  ['account', '"Delete your account" page reference replaced: that page does not exist in production; deletion is described in the Privacy Policy. Contact email added.'],
  ['verification', 'Example changed from "Radar and some community and Marketplace features" to "creating posts and opening shared notes and documents": those are what production actually restricts to verified students. Review of college-email requests (not only ID uploads) is by hand in production.'],
  ['security / ip / termination', '"Settings → Help & Support → Report a problem" replaced with the contact email: production has no Report-a-problem screen.'],
  ['content', '"New profile photos are reviewed by a Campinity Admin" replaced: production checks unverified users\' photos automatically (OpenAI moderation) and does not review verified users\' photos. "keep backups" removed: production keeps no database backups.'],
  ['prohibited', '"Follow the Community guidelines" removed (no such page in production).'],
  ['moderation', 'Reportable items narrowed to posts, profiles and listings (production cannot report comments, stories or chats). "Limits on repeated actions" and "a Marketplace prohibited-item check" removed: not found in production. Selling-access removal removed (no seller accounts in production).'],
  ['features', '"Stories disappear after 24 hours" → "are shown for 24 hours": production keeps stored stories (no automatic deletion is deployed).'],
  ['private-communities', '"visible only to members" softened to "the app shows their content to members": production rules let any signed-in user read community posts (see security findings).'],
  ['marketplace', 'Section rewritten to current scope: student listings and Lost & Found only. "Verified brands", brand applications and seller terms removed (not live in production; deferred by the owner).'],
  ['changes', '"Notice Board" replaced by "in the app" (production has no Notice Board). Added that material changes may require re-acceptance (owner-approved consent design).'],
  ['contact', 'Operator and contact email filled in; address kept pending (owner confirmation required).'],
  ['acceptance / contact', 'Owner identity worded as "founded, owns and operates" / "founded, owned and operated by Kabir Saiyed" (owner-supplied wording, 2026-11-30).'],
  ['verification', 'College-email verification removed: student verification is by ID-card photo only, reviewed by hand (owner decision, 2026-11-30).']
]
