/**
 * College-ID verification now lives in src/verification/ (one pipeline for
 * onboarding and the in-app Verify page).
 *
 * The admin-side helpers that used to be here (listing pending requests,
 * reading the ID photo URL, and approving/rejecting with a client-side
 * transaction that set users/{uid}.verifiedCampus) were removed in Phase 2:
 * they were privileged writes straight from the browser, which the
 * Firestore/Storage rules always deny. Admin review is server-authorized
 * only — adminListVerificationRequests / adminGetVerificationDocumentUrl /
 * adminReviewVerificationRequest behind a device-bound admin session.
 */
export {}
