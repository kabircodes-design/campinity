import { useState } from 'react'
import { Scale } from 'lucide-react'
import { useAdminSession } from '../hooks/useAdminSession.jsx'
import { callAdmin } from '../services/adminCallable.js'

export const HOLD_REASON_MIN = 10
export const HOLD_REASON_MAX = 500

/**
 * Place / release a legal hold on a photo-review record or a verification
 * request (adminSetRecordHold; docs/LEGAL_HOLD_WORKFLOW.md). A hold keeps the
 * record and its files out of the retention sweeps. A reason is required both
 * ways; the server records it in the record's history and the audit log.
 */
export default function LegalHoldControl({ kind, recordId, initialHold = false, initialReason = '', ownerAccountDeleted = false, onChanged }) {
  const { sessionToken } = useAdminSession()
  const [held, setHeld] = useState(Boolean(initialHold))
  const [heldReason, setHeldReason] = useState(initialReason || '')
  const [editing, setEditing] = useState(false)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const valid = reason.trim().length >= HOLD_REASON_MIN

  const submit = async () => {
    if (!valid || busy) return
    setBusy(true)
    setError('')
    try {
      await callAdmin('adminSetRecordHold', { sessionToken, kind, recordId, hold: !held, reason: reason.trim() })
      setHeld(!held)
      setHeldReason(!held ? reason.trim() : '')
      setEditing(false)
      setReason('')
      onChanged?.(!held)
    } catch (err) {
      setError(err?.message || 'Could not change the legal hold.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="rounded-xl border border-gray-100 p-3" data-testid="legal-hold-control">
      <div className="flex items-center justify-between gap-2">
        <p className="flex items-center gap-1.5 text-sm font-semibold text-gray-900">
          <Scale className="w-4 h-4 text-gray-500" aria-hidden="true" />
          {held ? <span data-testid="legal-hold-on">On legal hold</span> : 'No legal hold'}
        </p>
        {!editing && (
          <button type="button" onClick={() => setEditing(true)} className="rounded-full border border-gray-200 px-3 py-1 text-xs font-semibold text-gray-700">
            {held ? 'Release hold…' : 'Place legal hold…'}
          </button>
        )}
      </div>
      {held && heldReason && <p className="mt-1 text-xs text-gray-500">Reason: {heldReason}</p>}
      <p className="mt-1 text-[11px] text-gray-400">A hold keeps this record and its files out of automatic deletion (retention), e.g. for an appeal, dispute or legal request.</p>
      {held && ownerAccountDeleted && (
        <p role="note" data-testid="legal-hold-owner-deleted" className="mt-1 text-xs font-semibold text-red-600">
          The owner has deleted their account. Releasing this hold completes that deletion: this record and its files are deleted permanently.
        </p>
      )}
      {editing && (
        <div className="mt-2">
          <label htmlFor={`hold-reason-${recordId}`} className="block text-xs font-semibold text-gray-600">
            {held ? 'Why release the hold?' : 'Why place a hold?'} (required)
          </label>
          <textarea
            id={`hold-reason-${recordId}`}
            value={reason}
            onChange={(e) => setReason(e.target.value.slice(0, HOLD_REASON_MAX))}
            rows={2}
            className="mt-1 w-full rounded-lg border border-gray-200 p-2 text-sm"
          />
          {error && <p role="alert" className="mt-1 text-xs text-red-600">{error}</p>}
          <div className="mt-2 flex gap-2">
            <button type="button" onClick={() => { setEditing(false); setReason(''); setError('') }} className="flex-1 rounded-full border border-gray-200 py-1.5 text-xs font-semibold">Cancel</button>
            <button type="button" onClick={submit} disabled={!valid || busy} className="flex-1 rounded-full bg-gray-900 py-1.5 text-xs font-semibold text-white disabled:opacity-40">
              {busy ? 'Saving…' : held ? 'Release hold' : 'Place hold'}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
