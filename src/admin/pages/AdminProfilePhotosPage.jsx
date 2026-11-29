import { useCallback, useEffect, useRef, useState } from 'react'
import { Check, ImageOff, X } from 'lucide-react'
import { useAdminSession } from '../hooks/useAdminSession.jsx'
import { useOptionalAdminWorkspace } from '../hooks/useAdminWorkspace.jsx'
import { callAdmin } from '../services/adminCallable.js'
import AdminToast from '../components/AdminToast.jsx'
import LegalHoldControl from '../components/LegalHoldControl.jsx'
import { Badge, Button, Drawer, EmptyState, ErrorState, KeyValue, PageHeader, Skeleton, fmtDateTime, fmtRelative } from '../components/ui.jsx'

/**
 * Phase 4A — Profile-photo review queue (manual moderation; no automated
 * provider). Students' new profile photos and selfie-based campus avatars
 * stay private (server-only storage) until an Admin approves them here.
 * Every call goes through the device-bound Admin session (callAdmin);
 * previews are fetched as data URLs by the server, never public links.
 * Approve publishes the photo and updates the profile (server-side);
 * Reject needs a reason, which the student sees. Every decision is
 * written to the Admin audit log by the server.
 */
const TABS = [
  ['pending', 'Pending'],
  ['approved', 'Approved'],
  ['rejected', 'Rejected'],
  ['cancelled', 'Cancelled']
]
const TONE = { pending: 'amber', approved: 'emerald', rejected: 'rose', cancelled: 'gray' }
const TARGET_LABEL = { photo: 'Profile photo', campusAvatar: 'Campus avatar (from a selfie)', communityIcon: 'Community picture', groupAvatar: 'Group photo' }
// Community / Club / Group pictures: which kind of entity it is, unmistakably.
const ENTITY_LABEL = { community: 'Community', club: 'Club', group: 'Group' }
const ENTITY_TONE = { community: 'blue', club: 'purple', group: 'emerald' }
const CANCEL_LABEL = { replaced: 'Replaced by a newer photo', 'entity-deleted': 'The community or group was deleted', 'submitter-not-manager': 'The submitter is no longer a manager' }
export const submissionTitle = (it) => (it.entity ? `${ENTITY_LABEL[it.entity.kind] || 'Entity'} picture` : TARGET_LABEL[it.target] || 'Photo')
const handleOf = (u) => (u.username ? ` (@${u.username})` : '')

// Only the newest request may update a list (fast tab switches).
function useLatestRequest() {
  const seq = useRef(0)
  return useCallback(() => {
    const ticket = ++seq.current
    return () => ticket === seq.current
  }, [])
}

