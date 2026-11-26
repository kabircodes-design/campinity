import { useCallback, useEffect, useRef, useState } from 'react'
import { BadgeCheck, ExternalLink, FileText, Flag, History, ShoppingBag, Store, Users } from 'lucide-react'
import { useAdminSession } from '../hooks/useAdminSession.jsx'
import { callAdmin } from '../services/adminCallable.js'
import AdminToast from '../components/AdminToast.jsx'
import { Badge, Button, Card, ConfirmDialog, Drawer, EmptyState, ErrorState, KeyValue, PageHeader, Skeleton, fmtDateTime, fmtRelative } from '../components/ui.jsx'
import { ACTION_LABELS, formatAuditWhen } from '../utils/auditLogFormat.js'

/**
 * Campus Marketplace moderation. Everything goes through server callables
 * on the existing device-bound Admin session (callAdmin + sessionToken);
 * every decision is written to the audit log by the server, not here.
 *
 *  - Listings: remove (moves to server-only hiddenProducts with evidence)
 *    and restore — adminListMarketplaceProducts / adminModerateProduct.
 *    Reported listings live in Reports (type "Listings").
 *  - Brand applications: queue, private evidence (fetched through the
 *    server, never a public link), under review / approve / reject.
 *  - Sellers: suspend or restore a brand store or a student seller.
 *  - History: the audit log, filtered to Marketplace actions.
 */
const TABS = [
  ['listings', 'Listings', ShoppingBag],
  ['applications', 'Brand applications', Store],
  ['sellers', 'Sellers', Users],
  ['history', 'History', History]
]

const APP_STATUS_TONE = { draft: 'gray', submitted: 'blue', under_review: 'amber', approved: 'emerald', rejected: 'rose', suspended: 'rose' }
const APP_STATUS_LABEL = { draft: 'Draft', submitted: 'Submitted', under_review: 'Under review', approved: 'Approved', rejected: 'Rejected', suspended: 'Suspended' }
const MARKETPLACE_TARGETS = new Set(['product', 'brand', 'brandApplication', 'seller'])

/**
 * P1-6 (Phase 3): only the NEWEST request of a list may update it. Switching a
 * filter quickly (e.g. Brand stores → Student sellers) used to let the slower,
 * older response land last and replace the list — showing brands under
 * Student sellers with a Suspend button that would act on the wrong record.
 * Each load takes a ticket; a response whose ticket is no longer current is
 * dropped.
 */
function useLatestRequest() {
  const seq = useRef(0)
  return useCallback(() => {
    const ticket = ++seq.current
    return () => ticket === seq.current
  }, [])
}

function Tabs({ value, onChange }) {
  return (
    <div className="flex gap-1 overflow-x-auto border-b border-gray-100 mb-5" role="tablist">
      {TABS.map(([key, label, Icon]) => (
        <button
          key={key}
          type="button"
          role="tab"
          aria-selected={value === key}
          onClick={() => onChange(key)}
          className={`inline-flex items-center gap-1.5 whitespace-nowrap px-3.5 py-2.5 text-[13px] font-semibold border-b-2 -mb-px transition-colors ${value === key ? 'border-blue-600 text-blue-600' : 'border-transparent text-gray-500 hover:text-gray-700'}`}
        >
          <Icon className="w-4 h-4" /> {label}
        </button>
      ))}
    </div>
  )
}

function Segmented({ options, value, onChange }) {
  return (
    <div className="inline-flex flex-wrap gap-1 rounded-xl bg-gray-100 p-1">
      {options.map(([key, label]) => (
        <button key={key} type="button" onClick={() => onChange(key)} className={`rounded-lg px-3 py-1.5 text-[12.5px] font-semibold ${value === key ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500 hover:text-gray-700'}`}>
          {label}
        </button>
      ))}
    </div>
  )
}

