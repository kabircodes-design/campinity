/**
 * Shared with AdminAuditLogPage.jsx (the full log) and
 * AdminOverviewPage.jsx's "Recent Activity" widget (a small slice of
 * the same data, via the same adminListAuditLog function) — extracted
 * so the action-label vocabulary and timestamp formatting exist in
 * exactly one place instead of being copy-pasted into the new widget.
 */
export const ACTION_LABELS = {
  evidence_viewed: 'Moderation evidence viewed',
  evidence_hold_set: 'Legal hold placed on evidence',
  evidence_hold_released: 'Legal hold released',
  legal_hold_placed: 'Legal hold placed',
  legal_hold_released: 'Legal hold released',
  account_deletion_kept_for_legal_hold: 'Kept under legal hold at account deletion',
  verification_approved: 'Verification approved',
  verification_rejected: 'Verification rejected',
  verification_auto_resolved: 'Stale verification request auto-resolved',
  college_request_approved: 'College request approved',
  college_request_rejected: 'College request rejected',
  user_verified_manual: 'User manually verified',
  user_unverified_manual: 'User verification revoked',
  resolved: 'Report resolved',
  dismissed: 'Report dismissed',
  report_resolved: 'Report resolved',
  report_dismissed: 'Report dismissed',
  admin_login: 'Admin panel unlocked',
  notice_published: 'Notice published',
  notice_drafted: 'Notice saved as draft',
  notice_edited: 'Notice edited',
  notice_archived: 'Notice archived',
  notice_restored: 'Notice restored to drafts',
  notice_pinned: 'Notice pinned',
  notice_unpinned: 'Notice unpinned',
  notice_deleted: 'Notice deleted',
  admin_device_enrolled: 'Admin device enrolled',
  admin_device_revoked: 'Admin device revoked',
  admin_enrollment_code_created: 'Device enrollment code created',
  admin_login_unauthorized_device: 'Sign-in from an unauthorized device',
  admin_login_bad_signature: 'Sign-in with an invalid device signature',
  admin_enroll_failed: 'Failed device enrollment',
  admin_login_failed: 'Failed admin unlock attempt',
  achievement_verified: 'Achievement approved',
  achievement_rejected: 'Achievement rejected',
  content_removed: 'Content removed',
  restricted: 'User restricted',
  suspended: 'User suspended',
  lostfound_removed: 'Lost & Found listing removed',
  lostfound_restored: 'Lost & Found listing restored',
  product_hidden: 'Marketplace listing hidden',
  product_unhidden: 'Marketplace listing unhidden',
  brand_application_under_review: 'Brand application under review',
  brand_application_approved: 'Brand application approved',
  brand_application_rejected: 'Brand application rejected',
  brand_evidence_viewed: 'Brand evidence document viewed',
  brand_suspended: 'Brand store suspended',
  brand_restored: 'Brand store restored',
  seller_suspended: 'Student seller suspended',
  seller_restored: 'Student seller restored',
  notification_sent: 'Notification sent',
  announcement_pinned: 'Announcement pinned',
  announcement_unpinned: 'Announcement unpinned',
  announcement_removed: 'Announcement removed',
  user_restored: 'User restored to good standing',
  community_member_removed: 'Community member removed',
  community_member_banned: 'Community member banned',
  community_member_unbanned: 'Community member unbanned'
}

export function formatAuditWhen(ts) {
  if (!ts?._seconds && !ts?.seconds) return ''
  const ms = (ts._seconds ?? ts.seconds) * 1000
  return new Date(ms).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
}
