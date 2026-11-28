/**
 * Campinity Terms & Conditions — single source for the in-app/public page
 * (/legal/terms) and docs/TERMS_AND_CONDITIONS.md (kept in step; a test checks
 * every heading appears in both).
 *
 * STATUS: DRAFT. Every legal fact the project has not verified is a visible
 * placeholder token {{TBC:key}} (rendered as "To be confirmed: …"), never an
 * invented value. TERMS_PLACEHOLDERS lists them; docs/TERMS_LAUNCH_BLOCKERS.md
 * says who must decide what. Do not publish as final until every placeholder
 * is resolved by the owner and the text has had legal review.
 *
 * Product facts below were checked against the code (Phase 1–4B):
 * college-email / ID-card verification with Admin review; manual Admin review
 * of profile photos; report → Admin review → removal / restriction /
 * suspension; private communities by request; student sellers and verified
 * brand sellers; NO in-app payments, escrow, payouts or refunds; account
 * deletion in Settings.
 */
export const TERMS_STATUS = 'draft' // 'draft' | 'published'
export const TERMS_VERSION = '0.1-draft'
/** null until the owner sets a publication date (placeholder shown instead). */
export const TERMS_EFFECTIVE_DATE = null

export const TERMS_PLACEHOLDERS = {
  operator: 'legal name of the person or company that operates Campinity',
  address: 'registered / postal address',
  contact_email: 'support / legal contact email',
  grievance: 'grievance officer name and contact details (if required for Campinity)',
  min_age: 'minimum age to use Campinity',
  law: 'governing law',
  courts: 'courts / jurisdiction for disputes',
  appeals: 'how and within what time users can appeal a moderation decision',
  notice: 'how far in advance material changes are announced',
  effective_date: 'effective date'
}

