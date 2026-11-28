import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Clock3, ImagePlus, RotateCcw, Trash2, X, XCircle } from 'lucide-react'
import { auth } from '../firebase/firebase.js'
import { useImageCropper } from '../media/useImageCropper.jsx'
import { uploadToQuarantineWithProgress } from '../avatar/quarantineUpload.js'
import { cancelEntityPhotoReview, photoReviewErrorMessage, submitEntityPhotoForReview, subscribeToEntityPhotoStatus } from '../moderation/imageModeration.js'
import { useBackToClose } from '../navigation/overlayBackStack.js'
import { CONNECTIVITY_MESSAGES, isDeviceOffline } from '../net/connectivity.js'
import { CommunityAvatar, GroupAvatar } from './EntityAvatar.jsx'

export const ENTITY_PHOTO_MAX_BYTES = 15 * 1024 * 1024
export const ENTITY_PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp']

/** Pure: validates a picked file before the cropper opens. '' = fine. */
export function entityPhotoFileProblem(file) {
  if (!file) return 'No file selected.'
  if (!ENTITY_PHOTO_TYPES.includes(file.type)) return "That file type isn't supported. Try a JPG, PNG or WEBP."
  if (file.size > ENTITY_PHOTO_MAX_BYTES) return 'That image is too large. Try one under 15 MB.'
  return ''
}

const NOUN = { community: 'community picture', club: 'club picture', group: 'group photo' }

/**
 * Change the profile picture of a Community, Club or Group (managers only —
 * the server enforces it again). The picture is cropped to a 512×512 square
 * with the shared cropper, uploaded to the uploader's private quarantine and
 * sent for MANUAL Admin review. Nothing changes on the entity until an Admin
 * approves it: the current picture (or the default avatar) stays meanwhile,
 * and a rejected picture never replaces it.
 *
 * props: target 'communityIcon' | 'groupAvatar'; entityKind 'community' |
 * 'club' | 'group'; currentSource (community.icon URL / chat.groupAvatar
 * path); onRemove: async () => void (clears the field; optional).
 */