export default function AdminProfilePhotosPage() {
  const { sessionToken } = useAdminSession()
  const [status, setStatus] = useState('pending')
  const [items, setItems] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [open, setOpen] = useState(null)
  const [toast, setToast] = useState(null)
  const nextRequest = useLatestRequest()
  // A tapped Admin push opens that submission once the pending list has loaded.
  const params = useOptionalAdminWorkspace()?.params
  const focusRef = useRef(params?.focusId || null)
  useEffect(() => {
    if (!focusRef.current || !items.length) return
    const hit = items.find((it) => it.id === focusRef.current)
    if (hit) {
      focusRef.current = null
      setOpen(hit)
    }
  }, [items])

  const load = useCallback(() => {
    const isLatest = nextRequest()
    setLoading(true)
    setError('')
    setItems([])
    callAdmin('adminListPhotoSubmissions', { sessionToken, status, pageSize: 50 })
      .then((d) => { if (isLatest()) setItems(d?.items || []) })
      .catch((err) => { if (isLatest()) setError(err?.message || 'Could not load photo submissions.') })
      .finally(() => { if (isLatest()) setLoading(false) })
  }, [sessionToken, status, nextRequest])
  useEffect(load, [load])

  return (
    <div>
      <PageHeader
        title="Profile photos"
        description="New profile photos and campus avatars are private until you approve them. Opening a submission never changes it — only Approve or Reject does."
      />
      <div className="flex gap-1 overflow-x-auto border-b border-gray-100 mb-5" role="tablist">
        {TABS.map(([key, label]) => (
          <button key={key} type="button" role="tab" aria-selected={status === key} onClick={() => setStatus(key)}
            className={`px-3 py-2 text-sm font-semibold border-b-2 -mb-px ${status === key ? 'border-blue-600 text-blue-700' : 'border-transparent text-gray-500 hover:text-gray-700'}`}>
            {label}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="space-y-2.5">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-[72px]" />)}</div>
      ) : error ? (
        <ErrorState message={error} onRetry={load} />
      ) : items.length === 0 ? (
        <EmptyState icon={ImageOff} title={status === 'pending' ? "You're all caught up." : 'Nothing here yet.'} description={status === 'pending' ? 'No photos are waiting for review.' : null} />
      ) : (
        <div className="space-y-2.5">
          {items.map((it) => (
            <button key={it.id} type="button" onClick={() => setOpen(it)} data-testid="photo-submission-row"
              className="w-full text-left rounded-xl border border-gray-100 bg-white p-4 hover:border-gray-200 transition-all duration-200">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  {it.entity ? (
                    <>
                      <p className="flex items-center gap-2 text-sm font-semibold text-gray-900">
                        <span data-testid="photo-entity-kind"><Badge tone={ENTITY_TONE[it.entity.kind] || 'gray'}>{ENTITY_LABEL[it.entity.kind] || it.entity.kind}</Badge></span>
                        <span className="truncate">{it.entity.name || (it.entity.exists ? 'Unnamed' : 'Deleted')}</span>
                      </p>
                      <p className="text-xs text-gray-400">Submitted by {it.submitter.displayName || 'Unnamed user'}{handleOf(it.submitter)}</p>
                    </>
                  ) : (
                    <>
                      <p className="text-sm font-semibold text-gray-900">{it.submitter.displayName || 'Unnamed user'}</p>
                      <p className="text-xs text-gray-400">{it.submitter.username ? `@${it.submitter.username}` : it.uid}{it.submitter.college ? ` · ${it.submitter.college}` : ''}</p>
                    </>
                  )}
                  <p className="mt-1 text-xs text-gray-500">{submissionTitle(it)} · submitted {fmtRelative(it.createdAtMs)}</p>
                </div>
                <Badge tone={TONE[it.status] || 'gray'}>{it.status}</Badge>
              </div>
            </button>
          ))}
        </div>
      )}

      {open && (
        <ReviewDrawer
          sessionToken={sessionToken}
          item={open}
          onClose={() => setOpen(null)}
          onDecided={(decision) => {
            setItems((prev) => prev.filter((x) => x.id !== open.id))
            setOpen(null)
            setToast({ tone: 'success', message: decision === 'approved' ? 'Photo approved and published.' : 'Photo rejected.' })
          }}
          onError={(message) => setToast({ tone: 'error', message })}
        />
      )}
      <AdminToast toast={toast} onDismiss={() => setToast(null)} />
    </div>
  )
}

function ReviewDrawer({ sessionToken, item, onClose, onDecided, onError }) {
  const [preview, setPreview] = useState({ loading: true, url: null })
  const [rejecting, setRejecting] = useState(false)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let cancelled = false
    setPreview({ loading: true, url: null })
    callAdmin('adminGetPhotoSubmissionPreview', { sessionToken, submissionId: item.id })
      .then((d) => { if (!cancelled) setPreview({ loading: false, url: d?.url || null }) })
      .catch(() => { if (!cancelled) setPreview({ loading: false, url: null }) })
    return () => { cancelled = true }
  }, [sessionToken, item.id])

  const decide = async (decision) => {
    if (busy) return
    if (decision === 'rejected' && reason.trim().length < 3) return
    setBusy(true)
    try {
      await callAdmin('adminReviewPhotoSubmission', { sessionToken, submissionId: item.id, decision, reason: decision === 'rejected' ? reason.trim() : undefined })
      onDecided(decision)
    } catch (err) {
      onError(err?.message || 'Could not update this submission.')
      setBusy(false)
    }
  }

  const pending = item.status === 'pending'
  return (
    <Drawer open title={submissionTitle(item)} onClose={onClose}>
      <div className="aspect-square w-full max-w-[320px] mx-auto rounded-2xl bg-gray-100 overflow-hidden flex items-center justify-center">
        {preview.loading ? <Skeleton className="w-full h-full" /> : preview.url ? (
          <img src={preview.url} alt="Submitted photo" className="w-full h-full object-cover" />
        ) : (
          <p className="text-sm text-gray-400 px-6 text-center">No preview (the file was removed after the decision).</p>
        )}
      </div>
      <div className="mt-5">
        <KeyValue items={[
          ...(item.entity
            ? [
                ['Type', ENTITY_LABEL[item.entity.kind] || item.entity.kind],
                [ENTITY_LABEL[item.entity.kind] || 'Name', `${item.entity.name || '—'}${item.entity.handle ? ` (@${item.entity.handle})` : ''}${item.entity.exists ? '' : ' — deleted'}`],
                ['Visibility', item.entity.privacy === 'private' ? 'Private (members only)' : 'Public'],
                ['Members', String(item.entity.membersCount ?? '—')],
                ['Current picture', item.entity.hasCurrentPicture ? 'Yes — it stays until this one is approved' : 'None (default avatar)'],
                ['Submitted by', `${item.submitter.displayName || '—'}${handleOf(item.submitter)}`]
              ]
            : [['Student', `${item.submitter.displayName || '—'}${handleOf(item.submitter)}`]]),
          ['College', item.submitter.college || '—'],
          ['Campus verified', item.submitter.verifiedCampus ? 'Yes' : 'No'],
          ['Account status', item.submitter.moderationStatus || 'active'],
          ['Submitted', fmtDateTime(item.createdAtMs)],
          ['Status', item.status],
          ...(item.rejectionReason ? [['Rejection reason', item.rejectionReason]] : []),
          ...(item.cancelReason ? [['Cancelled', CANCEL_LABEL[item.cancelReason] || (item.entity ? 'Withdrawn by a manager' : 'By the student')]] : [])
        ]} />
      </div>
      <div className="mt-4">
        <LegalHoldControl key={item.id} kind="photoReview" recordId={item.id} initialHold={item.legalHold} initialReason={item.legalHoldReason || ''} />
      </div>
      {pending && (
        <div className="mt-6 space-y-3">
          {rejecting ? (
            <div>
              <label htmlFor="photo-reject-reason" className="text-sm font-semibold text-gray-900">Reason (shown to the student)</label>
              <textarea id="photo-reject-reason" value={reason} onChange={(e) => setReason(e.target.value.slice(0, 300))} rows={3}
                className="mt-1.5 w-full rounded-xl border border-gray-200 p-3 text-sm" placeholder="e.g. Please use a clear photo of yourself." />
              <div className="mt-2 flex gap-2">
                <Button variant="danger" disabled={busy || reason.trim().length < 3} onClick={() => decide('rejected')}><X className="w-4 h-4" /> Reject</Button>
                <Button onClick={() => setRejecting(false)} disabled={busy}>Back</Button>
              </div>
            </div>
          ) : (
            <div className="flex gap-2">
              <Button variant="primary" disabled={busy || !preview.url} onClick={() => decide('approved')}><Check className="w-4 h-4" /> Approve</Button>
              <Button onClick={() => setRejecting(true)} disabled={busy}><X className="w-4 h-4" /> Reject…</Button>
            </div>
          )}
        </div>
      )}
    </Drawer>
  )
}
