import { useState } from 'react'
import { FileText, Lock, ShieldAlert } from 'lucide-react'
import { useAdminSession } from '../hooks/useAdminSession.jsx'
import { callAdmin } from '../services/adminCallable.js'
import { Badge, Button, fmtDateTime } from './ui.jsx'

/**
 * Private copy of content removed by an admin (moderationEvidence). Loaded
 * only on request; every view is audit-logged on the server. Media links
 * expire after 5 minutes and are never stored.
 */
export default function EvidencePanel({ caseId }) {
  const { sessionToken } = useAdminSession()
  const [evidence, setEvidence] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const load = async () => {
    setBusy(true)
    setError('')
    try {
      const res = await callAdmin('adminGetEvidence', { sessionToken, caseId })
      setEvidence(res.evidence)
    } catch (err) {
      setError(err?.message || 'Could not load the evidence.')
    } finally {
      setBusy(false)
    }
  }

  const toggleHold = async () => {
    setBusy(true)
    try {
      await callAdmin('adminSetEvidenceHold', { sessionToken, caseId, hold: !evidence.legalHold })
      setEvidence({ ...evidence, legalHold: !evidence.legalHold })
    } catch (err) {
      setError(err?.message || 'Could not update the legal hold.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="rounded-xl border border-amber-200 bg-amber-50/60 dark:bg-amber-500/10 dark:border-amber-400/20 p-3">
      <div className="flex items-center gap-2">
        <ShieldAlert className="w-4 h-4 text-amber-600" aria-hidden="true" />
        <h3 className="text-[13.5px] font-semibold text-gray-900 dark:text-gray-50">Removal evidence</h3>
        {evidence?.legalHold && <Badge tone="amber">Legal hold</Badge>}
      </div>
      {!evidence ? (
        <div className="mt-2">
          <p className="text-xs text-gray-600 dark:text-gray-300">A private copy was kept when this content was removed. Viewing it is recorded in the audit log.</p>
          <Button className="mt-2" variant="secondary" onClick={load} disabled={busy}>{busy ? 'Loading…' : 'View evidence'}</Button>
        </div>
      ) : (
        <div className="mt-2 space-y-2">
          <p className="text-xs text-gray-600 dark:text-gray-300">
            Kept until {fmtDateTime(evidence.retainUntilMs)}{evidence.legalHold ? ' — on legal hold (not deleted while held)' : ''}.
          </p>
          {evidence.textSnapshot && <p className="text-[13px] whitespace-pre-wrap break-words text-gray-900 dark:text-gray-100 rounded-lg bg-white dark:bg-white/5 p-2">{evidence.textSnapshot}</p>}
          <div className="grid grid-cols-2 gap-2">
            {(evidence.media || []).map((m, i) =>
              !m.url ? (
                <p key={i} className="text-xs text-gray-500">File no longer available</p>
              ) : /^image\//.test(m.contentType || '') ? (
                <img key={i} src={m.url} alt="Removed media" className="rounded-lg max-h-48 w-full object-contain bg-gray-100" />
              ) : /^video\//.test(m.contentType || '') ? (
                <video key={i} src={m.url} controls className="rounded-lg max-h-48 w-full bg-black" />
              ) : (
                <a key={i} href={m.url} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1.5 text-[13px] text-blue-600 underline">
                  <FileText className="w-4 h-4" aria-hidden="true" /> Open file
                </a>
              )
            )}
          </div>
          <Button variant="secondary" onClick={toggleHold} disabled={busy}>
            <Lock className="w-3.5 h-3.5 mr-1" aria-hidden="true" />
            {evidence.legalHold ? 'Release legal hold' : 'Place legal hold'}
          </Button>
        </div>
      )}
      {error && <p role="alert" className="mt-2 text-xs text-red-600">{error}</p>}
    </section>
  )
}
