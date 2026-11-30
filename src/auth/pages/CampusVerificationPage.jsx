import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowRight } from 'lucide-react'
import AuthLayout from '../components/AuthLayout.jsx'
import AuthNotice from '../components/AuthNotice.jsx'
import { auth } from '../../firebase/firebase.js'
import { setCampusVerification } from '../utils/userProfile.js'
import IdVerificationForm from '../../verification/IdVerificationForm.jsx'

/**
 * Onboarding step: verify with a photo of your college/student ID card
 * (reviewed by hand by the Campinity team) — or skip and do it later from
 * the app. Uses the SAME pipeline as the in-app Verify page
 * (src/verification/), so an ID submitted here reaches the review queue.
 *
 * After a submission the user moves on with "Continue" — which must NOT
 * write anything: the old flow's only way forward was "Skip for now", which
 * overwrote the just-submitted status with verificationMethod 'skipped'.
 */
export default function CampusVerificationPage() {
  const navigate = useNavigate()
  const uid = auth.currentUser?.uid || null

  const [skipping, setSkipping] = useState(false)
  const [skipError, setSkipError] = useState('')
  const [phase, setPhase] = useState('loading')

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

  const submittedOrVerified = phase === 'pending' || phase === 'verified'

  return (
    <AuthLayout
      eyebrow="Campus verification"
      title="Verify you're a real student"
      subtitle="Upload a photo of your college ID card. The Campinity team reviews it by hand."
      footer={
        submittedOrVerified || phase === 'uploading' ? null : (
          <button type="button" onClick={handleSkip} disabled={skipping} className="au-text-btn">
            {skipping ? 'Skipping…' : 'Skip for now — verify later in the app'}
          </button>
        )
      }
    >
      {skipError && (
        <AuthNotice tone="error" className="mb-5">
          {skipError}
        </AuthNotice>
      )}
      <IdVerificationForm
        uid={uid}
        variant="auth"
        onStateChange={(st) => setPhase(st.phase)}
        renderActions={(st) =>
          st.phase === 'pending' || st.phase === 'verified' ? (
            <button type="button" className="au-btn au-btn--primary" onClick={() => navigate('/create-profile')}>
              Continue <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </button>
          ) : null
        }
      />
    </AuthLayout>
  )
}