function ListSkeleton() {
  return (
    <div className="space-y-2.5">
      {[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-16" />)}
    </div>
  )
}

/** Free-text reason inside a ConfirmDialog (required for every enforcement). */
function ReasonField({ value, onChange, placeholder, min = 5 }) {
  return (
    <div className="mt-3">
      <textarea
        value={value}
        onChange={(e) => onChange(e.target.value.slice(0, 200))}
        rows={3}
        placeholder={placeholder}
        className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm text-gray-900 outline-none focus:border-blue-400"
        aria-label="Reason"
      />
      <p className="mt-1 text-[11px] text-gray-400">{value.trim().length < min ? `At least ${min} characters — the seller sees this.` : `${value.length}/200 — the seller sees this.`}</p>
    </div>
  )
}

// ---------------------------------------------------------------- listings
function ListingsTab({ sessionToken, toast, onOpenReports }) {
  const [products, setProducts] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [filter, setFilter] = useState('all')
  const [confirm, setConfirm] = useState(null)
  const [busy, setBusy] = useState(false)

  const nextRequest = useLatestRequest()
  const load = useCallback(() => {
    const isLatest = nextRequest()
    setLoading(true)
    setError('')
    callAdmin('adminListMarketplaceProducts', { sessionToken, pageSize: 60 })
      .then((data) => { if (isLatest()) setProducts(data?.products || []) })
      .catch((err) => { if (isLatest()) setError(err?.message || 'Could not load marketplace listings.') })
      .finally(() => { if (isLatest()) setLoading(false) })
  }, [sessionToken, nextRequest])
  useEffect(load, [load])

  const act = async () => {
    if (!confirm || busy) return
    setBusy(true)
    const { product, action } = confirm
    try {
      await callAdmin('adminModerateProduct', { sessionToken, productId: product.id, action })
      setProducts((prev) => prev.map((p) => (p.id === product.id ? { ...p, hidden: action === 'hide' } : p)))
      toast({ tone: 'success', message: action === 'hide' ? 'Listing removed. The seller was notified.' : 'Listing restored.' })
      setConfirm(null)
    } catch (err) {
      toast({ tone: 'error', message: err?.message || 'Could not update this listing.' })
    } finally {
      setBusy(false)
    }
  }

  const shown = products.filter((p) => (filter === 'hidden' ? p.hidden : filter === 'visible' ? !p.hidden : true))

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <Segmented options={[['all', 'All'], ['visible', 'Live'], ['hidden', 'Removed']]} value={filter} onChange={setFilter} />
        <Button onClick={onOpenReports}><Flag className="w-4 h-4" /> Reported listings</Button>
      </div>
      {loading ? (
        <ListSkeleton />
      ) : error ? (
        <ErrorState message={error} onRetry={load} />
      ) : shown.length === 0 ? (
        <EmptyState icon={ShoppingBag} title="No listings here" description={filter === 'hidden' ? 'Nothing has been removed.' : 'Listings appear here as sellers publish them.'} />
      ) : (
        <div className="space-y-2.5">
          {shown.map((product) => (
            <div key={product.id} className="flex items-center gap-3 rounded-xl border border-gray-100 bg-white p-3" data-testid="admin-listing-row">
              <div className="w-14 h-14 rounded-lg overflow-hidden bg-gray-100 flex-shrink-0 flex items-center justify-center">
                {product.imageUrl ? <img src={product.imageUrl} alt="" className="w-full h-full object-cover" /> : <ShoppingBag className="w-5 h-5 text-gray-300" />}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <p className="text-sm font-semibold text-gray-900 truncate max-w-full">{product.name}</p>
                  {product.hidden && <Badge tone="rose">Removed</Badge>}
                  {!product.hidden && product.status && product.status !== 'active' && <Badge>{product.status}</Badge>}
                  {product.sellerType === 'brand' && <Badge tone="blue"><BadgeCheck className="w-3 h-3" /> Brand</Badge>}
                </div>
                <p className="text-xs text-gray-500 truncate">₹{Number(product.price || 0).toLocaleString('en-IN')} · {product.category} · {product.sellerName || 'Unknown seller'}</p>
              </div>
              <Button
                variant={product.hidden ? 'primary' : 'secondary'}
                className={product.hidden ? '' : '!text-red-600 !border-red-200'}
                onClick={() => setConfirm({ product, action: product.hidden ? 'unhide' : 'hide' })}
              >
                {product.hidden ? 'Restore' : 'Remove'}
              </Button>
            </div>
          ))}
        </div>
      )}
      <ConfirmDialog
        open={!!confirm}
        busy={busy}
        tone={confirm?.action === 'hide' ? 'danger' : 'primary'}
        title={confirm ? `${confirm.action === 'hide' ? 'Remove' : 'Restore'} “${confirm.product.name}”?` : ''}
        body={confirm?.action === 'hide' ? 'The listing and its photos leave the Marketplace and are kept as private evidence. The seller is notified. You can restore it later.' : 'The listing and its photos return to the Marketplace.'}
        confirmLabel={confirm?.action === 'hide' ? 'Remove listing' : 'Restore listing'}
        onConfirm={act}
        onCancel={() => setConfirm(null)}
      />
    </div>
  )
}

// ---------------------------------------------------------- applications
function EvidenceList({ sessionToken, uid, count, toast }) {
  const [opening, setOpening] = useState(null)
  const [preview, setPreview] = useState(null)
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview.url) }, [preview])

  const open = async (index) => {
    setOpening(index)
    try {
      const doc = await callAdmin('adminGetBrandEvidence', { sessionToken, uid, index })
      // data: URL -> blob: URL (browsers block navigating to data: URLs).
      const blob = await (await fetch(doc.url)).blob()
      setPreview({ name: doc.name, type: blob.type, url: URL.createObjectURL(blob) })
    } catch (err) {
      toast({ tone: 'error', message: err?.message || 'Could not open this document.' })
    } finally {
      setOpening(null)
    }
  }

  if (!count) return <p className="text-sm text-gray-500">No documents attached.</p>
  return (
    <div>
      <div className="flex flex-wrap gap-2">
        {Array.from({ length: count }, (_, i) => (
          <Button key={i} onClick={() => open(i)} disabled={opening !== null}>
            <FileText className="w-4 h-4" /> {opening === i ? 'Opening…' : `Document ${i + 1}`}
          </Button>
        ))}
      </div>
      {preview && (
        <div className="mt-3 rounded-xl border border-gray-100 overflow-hidden">
          <div className="flex items-center justify-between gap-2 px-3 py-2 bg-gray-50">
            <p className="text-xs font-semibold text-gray-700 truncate">{preview.name}</p>
            <a href={preview.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600">Open <ExternalLink className="w-3 h-3" /></a>
          </div>
          {preview.type.startsWith('image/') ? (
            <img src={preview.url} alt={preview.name} className="w-full max-h-[420px] object-contain bg-gray-50" />
          ) : (
            <iframe title={preview.name} src={preview.url} className="w-full h-[420px]" />
          )}
        </div>
      )}
      <p className="mt-2 text-[11px] text-gray-400">Private documents. They're fetched through the server for this session only and never get a public link.</p>
    </div>
  )
}

