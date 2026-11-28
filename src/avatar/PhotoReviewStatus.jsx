import { useEffect, useState } from 'react'
import { Clock3, XCircle } from 'lucide-react'
import { cancelPhotoReview, photoReviewErrorMessage, subscribeToPhotoReviewStatus } from '../moderation/imageModeration.js'

/**
 * Phase 4A: the student's own profile-photo review status (Edit Profile,
 * onboarding, campus avatar). Pending -> "appears after Admin approval" +
 * Cancel; rejected -> the Admin's reason + "submit a different one".
 * Approved / cancelled / never submitted -> nothing.
 */
export default function PhotoReviewStatus({ uid, target = 'photo', className = '' }) {
  const [status, setStatus] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => subscribeToPhotoReviewStatus(uid, target, setStatus), [uid, target])

  const label = target === 'campusAvatar' ? 'avatar' : 'photo'
  if (!status || (status.status !== 'pending' && status.status !== 'rejected')) return null

  const cancel = async () => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await cancelPhotoReview(target)
    } catch (err) {
      setError(photoReviewErrorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  if (status.status === 'pending') {
    return (
      <div role="status" data-testid="photo-review-pending" className={`flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-[12.5px] text-amber-900 ${className}`}>
        <Clock3 className="w-4 h-4 flex-shrink-0 mt-px" aria-hidden="true" />
        <div className="flex-1 min-w-0">
          <p className="font-semibold">Your new {label} is waiting for review</p>
          <p className="mt-0.5">It will appear on your profile after an Admin approves it. Your current {label} stays until then.</p>
          {error && <p role="alert" className="mt-1 text-red-700">{error}</p>}
        </div>
        <button type="button" onClick={cancel} disabled={busy} className="flex-shrink-0 rounded-lg px-2 py-1 text-[12px] font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-60">
          {busy ? 'Cancelling…' : 'Cancel'}
        </button>
      </div>
    )
  }

  return (
    <div role="status" data-testid="photo-review-rejected" className={`flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2.5 text-[12.5px] text-red-900 ${className}`}>
      <XCircle className="w-4 h-4 flex-shrink-0 mt-px" aria-hidden="true" />
      <div className="flex-1 min-w-0">
        <p className="font-semibold">Your new {label} wasn't approved</p>
        {status.rejectionReason && <p className="mt-0.5">Reason: {status.rejectionReason}</p>}
        <p className="mt-0.5">You can submit a different one.</p>
      </div>
    </div>
  )
}
