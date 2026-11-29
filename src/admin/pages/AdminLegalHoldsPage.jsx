import { useCallback, useEffect, useState } from 'react'
import { useAdminSession } from '../hooks/useAdminSession.jsx'
import { callAdmin } from '../services/adminCallable.js'
import LegalHoldControl from '../components/LegalHoldControl.jsx'

const KIND_LABEL = { photoReview: 'Photo-review record', verification: 'Verification documents', evidence: 'Moderation evidence' }
const fmt = (ms) => (ms ? new Date(ms).toLocaleString() : '—')

/**
 * Legal holds (Phase 2B; docs/LEGAL_HOLD_WORKFLOW.md): every record currently
 * kept out of retention, with release; and placing a hold by record ID (for
 * decided verification requests, which no other Admin screen lists).
 */
export default function AdminLegalHoldsPage() {
  const { sessionToken } = useAdminSession()
  const [items, setItems] = useState(null)
  const [error, setError] = useState('')
  const [kind, setKind] = useState('verification')
  const [recordId, setRecordId] = useState('')
  const [openId, setOpenId] = useState('')

  const load = useCallback(() => {
    setError('')
    callAdmin('adminListRecordHolds', { sessionToken })
      .then((d) => setItems(d?.items || []))
      .catch((e) => setError(e?.message || 'Could not load legal holds.'))
  }, [sessionToken])
  useEffect(load, [load])

  const idOk = /^[A-Za-z0-9_-]{1,128}$/.test(recordId.trim())

  return (
    <div>
      <h1 className="text-xl font-bold text-gray-900">Legal holds</h1>
      <p className="mt-1 text-sm text-gray-500">
        Records on hold are never deleted by retention. Placing and releasing a hold needs a reason and is recorded in the audit log.
        Retention periods are drafts pending legal approval and are not running yet.
      </p>

      <section className="mt-5 rounded-xl border border-gray-100 bg-white p-4">
        <p className="text-sm font-semibold text-gray-900">Place a hold by record ID</p>
        <div className="mt-2 flex flex-wrap gap-2">
          <select value={kind} onChange={(e) => setKind(e.target.value)} className="rounded-lg border border-gray-200 px-2 py-1.5 text-sm" aria-label="Record type">
            <option value="verification">Verification request</option>
            <option value="photoReview">Photo-review submission</option>
            <option value="evidence">Moderation evidence (case ID)</option>
          </select>
          <input value={recordId} onChange={(e) => { setRecordId(e.target.value); setOpenId('') }} placeholder="Record ID" aria-label="Record ID" className="flex-1 min-w-[160px] rounded-lg border border-gray-200 px-2 py-1.5 text-sm" />
          <button type="button" disabled={!idOk} onClick={() => setOpenId(recordId.trim())} className="rounded-full bg-gray-900 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-40">Continue</button>
        </div>
        {openId && (
          <div className="mt-3">
            <LegalHoldControl key={`${kind}:${openId}`} kind={kind} recordId={openId} initialHold={false} onChanged={load} />
          </div>
        )}
      </section>

      <section className="mt-5">
        <p className="text-sm font-semibold text-gray-900">Active holds</p>
        {error && <p role="alert" className="mt-2 text-sm text-red-600">{error}</p>}
        {items === null ? (
          <p className="mt-2 text-sm text-gray-400">Loading…</p>
        ) : items.length === 0 ? (
          <p className="mt-2 text-sm text-gray-400" data-testid="no-legal-holds">No records are on legal hold.</p>
        ) : (
          <ul className="mt-2 space-y-2">
            {items.map((h) => (
              <li key={`${h.kind}:${h.id}`} className="rounded-xl border border-gray-100 bg-white p-3" data-testid="legal-hold-row">
                <p className="text-sm font-semibold text-gray-900">{KIND_LABEL[h.kind] || h.kind} · <span className="font-mono text-xs">{h.id}</span></p>
                <p className="text-xs text-gray-500">Status: {h.status || '—'} · placed {fmt(h.setAtMs)}{h.ownerAccountDeleted ? ' · owner deleted their account' : ''}</p>
                <div className="mt-2">
                  <LegalHoldControl kind={h.kind} recordId={h.id} initialHold initialReason={h.reason || ''} ownerAccountDeleted={h.ownerAccountDeleted} onChanged={load} />
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}