function ApplicationDrawer({ sessionToken, uid, onClose, onChanged, toast }) {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [confirm, setConfirm] = useState(null)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)

  const nextRequest = useLatestRequest()
  const load = useCallback(() => {
    const isLatest = nextRequest()
    setError('')
    setData(null)
    callAdmin('adminGetBrandApplication', { sessionToken, uid })
      .then((d) => { if (isLatest()) setData(d) })
      .catch((err) => { if (isLatest()) setError(err?.message || 'Could not load this application.') })
  }, [sessionToken, uid, nextRequest])
  useEffect(() => { if (uid) load() }, [uid, load])

  const decide = async () => {
    if (!confirm || busy) return
    if (confirm === 'reject' && reason.trim().length < 5) return
    setBusy(true)
    try {
      const res = await callAdmin('adminReviewBrandApplication', { sessionToken, uid, decision: confirm, reason: reason.trim() || undefined })
      toast({ tone: 'success', message: { under_review: 'Marked as under review.', approved: 'Brand approved and verified.', rejected: 'Application rejected. The applicant was told why.' }[res?.status] || 'Updated.' })
      setConfirm(null)
      setReason('')
      onChanged()
      load()
    } catch (err) {
      toast({ tone: 'error', message: err?.message || 'Could not update this application.' })
    } finally {
      setBusy(false)
    }
  }

  const a = data?.application
  const reviewable = a && (a.status === 'submitted' || a.status === 'under_review')
  return (
    <Drawer open={!!uid} title={a?.brandName || 'Brand application'} onClose={onClose}>
      {error ? (
        <ErrorState message={error} onRetry={load} />
      ) : !data ? (
        <ListSkeleton />
      ) : (
        <div className="space-y-5">
          <div className="flex items-center gap-3">
            <div className="w-14 h-14 rounded-xl overflow-hidden bg-gray-100 flex items-center justify-center flex-shrink-0">
              {a.logoUrl ? <img src={a.logoUrl} alt="" className="w-full h-full object-cover" /> : <Store className="w-6 h-6 text-gray-300" />}
            </div>
            <div className="min-w-0">
              <p className="text-[15px] font-semibold text-gray-900 truncate">{a.brandName}</p>
              <Badge tone={APP_STATUS_TONE[a.status]}>{APP_STATUS_LABEL[a.status] || a.status}</Badge>
              {data.brand && <span className="ml-1.5"><Badge tone={data.brand.status === 'active' ? 'emerald' : 'rose'}>Store {data.brand.status}</Badge></span>}
            </div>
          </div>
          <KeyValue
            items={[
              ['Category', a.category],
              ['Location', a.location],
              ['Contact email', a.contactEmail],
              ['Website', a.website],
              ['Submitted', fmtDateTime(a.submittedAtMs)],
              a.rejectionReason && ['Last rejection', a.rejectionReason]
            ]}
          />
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-gray-500 mb-1.5">Description</p>
            <p className="text-sm text-gray-800 whitespace-pre-wrap break-words">{a.description || '—'}</p>
          </div>
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-gray-500 mb-1.5">Applicant</p>
            <KeyValue
              items={[
                ['Name', data.applicant.displayName || '—'],
                ['Username', data.applicant.username ? `@${data.applicant.username}` : '—'],
                ['Campus', data.applicant.collegeName || '—'],
                ['Campus verified', data.applicant.verifiedCampus ? 'Yes' : 'No'],
                ['Account standing', data.applicant.moderationStatus || 'Good']
              ]}
            />
          </div>
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-gray-500 mb-1.5">Business evidence</p>
            <EvidenceList sessionToken={sessionToken} uid={uid} count={(a.evidencePaths || []).length} toast={toast} />
          </div>
          {reviewable ? (
            <div className="flex flex-wrap gap-2 pt-2 border-t border-gray-100">
              {a.status === 'submitted' && <Button onClick={() => setConfirm('under_review')}>Start review</Button>}
              <Button variant="primary" onClick={() => setConfirm('approve')}>Approve brand</Button>
              <Button variant="danger" onClick={() => setConfirm('reject')}>Reject</Button>
            </div>
          ) : (
            <p className="text-xs text-gray-500 pt-2 border-t border-gray-100">
              {a.status === 'approved' ? 'Approved. Suspend or restore the store from Sellers.' : a.status === 'rejected' ? 'Rejected. The applicant can edit and resubmit.' : 'Nothing to review yet.'}
            </p>
          )}
        </div>
      )}
      <ConfirmDialog
        open={!!confirm}
        busy={busy}
        tone={confirm === 'reject' ? 'danger' : 'primary'}
        title={{ under_review: 'Mark as under review?', approve: `Approve ${a?.brandName || 'this brand'}?`, reject: 'Reject this application?' }[confirm] || ''}
        body={
          confirm === 'reject' ? (
            <>
              <p>Tell the applicant what to fix. They can edit and resubmit.</p>
              <ReasonField value={reason} onChange={setReason} placeholder="e.g. The GST certificate is unreadable — please upload a clearer scan." />
            </>
          ) : confirm === 'approve' ? (
            'This creates a verified brand store. Its listings show the verified badge and it can list products.'
          ) : (
            'The applicant sees that their application is being reviewed and can no longer edit it.'
          )
        }
        confirmLabel={{ under_review: 'Start review', approve: 'Approve', reject: 'Reject' }[confirm]}
        onConfirm={decide}
        onCancel={() => { setConfirm(null); setReason('') }}
      />
    </Drawer>
  )
}