export default function EntityPhotoSheet({ open, onClose, target, entityId, entityKind = 'community', entityName = '', currentSource = '', onRemove }) {
  useBackToClose(open, onClose)
  const [cropperUI, cropImage] = useImageCropper()
  const fileInputRef = useRef(null)
  const abortRef = useRef(null)
  const [status, setStatus] = useState(null)
  const [stage, setStage] = useState('idle') // idle | preview | uploading | sent | error
  const [cropped, setCropped] = useState(null) // { blob, url }
  const [progress, setProgress] = useState(0)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const noun = NOUN[entityKind] || 'picture'

  useEffect(() => (open ? subscribeToEntityPhotoStatus(target, entityId, setStatus) : undefined), [open, target, entityId])
  // A decision that arrives while the sheet is still open (after "Sent for
  // review") is shown straight away — device finding: it kept saying "sent".
  const decided = status && status.status !== 'pending' ? `${status.status}:${status.submissionId || ''}` : ''
  useEffect(() => {
    if (decided) setStage((s) => (s === 'sent' ? 'idle' : s))
  }, [decided])
  useEffect(() => () => { if (cropped?.url) URL.revokeObjectURL(cropped.url) }, [cropped])
  useEffect(() => {
    if (!open) {
      abortRef.current?.abort()
      setStage('idle')
      setCropped(null)
      setProgress(0)
      setMessage('')
    }
  }, [open])

  if (!open) return null

  const pick = () => fileInputRef.current?.click()
  const onFile = async (event) => {
    const raw = event.target.files?.[0]
    event.target.value = ''
    if (!raw) return
    const problem = entityPhotoFileProblem(raw)
    if (problem) {
      setMessage(problem)
      setStage('error')
      return
    }
    const file = await cropImage(raw, 'avatar', { title: `Adjust the ${noun}` })
    if (!file) return // cropper cancelled
    setCropped({ blob: file, url: URL.createObjectURL(file) })
    setMessage('')
    setStage('preview')
  }

  const send = async () => {
    if (!cropped || stage === 'uploading') return
    // Storage would otherwise keep retrying silently while offline (device
    // finding) — say so at once, and keep the picture for "Try again".
    if (isDeviceOffline()) {
      setMessage(CONNECTIVITY_MESSAGES.offline)
      setStage('error')
      return
    }
    const uid = auth.currentUser?.uid
    const controller = new AbortController()
    abortRef.current = controller
    let wentOffline = false
    const onOffline = () => {
      wentOffline = true
      controller.abort()
    }
    window.addEventListener('offline', onOffline)
    setStage('uploading')
    setProgress(0)
    setMessage('')
    try {
      const quarantinePath = await uploadToQuarantineWithProgress(uid, cropped.blob, { onProgress: setProgress, signal: controller.signal })
      await submitEntityPhotoForReview({ quarantinePath, target, entityId })
      setStage('sent')
    } catch (err) {
      if (err?.code === 'storage/canceled' && !wentOffline) {
        setStage('preview')
        return
      }
      setMessage(wentOffline ? CONNECTIVITY_MESSAGES.offline : photoReviewErrorMessage(err))
      setStage('error')
    } finally {
      window.removeEventListener('offline', onOffline)
      abortRef.current = null
    }
  }

  const withdraw = async () => {
    if (busy) return
    setBusy(true)
    setMessage('')
    try {
      await cancelEntityPhotoReview(target, entityId)
    } catch (err) {
      setMessage(photoReviewErrorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const remove = async () => {
    if (busy || !onRemove) return
    if (!window.confirm(`Remove the ${noun}? Everyone will see the default picture.`)) return
    setBusy(true)
    setMessage('')
    try {
      await onRemove()
    } catch (err) {
      setMessage(photoReviewErrorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const avatar = (src, size = 'w-24 h-24') =>
    entityKind === 'group' && !/^(blob:|https?:)/.test(src || '')
      ? <GroupAvatar source={src} className={size} iconClassName="w-9 h-9" />
      : <CommunityAvatar src={src} name={entityName} seed={entityId} className={size} rounded={entityKind === 'group' ? 'rounded-full' : 'rounded-3xl'} textClassName="text-3xl" />

  const pending = status?.status === 'pending'
  const rejected = status?.status === 'rejected'

  return createPortal(
    <>
      <div className="fixed inset-0 z-[9998] flex items-end sm:items-center justify-center" role="dialog" aria-modal="true" aria-labelledby="entity-photo-title" data-testid="entity-photo-sheet">
        <button type="button" aria-label="Close" onClick={onClose} className="absolute inset-0 bg-black/40" />
        <div className="relative w-full sm:max-w-sm rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#151821] p-5 pb-[calc(var(--app-safe-bottom)+2rem)] sm:pb-5 shadow-xl">
          <div className="flex items-center justify-between">
            <h2 id="entity-photo-title" className="text-base font-bold text-gray-900 dark:text-gray-50 capitalize">{noun}</h2>
            <button type="button" onClick={onClose} aria-label="Close" className="w-9 h-9 -mr-2 rounded-full flex items-center justify-center text-gray-500 hover:bg-gray-100 dark:hover:bg-white/10"><X className="w-5 h-5" /></button>
          </div>

          <div className="mt-4 flex flex-col items-center text-center">
            {stage === 'preview' || stage === 'uploading' || (stage === 'error' && cropped) ? avatar(cropped?.url) : avatar(currentSource)}
            {stage === 'preview' && <p className="mt-3 text-[13px] text-gray-500 dark:text-gray-400">This is how it will look. It's sent to Campinity for review before anyone sees it.</p>}
            {stage === 'idle' && !pending && <p className="mt-3 text-[13px] text-gray-500 dark:text-gray-400">{currentSource ? `This is the current ${noun}.` : `No ${noun} yet — everyone sees the default.`}</p>}
          </div>

          {pending && stage !== 'uploading' && stage !== 'preview' && (
            <div role="status" data-testid="entity-photo-pending" className="mt-4 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-[12.5px] text-amber-900">
              <Clock3 className="w-4 h-4 flex-shrink-0 mt-px" aria-hidden="true" />
              <div className="flex-1 min-w-0">
                <p className="font-semibold">A new {noun} is waiting for review</p>
                <p className="mt-0.5">The current one stays until an Admin approves it.</p>
              </div>
              <button type="button" onClick={withdraw} disabled={busy} className="flex-shrink-0 rounded-lg px-2 py-1 text-[12px] font-semibold hover:bg-amber-100 disabled:opacity-60">{busy ? 'Withdrawing…' : 'Withdraw'}</button>
            </div>
          )}
          {rejected && stage === 'idle' && (
            <div role="status" data-testid="entity-photo-rejected" className="mt-4 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2.5 text-[12.5px] text-red-900">
              <XCircle className="w-4 h-4 flex-shrink-0 mt-px" aria-hidden="true" />
              <div className="flex-1 min-w-0">
                <p className="font-semibold">The last {noun} wasn't approved</p>
                {status.rejectionReason && <p className="mt-0.5">Reason: {status.rejectionReason}</p>}
                <p className="mt-0.5">You can choose a different one.</p>
              </div>
            </div>
          )}
          {stage === 'sent' && (
            <p role="status" data-testid="entity-photo-sent" className="mt-4 rounded-xl border border-blue-100 bg-blue-50 px-3 py-2.5 text-[12.5px] text-blue-900">
              Sent for review. The current {noun} stays until an Admin approves the new one.
            </p>
          )}
          {stage === 'uploading' && (
            <div className="mt-4" data-testid="entity-photo-progress">
              <div className="h-2 rounded-full bg-gray-100 dark:bg-white/10 overflow-hidden" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)} aria-label="Uploading">
                <div className="h-full bg-blue-600 transition-[width] duration-200" style={{ width: `${Math.max(4, Math.round(progress * 100))}%` }} />
              </div>
              <p className="mt-1.5 text-[12px] text-gray-500">Uploading… {Math.round(progress * 100)}%</p>
            </div>
          )}
          {message && <p role="alert" className="mt-3 text-[12.5px] text-red-600">{message}</p>}

          <div className="mt-5 grid gap-2">
            {stage === 'preview' && (
              <>
                <button type="button" onClick={send} className="w-full rounded-full bg-blue-600 py-3 text-sm font-semibold text-white active:scale-[0.98]">Send for review</button>
                <button type="button" onClick={pick} className="w-full rounded-full border border-gray-200 dark:border-white/15 py-3 text-sm font-semibold text-gray-800 dark:text-gray-100">Choose another</button>
              </>
            )}
            {stage === 'uploading' && (
              <button type="button" onClick={() => abortRef.current?.abort()} className="w-full rounded-full border border-gray-200 dark:border-white/15 py-3 text-sm font-semibold text-gray-800 dark:text-gray-100">Cancel upload</button>
            )}
            {stage === 'error' && cropped && (
              <button type="button" onClick={send} className="w-full rounded-full bg-blue-600 py-3 text-sm font-semibold text-white inline-flex items-center justify-center gap-2"><RotateCcw className="w-4 h-4" />Try again</button>
            )}
            {(stage === 'idle' || stage === 'sent' || stage === 'error') && (
              <button type="button" onClick={pick} className={`w-full rounded-full py-3 text-sm font-semibold inline-flex items-center justify-center gap-2 ${stage === 'error' && cropped ? 'border border-gray-200 dark:border-white/15 text-gray-800 dark:text-gray-100' : 'bg-blue-600 text-white'}`}>
                <ImagePlus className="w-4 h-4" />{pending ? `Choose a different ${noun}` : `Choose a new ${noun}`}
              </button>
            )}
            {stage === 'idle' && currentSource && onRemove && (
              <button type="button" onClick={remove} disabled={busy} className="w-full rounded-full py-3 text-sm font-semibold text-red-600 inline-flex items-center justify-center gap-2 hover:bg-red-50 disabled:opacity-60"><Trash2 className="w-4 h-4" />Remove {noun}</button>
            )}
          </div>
          <input ref={fileInputRef} type="file" accept={ENTITY_PHOTO_TYPES.join(',')} className="hidden" onChange={onFile} data-testid="entity-photo-input" />
        </div>
      </div>
      {cropperUI}
    </>,
    document.body
  )
}
