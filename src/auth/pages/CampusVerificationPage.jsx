import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import AuthLayout from '../components/AuthLayout.jsx'
import CampusVerificationOptions from '../components/CampusVerificationOptions.jsx'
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
      themeSource="app"
      eyebrow="Campus verified"
      title="Verify you're a real student"
      subtitle="Choose one verification method."
      footer={
        <button
          type="button"
          onClick={handleSkip}
          disabled={skipping}
          className="font-semibold text-ink-soft hover:text-ink dark:text-gray-400 dark:hover:text-gray-50 transition-colors duration-200 disabled:opacity-50"
        >
          {skipping ? 'Skipping…' : 'Skip for now'}
        </button>
      }
    >
      {skipError && (
        <p role="alert" className="mb-5 rounded-xl2 bg-red-50 border border-red-200 text-red-600 dark:bg-red-500/10 dark:border-red-500/30 dark:text-red-400 text-[13px] px-4 py-3">
          {skipError}
        </p>
      )}
      <CampusVerificationOptions onVerified={handleVerified} />
    </AuthLayout>
  )
}