function ApplicationsTab({ sessionToken, toast }) {
  const [status, setStatus] = useState('submitted')
  const [rows, setRows] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [openUid, setOpenUid] = useState(null)

  const nextRequest = useLatestRequest()
  const load = useCallback(() => {
    const isLatest = nextRequest()
    setLoading(true)
    setError('')
    setRows([]) // never show (or act on) the previous filter's rows while loading
    callAdmin('adminListBrandApplications', { sessionToken, status, pageSize: 100 })
      .then((d) => { if (isLatest()) setRows(d?.applications || []) })
      .catch((err) => { if (isLatest()) setError(err?.message || 'Could not load brand applications.') })
      .finally(() => { if (isLatest()) setLoading(false) })
  }, [sessionToken, status, nextRequest])
  useEffect(load, [load])

  return (
    <div>
      <div className="mb-4">
        <Segmented
          options={[['submitted', 'Submitted'], ['under_review', 'Under review'], ['approved', 'Approved'], ['rejected', 'Rejected'], ['all', 'All']]}
          value={status}
          onChange={setStatus}
        />
      </div>
      {loading ? (
        <ListSkeleton />
      ) : error ? (
        <ErrorState message={error} onRetry={load} />
      ) : rows.length === 0 ? (
        <EmptyState icon={Store} title="No applications" description={status === 'submitted' ? 'New brand applications appear here.' : 'Nothing in this state.'} />
      ) : (
        <div className="space-y-2.5">
          {rows.map((r) => (
            <button key={r.uid} type="button" onClick={() => setOpenUid(r.uid)} className="w-full text-left flex items-center gap-3 rounded-xl border border-gray-100 bg-white p-3 hover:border-gray-200" data-testid="admin-brand-application">
              <div className="w-10 h-10 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center flex-shrink-0"><Store className="w-5 h-5" /></div>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-gray-900 truncate">{r.brandName || 'Untitled brand'}</p>
                <p className="text-xs text-gray-500 truncate">{[r.category, r.location, `${r.evidenceCount} document${r.evidenceCount === 1 ? '' : 's'}`].filter(Boolean).join(' · ')}</p>
              </div>
              <div className="flex flex-col items-end gap-1 flex-shrink-0">
                <Badge tone={APP_STATUS_TONE[r.status]}>{APP_STATUS_LABEL[r.status] || r.status}</Badge>
                <span className="text-[11px] text-gray-400">{fmtRelative(r.submittedAtMs)}</span>
              </div>
            </button>
          ))}
        </div>
      )}
      <ApplicationDrawer sessionToken={sessionToken} uid={openUid} onClose={() => setOpenUid(null)} onChanged={load} toast={toast} />
    </div>
  )
}