/** sections: [id, heading, blocks]; a block is a string (paragraph) or string[] (list). */
export const TERMS_SECTIONS = [
  ['acceptance', '1. Acceptance of these Terms', [
    'These Terms & Conditions ("Terms") are an agreement between you and {{TBC:operator}} ("Campinity", "we", "us"). They apply to the Campinity Android app and website and every feature in them.',
    'By creating an account or using Campinity you agree to these Terms, the Privacy Policy and the Community guidelines. If you do not agree, do not use Campinity.'
  ]],
  ['eligibility', '2. Eligibility and minimum age', [
    'Campinity is built for college students. You must be at least {{TBC:min_age}} to create an account.',
    'You may use Campinity only if you can lawfully agree to these Terms where you live. Whether a parent or guardian may agree on behalf of a younger student depends on the minimum age decided above and needs legal review.'
  ]],
  ['account', '3. Your account and accurate information', [
    'Create one account for yourself, use your real name and keep your profile details (college, course, year) accurate and up to date.',
    'Usernames must not impersonate other people, clubs, colleges or Campinity, and must not be offensive.',
    'You can delete your account at any time from Settings. What is deleted and what is kept is described in the Privacy Policy and on the "Delete your account" page.'
  ]],
  ['verification', '4. College verification', [
    'Some features are available only to students verified at their college, for example Radar and some community and Marketplace features.',
    'You can ask to be verified with your college email or by uploading your college ID card. A Campinity Admin reviews ID uploads by hand. Submit only documents that are genuinely yours.',
    'Verification is a check of the information you provide; it is not a guarantee by Campinity or your college of who another user is. We may remove a verification that turns out to be wrong, and false or borrowed documents can lead to suspension.'
  ]],
  ['security', '5. Your responsibilities and account security', [
    'Keep your password private and do not share your account. You are responsible for activity on your account.',
    'Tell us straight away if you think someone else has access to your account (Settings → Help & Support → Report a problem).',
    'Do not try to access other people\'s accounts, our systems or data you are not allowed to see, and do not interfere with how Campinity works (for example by scraping, automating accounts or overloading the service).'
  ]],
  ['content', '6. Your content and how we may use it', [
    'You own what you post: posts, comments, stories, messages, photos, notes, listings and other content ("your content").',
    'You give Campinity a non-exclusive, royalty-free, worldwide licence to store, display, reproduce and distribute your content only as needed to run Campinity — for example to show a post to the audience you chose, deliver a message, create thumbnails or keep backups. This licence ends when your content is deleted, except for copies we must keep as described in the Privacy Policy (for example evidence kept for safety and appeals).',
    'You are responsible for your content. Only post things you have the right to share, and do not post other people\'s personal details, private messages or photos without their permission.',
    'New profile photos and campus avatars are reviewed by a Campinity Admin before they appear on your profile.'
  ]],
  ['prohibited', '7. Prohibited behaviour', [
    'Follow the Community guidelines. In particular, you must not:',
    [
      'harass, bully, threaten, stalk or intimidate anyone, or encourage others to do so;',
      'post hate speech, sexual content involving anyone without consent, any content involving minors, or content promoting self-harm or violence;',
      'impersonate another person, student, staff member, club, college or Campinity;',
      'scam, spam, mislead, or post fake listings, fake reports or fake verification documents;',
      'share someone\'s personal information, private messages or images without permission;',
      'use Campinity for academic dishonesty, including selling or sharing leaked exam papers or assignments for money;',
      'break the law or help someone else break it.'
    ]
  ]],
  ['moderation', '8. Blocking, reporting and moderation', [
    'You can block people and report posts, comments, stories, profiles, chats and listings. The person you report is not told who reported them.',
    'Reports are reviewed by the Campinity team. We may remove content, limit features, restrict or suspend accounts, or remove selling access when rules are broken. We are not obliged to monitor everything posted, and we cannot review every report instantly.',
    'Some checks are automated — for example a filter that can stop posts and comments containing abusive words, limits on how often an action can be repeated, and a check that blocks Marketplace listings for prohibited items. Removing existing content and restricting or suspending accounts are decided by people.'
  ]],
  ['features', '9. Stories, posts, chats and communities', [
    'Stories disappear after 24 hours. Posts stay until you or a moderator remove them.',
    'Chats are between the people in them. Message requests let people who do not know each other ask before chatting; you can decline or block.',
    'Communities and clubs are run by their owners and admins, who may set their own rules within these Terms and remove members from their community. Campinity may still act on anything that breaks these Terms.',
    'Calls connect devices directly where possible; Campinity does not record or store call audio or video.'
  ]],
  ['private-communities', '10. Private communities and member responsibilities', [
    'Private communities can be joined only by request and approval. Their posts, comments, polls, announcements and media are visible only to members.',
    'Members must not copy or share private community content outside the community without permission from the people who posted it.',
    'Owners and admins decide who joins and may remove members. Leaving or being removed ends your access to that community\'s private content.'
  ]],
  ['marketplace', '11. Marketplace — student sellers and verified brands', [
    'Students can list their own items or their own small-business products. Businesses can apply to sell as a verified brand; Campinity reviews the application and the documents provided before approving it.',
    'Sellers must describe items honestly, follow the seller terms and must not list prohibited items (including weapons, drugs, prescription medicines, tobacco, vapes and alcohol, counterfeits, fake or identity documents, academic fraud and adult services).',
    'Buyers and sellers talk to each other directly in Campinity. Agree the item, price, meeting place or delivery yourselves.',
    'We may remove listings and suspend selling access when these rules are broken.'
  ]],
  ['payments', '12. Marketplace limitations — no payments, escrow or refunds', [
    'Campinity does not process payments. There is no in-app payment, escrow, payout, refund, return or buyer-protection system.',
    'Any payment, refund or return is agreed directly between buyer and seller, who are responsible for their transaction. Campinity is not a party to it and does not guarantee items, sellers or buyers.',
    'Meet somewhere safe, check items before you pay, and never share OTPs, PINs or passwords.'
  ]],
  ['ip', '13. Intellectual property and the Campinity brand', [
    'The Campinity name, logo, mascot, app design and software belong to {{TBC:operator}} or its licensors. You may not copy, modify or use them (for example in another app, a fake page or a listing) without written permission.',
    'If you believe content on Campinity infringes your rights, report it with Report a problem and include enough detail for us to find it.'
  ]],
  ['termination', '14. Suspension, termination and appeals', [
    'We may restrict or suspend your account, or close it, if you break these Terms or the Community guidelines, if we must do so by law, or to protect other users. Where it is safe to do so we will tell you why.',
    'You can stop using Campinity and delete your account at any time.',
    'To ask us to look at a decision again: {{TBC:appeals}}. Until a formal appeals process is published, use Settings → Help & Support → Report a problem.'
  ]],
  ['availability', '15. Service availability and disclaimers', [
    'We work to keep Campinity available and secure, but it is provided "as is" and "as available". Features may change, be paused or be removed, and the service may sometimes be unavailable.',
    'Content on Campinity is posted by users. We do not endorse it or guarantee that it is accurate, and we are not responsible for meetings, transactions or other dealings between users.',
    'Nothing in these Terms limits rights that you have by law and that cannot be limited by agreement.'
  ]],
  ['liability', '16. Limitation of liability', [
    'To the extent the law allows, Campinity is not liable for indirect or consequential losses, for loss of data or profits, or for anything caused by other users, third-party services or events outside our reasonable control.',
    'The exact limits of our liability under applicable law: {{TBC:law}} — this section must be reviewed by a lawyer before publication.'
  ]],
  ['changes', '17. Changes to these Terms', [
    'We may update these Terms as Campinity changes. We will show the date and version of each update at the top of this page and announce material changes in the app (for example on your Notice Board) {{TBC:notice}} before they take effect.',
    'If you keep using Campinity after changes take effect, the updated Terms apply. If you do not agree, you can delete your account.'
  ]],
  ['law', '18. Governing law and jurisdiction', [
    'These Terms are governed by {{TBC:law}}. Disputes will be handled by {{TBC:courts}}.'
  ]],
  ['contact', '19. Contact and grievance redressal', [
    'Campinity is operated by {{TBC:operator}}, {{TBC:address}}.',
    'Questions about these Terms: {{TBC:contact_email}}, or Settings → Help & Support → Report a problem in the app.',
    'Grievance officer: {{TBC:grievance}}.'
  ]]
]

/** Splits a string into text and placeholder parts for rendering. */
export function splitPlaceholders(text) {
  const parts = []
  const re = /\{\{TBC:([a-z_]+)\}\}/g
  let last = 0
  let m
  while ((m = re.exec(text))) {
    if (m.index > last) parts.push({ text: text.slice(last, m.index) })
    parts.push({ placeholder: m[1], label: TERMS_PLACEHOLDERS[m[1]] || m[1] })
    last = m.index + m[0].length
  }
  if (last < text.length) parts.push({ text: text.slice(last) })
  return parts
}

/** Every placeholder key still used anywhere in the Terms (launch blockers). */
export function unresolvedPlaceholders() {
  const keys = new Set()
  const scan = (s) => { for (const m of s.matchAll(/\{\{TBC:([a-z_]+)\}\}/g)) keys.add(m[1]) }
  for (const [, , blocks] of TERMS_SECTIONS) for (const b of blocks) (Array.isArray(b) ? b : [b]).forEach(scan)
  if (!TERMS_EFFECTIVE_DATE) keys.add('effective_date')
  return [...keys]
}
