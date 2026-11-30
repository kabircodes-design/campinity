import { useState } from 'react'
import { CreditCard, Mail, Upload } from 'lucide-react'
import Button from './Button.jsx'
import Input from './Input.jsx'
import AuthNotice from './AuthNotice.jsx'
import { auth } from '../../firebase/firebase.js'
import { createVerificationRequest, getUserProfile, setCampusVerification } from '../utils/userProfile.js'
import { uploadStudentId } from '../utils/storage.js'
import { validateEmail } from '../validation/authValidation.js'
import { sanitizeEmail } from '../utils/sanitize.js'

/**
 * The two verification-method option cards (college email + college ID
 * upload) — the exact verification logic and UI from
 * CampusVerificationPage.jsx, extracted so it can also be embedded
 * inside CampusVerificationModal.jsx without duplicating any Firebase
 * code.
 *
 * SECURITY FIX: the college-email path used to write verifiedCampus:
 * true directly from this client component the instant a
 * well-formed-but-unverified email string was typed in — no domain
 * check, no confirmation code, no admin involved at all. Any signed-in
 * user could self-verify by visiting /verify-college and typing any
 * syntactically valid email. Firestore's own users/{uid} update rule
 * had no restriction on this field either, so this wasn't just a UI
 * bug — a client could reach the same result with a raw Firestore
 * write, bypassing this component entirely (see firestore.rules for
 * the matching backend fix). Both methods now do the SAME thing:
 * submit a verificationRequests entry and leave verifiedCampus at
 * false, exactly like the college-ID path already did — an admin must
 * approve it (adminSetUserVerification / adminReviewVerificationRequest,
 * Cloud Functions using the Admin SDK) before verifiedCampus can ever
 * become true. `onVerified(method)` now always means "request
 * submitted," never "verified" — see CampusVerificationPage.jsx's own
 * updated handleVerified for how that's reflected in the UI.
 */
export default function CampusVerificationOptions({ onVerified }) {
  const [collegeEmail, setCollegeEmail] = useState('')
  const [emailError, setEmailError] = useState('')
  const [emailSubmitting, setEmailSubmitting] = useState(false)
  const [emailStatusMsg, setEmailStatusMsg] = useState('')

  const [idFile, setIdFile] = useState(null)
  const [idSubmitting, setIdSubmitting] = useState(false)
  const [idStatusMsg, setIdStatusMsg] = useState('')

  const [formError, setFormError] = useState('')

  const handleVerifyCollegeEmail = async (event) => {
    event.preventDefault()
    const clean = sanitizeEmail(collegeEmail)
    const error = validateEmail(clean)
    setEmailError(error)
    if (error || emailSubmitting || !auth.currentUser) return

    setEmailSubmitting(true)
    setFormError('')
    try {
      const uid = auth.currentUser.uid
      const profile = await getUserProfile(uid)

      // Never verifiedCampus: true here — a real email-domain check
      // (or a sent confirmation code) belongs in a trusted backend,
      // which doesn't exist yet. Until it does, this method goes
      // through the same admin-reviewed request queue as the ID-card
      // path, not an instant self-grant.
      await setCampusVerification(uid, {
        verifiedCampus: false,
        verificationMethod: 'college_email',
        verificationStatus: 'pending'
      })

      await createVerificationRequest({
        uid,
        name: profile?.fullName || auth.currentUser.displayName || '',
        college: profile?.college || '',
        collegeEmail: clean,
        verificationMethod: 'college_email'
      })

      setEmailStatusMsg('Verification pending — usually reviewed within 24 hours.')
      onVerified?.('college_email')
    } catch (err) {
      setFormError(err?.message || 'Could not submit right now. Please try again.')
    } finally {
      setEmailSubmitting(false)
    }
  }

  const handleUploadId = async () => {
    if (!idFile || idSubmitting || !auth.currentUser) return
    setIdSubmitting(true)
    setFormError('')
    try {
      const uid = auth.currentUser.uid
      const idCardUrl = await uploadStudentId(uid, idFile)
      const profile = await getUserProfile(uid)

      await setCampusVerification(uid, {
        verifiedCampus: false,
        verificationMethod: 'college_id',
        verificationStatus: 'pending'
      })

      await createVerificationRequest({
        uid,
        name: profile?.fullName || auth.currentUser.displayName || '',
        college: profile?.college || '',
        idCardUrl,
        verificationMethod: 'college_id'
      })

      setIdStatusMsg('Verification pending — usually reviewed within 24 hours.')
      onVerified?.('college_id')
    } catch (err) {
      setFormError(err?.message || 'Could not submit right now. Please try again.')
    } finally {
      setIdSubmitting(false)
    }
  }

  return (
    <div className="space-y-5">
      {formError && (
        <AuthNotice tone="error">{formError}</AuthNotice>
      )}

      {/* Option 1 — college email */}
      <div className="au-subpanel p-4 sm:p-5">
        <div className="flex items-center gap-3 mb-4">
          <div className="au-icon-tile !w-9 !h-9 !rounded-xl">
            <Mail className="w-4 h-4" strokeWidth={1.8} />
          </div>
          <p className="text-[14.5px] font-semibold au-strong">Verify using college email</p>
        </div>

        <form onSubmit={handleVerifyCollegeEmail} noValidate className="space-y-3">
          <Input
            id="college-email"
            label="College email"
            type="email"
            inputMode="email"
            autoComplete="email"
            placeholder="abc123@college.edu"
            value={collegeEmail}
            onChange={(e) => {
              setCollegeEmail(e.target.value)
              if (emailError) setEmailError('')
            }}
            error={emailError}
            disabled={emailSubmitting || !!emailStatusMsg}
            required
          />
          {emailStatusMsg && (
            <AuthNotice tone="success">{emailStatusMsg}</AuthNotice>
          )}
          <Button type="submit" loading={emailSubmitting} disabled={!!emailStatusMsg}>
            Submit for review
          </Button>
        </form>
      </div>

      {/* Option 2 — college ID upload */}
      <div className="au-subpanel p-4 sm:p-5">
        <div className="flex items-center gap-3 mb-4">
          <div className="au-icon-tile !w-9 !h-9 !rounded-xl">
            <CreditCard className="w-4 h-4" strokeWidth={1.8} />
          </div>
          <p className="text-[14.5px] font-semibold au-strong">Verify using college ID card</p>
        </div>

        <label
          htmlFor="id-upload"
          className="flex items-center gap-3 rounded-[14px] border border-dashed border-[color:var(--au-input-line)] bg-[color:var(--au-input-bg)] px-4 py-3.5 cursor-pointer transition-colors duration-200 hover:border-[color:var(--au-focus)] focus-within:border-[color:var(--au-focus)] focus-within:shadow-[0_0_0_4px_var(--au-ring)]"
        >
          <Upload className="w-4 h-4 au-faint flex-shrink-0" strokeWidth={1.8} />
          <span className="text-[13.5px] au-muted truncate">
            {idFile ? idFile.name : 'Upload front side of college ID'}
          </span>
          <input
            id="id-upload"
            type="file"
            accept="image/*"
            className="sr-only"
            onChange={(e) => setIdFile(e.target.files?.[0] || null)}
          />
        </label>

        {idStatusMsg && (
          <AuthNotice tone="success" className="mt-3">{idStatusMsg}</AuthNotice>
        )}

        <Button
          type="button"
          variant="secondary"
          className="mt-3"
          onClick={handleUploadId}
          loading={idSubmitting}
          disabled={!idFile || !!idStatusMsg}
        >
          Submit for review
        </Button>
      </div>
    </div>
  )
}