// ---------------------------------------------------------------- sellers
function SellersTab({ sessionToken, toast }) {
  const [kind, setKind] = useState('brands')
  const [status, setStatus] = useState('all')
  const [rows, setRows] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [confirm, setConfirm] = useState(null)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)

  const nextRequest = useLatestRequest()
  const load = useCallback(() => {
    const isLatest = nextRequest()
    setLoading(true)
    setError('')
    setRows([]) // never show (or act on) the previous filter's rows while loading
    callAdmin('adminListMarketplaceSellers', { sessionToken, kind, status, pageSize: 100 })
      .then((d) => { if (isLatest()) setRows(d?.sellers || []) })
      .catch((err) => { if (isLatest()) setError(err?.message || 'Could not load sellers.') })
      .finally(() => { if (isLatest()) setLoading(false) })
  }, [sessionToken, kind, status, nextRequest])
  useEffect(load, [load])

  const act = async () => {
    if (!confirm || busy || reason.trim().length < 5) return
    setBusy(true)
    const next = confirm.row.status === 'suspended' ? 'active' : 'suspended'
    try {
      const res = await callAdmin(kind === 'brands' ? 'adminSetBrandStatus' : 'adminSetSellerStatus', { sessionToken, uid: confirm.row.uid, status: next, reason: reason.trim() })
      setRows((prev) => prev.map((r) => (r.uid === confirm.row.uid ? { ...r, status: next } : r)))
      toast({ tone: 'success', message: next === 'suspended' ? `Suspended. ${res?.paused || 0} listing${res?.paused === 1 ? '' : 's'} paused.` : 'Restored. The seller can list again.' })
      setConfirm(null)
      setReason('')
    } catch (err) {
      toast({ tone: 'error', message: err?.message || 'Could not update this seller.' })
    } finally {
      setBusy(false)
    }
  }

  const suspending = confirm?.row.status !== 'suspended'
  return (
    <div>
      <div className="flex flex-wrap gap-2 mb-4">
        <Segmented options={[['brands', 'Brand stores'], ['students', 'Student sellers']]} value={kind} onChange={setKind} />
        <Segmented options={[['all', 'All'], ['active', 'Active'], ['suspended', 'Suspended']]} value={status} onChange={setStatus} />
      </div>
      {loading ? (
        <ListSkeleton />
      ) : error ? (
        <ErrorState message={error} onRetry={load} />
      ) : rows.length === 0 ? (
        <EmptyState icon={Users} title="No sellers here" description={kind === 'brands' ? 'Approved brands appear here.' : 'Students appear here once they start selling.'} />
      ) : (
        <div className="space-y-2.5">
          {rows.map((r) => (
            <div key={r.uid} className="flex items-center gap-3 rounded-xl border border-gray-100 bg-white p-3" data-testid="admin-seller-row">
              <div className="w-10 h-10 rounded-lg bg-gray-100 text-gray-500 flex items-center justify-center flex-shrink-0">{kind === 'brands' ? <Store className="w-5 h-5" /> : <Users className="w-5 h-5" />}</div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <p className="text-sm font-semibold text-gray-900 truncate">{r.name || 'Unnamed'}</p>
                  {r.verified && <BadgeCheck className="w-4 h-4 text-blue-600" aria-label="Verified brand" />}
                  <Badge tone={r.status === 'suspended' ? 'rose' : 'emerald'}>{r.status || 'active'}</Badge>
                </div>
                <p className="text-xs text-gray-500 truncate">{kind === 'brands' ? [r.category, r.location].filter(Boolean).join(' · ') : r.collegeName}</p>
              </div>
              <Button variant={r.status === 'suspended' ? 'primary' : 'secondary'} className={r.status === 'suspended' ? '' : '!text-red-600 !border-red-200'} onClick={() => setConfirm({ row: r })}>
                {r.status === 'suspended' ? 'Restore' : 'Suspend'}
              </Button>
            </div>
          ))}
        </div>
      )}
      <ConfirmDialog
        open={!!confirm}
        busy={busy}
        tone={suspending ? 'danger' : 'primary'}
        title={confirm ? `${suspending ? 'Suspend' : 'Restore'} ${confirm.row.name || 'this seller'}?` : ''}
        body={
          <>
            <p>{suspending ? 'Their live listings are paused and they can’t publish new ones until restored.' : 'They can list again. Listings paused by the suspension become available to re-publish.'}</p>
            <ReasonField value={reason} onChange={setReason} placeholder={suspending ? 'e.g. Repeated prohibited-item listings.' : 'e.g. Appeal accepted.'} />
          </>
        }
        confirmLabel={suspending ? 'Suspend' : 'Restore'}
        onConfirm={act}
        onCancel={() => { setConfirm(null); setReason('') }}
      />
    </div>
  )
}

