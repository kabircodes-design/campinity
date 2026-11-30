/**
 * ONE-OFF, OWNER-RUN, DRY RUN BY DEFAULT — make onboarding ID submissions
 * visible to the Campinity team's review queue.
 *
 * Why: before the unified ID pipeline (src/verification/), the onboarding
 * step wrote verificationRequests with `submittedAt` (not `createdAt`) and a
 * download URL (`idCardUrl`, file at studentIds/{uid}) instead of a
 * `documentPath`. The review queue (adminListVerificationRequests) orders by
 * createdAt and opens documentPath, so those requests were never listed.
 * Read-only production count on 2026-11-30: 1 such request, status pending.
 *
 * What --apply does, per pending request that has submittedAt but no
 * createdAt/documentPath, and only if studentIds/{uid} still exists:
 *   createdAt    = submittedAt          (keeps the real submission time)
 *   documentPath = 'studentIds/{uid}'   (the file the user uploaded)
 * Nothing else changes: status stays 'pending', nobody is approved, no
 * user profile is touched, nothing is deleted.
 *
 * Alternative with no data change: the user re-submits from the app; the new
 * pipeline does not block on a legacy request.
 *
 * Usage (from functions/functions, with owner credentials, e.g.
 * GOOGLE_APPLICATION_CREDENTIALS or `gcloud auth application-default login`):
 *   node ../scripts/migrate-onboarding-verification-requests.cjs            # dry run
 *   node ../scripts/migrate-onboarding-verification-requests.cjs --apply    # writes
 */
const path = require('path')
const admin = require(path.join(__dirname, '../functions/node_modules/firebase-admin'))

const PROJECT = process.env.GCLOUD_PROJECT || 'campinity-app'
const APPLY = process.argv.includes('--apply')

admin.initializeApp({ projectId: PROJECT, storageBucket: `${PROJECT}.firebasestorage.app` })
const db = admin.firestore()
const bucket = admin.storage().bucket()

;(async () => {
  const snap = await db.collection('verificationRequests').where('status', '==', 'pending').get()
  const legacy = snap.docs.filter((d) => {
    const x = d.data()
    return x.submittedAt && !x.createdAt && !x.documentPath && typeof x.uid === 'string'
  })
  console.log(`${APPLY ? 'APPLY' : 'DRY RUN'} — project ${PROJECT}: ${snap.size} pending request(s), ${legacy.length} legacy onboarding request(s).`)
  for (const d of legacy) {
    const { uid, submittedAt } = d.data()
    const documentPath = `studentIds/${uid}`
    const [exists] = await bucket.file(documentPath).exists()
    if (!exists) {
      console.log(`  ${d.id}: file ${documentPath} is missing — skipped (ask the user to re-submit).`)
      continue
    }
    console.log(`  ${d.id}: set createdAt=${submittedAt.toDate().toISOString()} documentPath=${documentPath}`)
    if (APPLY) await d.ref.update({ createdAt: submittedAt, documentPath })
  }
  console.log(APPLY ? 'Done.' : 'Dry run only — nothing was written. Re-run with --apply after owner approval.')
})().catch((e) => {
  console.error('Failed:', e.message)
  process.exit(1)
})
