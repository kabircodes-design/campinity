import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'
import Loader from '../auth/components/Loader.jsx'
import { auth } from '../firebase/firebase.js'
import { getUserProfile } from '../firebase/profileService.js'
import IdVerificationForm from '../verification/IdVerificationForm.jsx'

/**
 * In-app campus verification (Verify / "Get Campus Verified"): a photo of
 * the student's college ID, reviewed by hand by the Campinity team. Same
 * pipeline and form as onboarding (src/verification/) — never an automatic
 * check, never a second upload while one is already under review.
 */
export default function VerifyCollegePage() {
  const navigate = useNavigate()
  const uid = auth.currentUser?.uid || null
  const [collegeId, setCollegeId] = useState(null)
  const [ready, setReady] = useState(false)

  useEffect(() => {
    if (!uid) {
      setReady(true)
      return
    }
    getUserProfile(uid)
      .then((profile) => setCollegeId(profile?.collegeId || null))
      .catch(() => {})
      .finally(() => setReady(true))
  }, [uid])

  return (
    <div className="min-h-screen w-full max-w-[100vw] overflow-x-hidden bg-gray-50 dark:bg-[#09090f]">
      <div className="mx-auto max-w-[480px] lg:max-w-[520px] bg-white dark:bg-[#11131a] min-h-screen lg:shadow-sm">
        <header className="sticky top-0 z-40 bg-white/95 dark:bg-[#11131a]/95 backdrop-blur-md border-b border-gray-100 dark:border-white/10">
          <div className="h-14 flex items-center gap-2 px-3">
            <button
              type="button"
              aria-label="Back"
              onClick={() => navigate(-1)}
              className="w-9 h-9 rounded-full flex items-center justify-center text-gray-500 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-white/10 transition-all duration-300"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <span className="text-base font-bold tracking-tight text-gray-900 dark:text-gray-50">Campus Verification</span>
          </div>
        </header>

        <main className="px-4 py-6">
          {!ready ? (
            <div className="flex justify-center py-16">
              <Loader size="lg" tone="dark" />
            </div>
          ) : (
            <IdVerificationForm
              uid={uid}
              collegeId={collegeId}
              variant="app"
              renderActions={(st) =>
                st.phase === 'pending' || st.phase === 'verified' ? (
                  <button
                    type="button"
                    onClick={() => navigate(-1)}
                    className="w-full rounded-full bg-blue-600 text-white text-sm font-semibold py-3 hover:bg-blue-700 transition-all duration-300"
                  >
                    Done
                  </button>
                ) : null
              }
            />
          )}
        </main>
      </div>
    </div>
  )
}