// ---------------------------------------------------------------- history
function HistoryTab({ sessionToken }) {
  const [entries, setEntries] = useState([])
  const [cursor, setCursor] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const nextRequest = useLatestRequest()
  const loadPage = useCallback(async (from = null) => {
    const isLatest = nextRequest()
    setLoading(true)
    setError('')
    try {
      // The audit log is shared; keep only Marketplace targets.
      const d = await callAdmin('adminListAuditLog', { sessionToken, pageSize: 200, cursor: from || undefined })
      if (!isLatest()) return
      const mine = (d?.entries || []).filter((e) => MARKETPLACE_TARGETS.has(e.targetType))
      setEntries((prev) => (from ? [...prev, ...mine] : mine))
      setCursor(d?.nextCursor || null)
    } catch (err) {
      if (isLatest()) setError(err?.message || 'Could not load history.')
    } finally {
      if (isLatest()) setLoading(false)
    }
  }, [sessionToken, nextRequest])
  useEffect(() => { loadPage(null) }, [loadPage])

  if (error && !entries.length) return <ErrorState message={error} onRetry={() => loadPage(null)} />
  return (
    <Card padded={false}>
      {loading && !entries.length ? (
        <div className="p-5"><ListSkeleton /></div>
      ) : entries.length === 0 ? (
        <EmptyState icon={History} title="No Marketplace actions yet" description="Listing removals, brand decisions and seller suspensions appear here." />
      ) : (
        <ul className="divide-y divide-gray-100">
          {entries.map((e) => (
            <li key={e.id} className="px-5 py-3">
              <p className="text-sm font-semibold text-gray-900">{ACTION_LABELS[e.action] || e.action}</p>
              <p className="text-xs text-gray-500 break-words">
                {e.targetType} · {e.targetId}
                {e.reason && !/^(evidence|document):/.test(String(e.reason)) ? ` · “${e.reason}”` : ''}
              </p>
              <p className="text-[11px] text-gray-400">{formatAuditWhen(e.createdAt)}</p>
            </li>
          ))}
        </ul>
      )}
      {cursor && (
        <div className="p-4 border-t border-gray-100 text-center">
          <Button onClick={() => loadPage(cursor)} disabled={loading}>{loading ? 'Loading…' : 'Load older'}</Button>
        </div>
      )}
    </Card>
  )
}

export default function AdminMarketplacePage({ onNavigateSection }) {
  const { sessionToken } = useAdminSession()
  const [tab, setTab] = useState('listings')
  const [toastState, setToast] = useState(null)

  return (
    <div>
      <PageHeader title="Marketplace" description="Listings, brand verification and seller standing. No payments run through Campinity." />
      <Tabs value={tab} onChange={setTab} />
      {tab === 'listings' && <ListingsTab sessionToken={sessionToken} toast={setToast} onOpenReports={() => onNavigateSection?.('reports')} />}
      {tab === 'applications' && <ApplicationsTab sessionToken={sessionToken} toast={setToast} />}
      {tab === 'sellers' && <SellersTab sessionToken={sessionToken} toast={setToast} />}
      {tab === 'history' && <HistoryTab sessionToken={sessionToken} />}
      <AdminToast toast={toastState} onDismiss={() => setToast(null)} />
    </div>
  )
}
