import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import AuthLayout from '../components/AuthLayout.jsx'
import CampusVerificationOptions from '../components/CampusVerificationOptions.jsx'
import AuthNotice from '../components/AuthNotice.jsx'
import { auth } from '../../firebase/firebase.js'
import { setCampusVerification } from '../utils/userProfile.js'

export default function CampusVerificationPage() {
  const navigate = useNavigate()

  const [skipping, setSkipping] = useState(false)
  const [skipError, setSkipError] = useState('')

  const handleSkip = async () => {
    if (skipping || !auth.currentUser) return
    setSkipping(true)
    setSkipError('')
    try {
      await setCampusVerification(auth.currentUser.uid, {
        verifiedCampus: false,
        verificationMethod: 'skipped',
        verificationStatus: 'not_started'
      })
      navigate('/create-profile')
    } catch (err) {
      setSkipError(err?.message || 'Could not skip right now. Please try again.')
    } finally {
      setSkipping(false)
    }
  }

  // Both methods now submit a request for admin review instead of
  // granting verification instantly (see CampusVerificationOptions.jsx's
  // own comment for the security reasoning) — neither one navigates
  // away on its own anymore. CampusVerificationOptions already shows
  // its own "pending" message and stays on this screen for both paths;
  // the user moves on via the existing Skip action below, same as
  // someone who hasn't verified at all yet.
  const handleVerified = () => {}

  return (
    <AuthLayout
      eyebrow="Campus verification"
      title="Verify you're a real student"
      subtitle="Choose one method. An admin reviews it — usually within 24 hours."
      footer={
        <button
          type="button"
          onClick={handleSkip}
          disabled={skipping}
          className="au-text-btn"
        >
          {skipping ? 'Skipping…' : 'Skip for now'}
        </button>
      }
    >
      {skipError && (
        <AuthNotice tone="error" className="mb-5">
          {skipError}
        </AuthNotice>
      )}
      <CampusVerificationOptions onVerified={handleVerified} />
    </AuthLayout>
  )
}