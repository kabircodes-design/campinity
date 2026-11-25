import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Archive, BadgeCheck, Clock3, GraduationCap, Heart, MessageCircle, Package, Pause, Pencil, Play, Plus, ShieldAlert, Store, Trash2 } from 'lucide-react'
import { auth } from '../firebase/firebase.js'
import { useAuth } from '../context/AuthContext.jsx'
import { deleteListing, formatINR, getMyEnquiries, getMyListings, setListingStatus } from '../firebase/marketplaceService.js'
import { getMySellerIdentity, updateSellerProfile } from '../firebase/sellerService.js'
import { EmptyState, MarketplaceTabs, PaymentNotice, hideBrokenImage } from './components.jsx'

const TABS = [['active', 'Active'], ['paused', 'Paused'], ['sold', 'Sold'], ['archived', 'Archived']]
const APP_STATUS = { draft: 'Draft', submitted: 'Submitted', under_review: 'Under review', approved: 'Approved', rejected: 'Needs changes', suspended: 'Suspended' }

function timeAgo(msValue) {
  if (!msValue) return ''
  const m = Math.round((Date.now() - msValue) / 60000)
  if (m < 1) return 'just now'
  if (m < 60) return `${m} min ago`
  const h = Math.round(m / 60)
  if (h < 24) return `${h} h ago`
  return `${Math.round(h / 24)} d ago`
}

function StudentCard({ student, onSaved }) {
  const uid = auth.currentUser?.uid
  const { profile } = useAuth()
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState(student.displayName)
  const [bio, setBio] = useState(student.bio || '')
  const [error, setError] = useState('')
  const save = async () => {
    if (name.trim().length < 2) return setError('Use at least 2 characters.')
    try {
      await updateSellerProfile(uid, { displayName: name, bio, collegeId: profile?.collegeId || null, collegeName: profile?.collegeName || '' })
      onSaved({ ...student, displayName: name.trim(), bio })
      setEditing(false)
    } catch {
      setError('Couldn’t save. Try again.')
    }
  }
  return (
    <div className="rounded-2xl border border-gray-100 bg-white p-4">
      <p className="flex items-center gap-2 text-[12px] font-semibold uppercase tracking-wide text-gray-500"><GraduationCap className="w-4 h-4" aria-hidden="true" />Student seller</p>
      {editing ? (
        <div className="mt-2 space-y-2">
          <input aria-label="Seller name" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} className="w-full h-10 rounded-xl border border-gray-200 bg-white px-3 text-[15px] text-gray-900" />
          <textarea aria-label="About you" value={bio} onChange={(e) => setBio(e.target.value)} maxLength={300} rows={2} className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-[14px] text-gray-900" />
          {error && <p role="alert" className="text-[12.5px] text-red-600">{error}</p>}
          <div className="flex gap-2"><button type="button" onClick={save} className="h-9 rounded-full bg-blue-600 px-4 text-[13px] font-semibold text-white">Save</button><button type="button" onClick={() => setEditing(false)} className="h-9 rounded-full px-3 text-[13px] font-semibold text-gray-600">Cancel</button></div>
        </div>
      ) : (
        <>
          <p className="mt-1.5 text-[16px] font-bold text-gray-900">{student.displayName}</p>
          <p className="text-[13px] text-gray-500">{student.collegeName || 'Your campus'}</p>
          {student.status === 'suspended' ? (
            <p role="status" className="mt-2 flex items-center gap-1.5 text-[12.5px] font-semibold text-red-600"><ShieldAlert className="w-3.5 h-3.5" aria-hidden="true" />Selling suspended by Campinity</p>
          ) : (
            <button type="button" onClick={() => setEditing(true)} className="mt-2 inline-flex items-center gap-1 text-[13px] font-semibold text-blue-600"><Pencil className="w-3.5 h-3.5" aria-hidden="true" />Edit seller profile</button>
          )}
        </>
      )}
    </div>
  )
}

/** The seller dashboard: identities, listings by status, quick actions, enquiries. */
export default function MySellingPage() {
  const uid = auth.currentUser?.uid
  const [identity, setIdentity] = useState(null)
  const [listings, setListings] = useState(null)
  const [enquiries, setEnquiries] = useState([])
  const [tab, setTab] = useState('active')
  const [busyId, setBusyId] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    getMySellerIdentity(uid).then(setIdentity).catch(() => setIdentity({ student: null, brand: null, application: null }))
    getMyListings(uid).then(setListings).catch(() => setListings([]))
    getMyEnquiries(uid).then(setEnquiries).catch(() => setEnquiries([]))
  }, [uid])

  const byStatus = useMemo(() => {
    const out = { active: [], paused: [], sold: [], archived: [] }
    ;(listings || []).forEach((p) => (out[p.status] || out.active).push(p))
    return out
  }, [listings])
  const totals = useMemo(() => ({
    active: byStatus.active.length,
    enquiries: (listings || []).reduce((n, p) => n + p.enquiryCount, 0),
    saves: (listings || []).reduce((n, p) => n + p.saveCount, 0)
  }), [listings, byStatus])

  const act = async (p, action) => {
    setBusyId(p.id)
    setError('')
    try {
      if (action === 'delete') {
        if (!window.confirm(`Delete “${p.name}” for good?`)) return
        await deleteListing(p.id)
        setListings((ls) => ls.filter((x) => x.id !== p.id))
      } else {
        await setListingStatus(p.id, action)
        setListings((ls) => ls.map((x) => (x.id === p.id ? { ...x, status: action } : x)))
      }
    } catch (err) {
      setError(err?.code === 'permission-denied' && action === 'active' ? `“${p.name}” can’t be published right now — check your selling status, or edit it to complete the details.` : 'Couldn’t update that listing. Try again.')
    } finally {
      setBusyId('')
    }
  }

  const loading = !identity || !listings
  const hasIdentity = identity && (identity.student || identity.brand)
  const app = identity?.application

  return (
    <div className="max-w-6xl mx-auto px-4 pt-4 pb-24 lg:pt-8">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div><h1 className="text-[26px] lg:text-[30px] font-extrabold tracking-tight text-gray-900">My selling</h1><p className="mt-1 text-[14px] text-gray-500">Your listings, enquiries and seller details.</p></div>
        {hasIdentity && <Link to="/marketplace/sell/new" className="inline-flex h-11 items-center gap-2 rounded-full bg-blue-600 px-5 text-[14px] font-semibold text-white"><Plus className="w-4 h-4" aria-hidden="true" />New listing</Link>}
      </header>
      <div className="mt-4"><MarketplaceTabs /></div>

      {loading ? (
        <div className="mt-6 grid gap-3 sm:grid-cols-3" aria-hidden="true">{[0, 1, 2].map((i) => <div key={i} className="h-28 rounded-2xl border border-gray-100 bg-white animate-pulse motion-reduce:animate-none" />)}</div>
      ) : (
        <>
          <section aria-label="Seller identities" className="mt-6 grid gap-3 md:grid-cols-2 lg:grid-cols-3">
            {identity.student ? (
              <StudentCard student={identity.student} onSaved={(s) => setIdentity((i) => ({ ...i, student: s }))} />
            ) : (
              <Link to="/marketplace/sell/start" className="rounded-2xl border border-dashed border-gray-200 bg-white p-4 hover:border-blue-400">
                <p className="flex items-center gap-2 text-[15px] font-bold text-gray-900"><GraduationCap className="w-5 h-5 text-blue-600" aria-hidden="true" />Sell as a student</p>
                <p className="mt-1 text-[13px] text-gray-500">New, used or handmade — for campus-verified students.</p>
              </Link>
            )}
            {identity.brand ? (
              <div className="rounded-2xl border border-gray-100 bg-white p-4">
                <p className="flex items-center gap-2 text-[12px] font-semibold uppercase tracking-wide text-gray-500"><Store className="w-4 h-4" aria-hidden="true" />Brand store</p>
                <p className="mt-1.5 flex items-center gap-1 text-[16px] font-bold text-gray-900">{identity.brand.name}<BadgeCheck className="w-4 h-4 text-blue-600" aria-label="Verified" /></p>
                {identity.brand.status === 'suspended' ? <p className="mt-1 text-[12.5px] font-semibold text-red-600">Store suspended by Campinity</p> : <Link to={`/marketplace/brand/${uid}`} className="mt-2 inline-flex text-[13px] font-semibold text-blue-600">View & edit store</Link>}
              </div>
            ) : app ? (
              <Link to="/marketplace/brand/apply" className="rounded-2xl border border-gray-100 bg-white p-4 hover:border-gray-300">
                <p className="flex items-center gap-2 text-[12px] font-semibold uppercase tracking-wide text-gray-500"><Clock3 className="w-4 h-4" aria-hidden="true" />Brand application</p>
                <p className="mt-1.5 text-[16px] font-bold text-gray-900">{app.brandName || 'Your brand'}</p>
                <p className="text-[13px] text-gray-500">Status: <strong className="text-gray-900">{APP_STATUS[app.status] || app.status}</strong></p>
              </Link>
            ) : (
              <Link to="/marketplace/brand/apply" className="rounded-2xl border border-dashed border-gray-200 bg-white p-4 hover:border-blue-400">
                <p className="flex items-center gap-2 text-[15px] font-bold text-gray-900"><Store className="w-5 h-5 text-blue-600" aria-hidden="true" />Register your brand</p>
                <p className="mt-1 text-[13px] text-gray-500">For registered businesses — reviewed by Campinity.</p>
              </Link>
            )}
            {hasIdentity && (
              <dl className="grid grid-cols-3 gap-2 rounded-2xl border border-gray-100 bg-white p-4 text-center" aria-label="Totals">
                {[['Active', totals.active, Package], ['Enquiries', totals.enquiries, MessageCircle], ['Saves', totals.saves, Heart]].map(([label, value, Icon]) => (
                  <div key={label}><dt className="flex items-center justify-center gap-1 text-[11.5px] text-gray-500"><Icon className="w-3 h-3" aria-hidden="true" />{label}</dt><dd className="mt-1 text-[22px] font-extrabold text-gray-900">{value}</dd></div>
                ))}
              </dl>
            )}
          </section>

          {hasIdentity || (listings && listings.length) ? (
            <section aria-label="Your listings" className="mt-8">
              <div role="tablist" aria-label="Listing status" className="flex gap-1.5 overflow-x-auto scroll-hidden">
                {TABS.map(([v, label]) => (
                  <button key={v} type="button" role="tab" aria-selected={tab === v} onClick={() => setTab(v)} className={`whitespace-nowrap rounded-full px-3.5 py-1.5 text-[13.5px] font-semibold ${tab === v ? 'bg-gray-900 text-white dark:bg-white dark:text-gray-900' : 'bg-white text-gray-600 border border-gray-200'}`}>{label} <span className="opacity-70">{byStatus[v].length}</span></button>
                ))}
              </div>
              {error && <p role="alert" className="mt-3 rounded-xl bg-red-50 px-4 py-3 text-[13px] text-red-700">{error}</p>}
              <div className="mt-4" role="tabpanel">
                {byStatus[tab].length === 0 ? (
                  <EmptyState icon={Package} title={`No ${TABS.find((t) => t[0] === tab)[1].toLowerCase()} listings`} body={tab === 'active' && hasIdentity ? 'Create a listing to start selling.' : undefined} action={tab === 'active' && hasIdentity && <Link to="/marketplace/sell/new" className="inline-flex rounded-full bg-gray-900 px-4 py-2 text-[13.5px] font-semibold text-white dark:bg-white dark:text-gray-900">New listing</Link>} />
                ) : (
                  <ul className="space-y-2">
                    {byStatus[tab].map((p) => (
                      <li key={p.id} className="flex flex-wrap items-center gap-3 rounded-2xl border border-gray-100 bg-white p-3">
                        <Link to={`/marketplace/${p.id}`} className="flex min-w-0 flex-1 items-center gap-3">
                          <span className="w-14 h-14 flex-shrink-0 overflow-hidden rounded-xl bg-gray-100">{p.imageUrl && <img onError={hideBrokenImage} src={p.imageUrl} alt="" className="w-full h-full object-cover" loading="lazy" />}</span>
                          <span className="min-w-0">
                            <span className="block truncate text-[14px] font-semibold text-gray-900">{p.name}</span>
                            <span className="block text-[13px] text-gray-600">{p.price === 0 ? 'Free' : formatINR(p.price)} · {p.sellerType === 'brand' ? 'Brand' : 'Student'}{p.pausedByAdmin && p.status === 'paused' ? ' · paused by Campinity' : ''}</span>
                            <span className="block text-[12px] text-gray-500">{p.enquiryCount} enquir{p.enquiryCount === 1 ? 'y' : 'ies'} · {p.saveCount} save{p.saveCount === 1 ? '' : 's'}</span>
                          </span>
                        </Link>
                        <div className="flex flex-wrap gap-1.5">
                          <Link to={`/marketplace/sell/${p.id}`} aria-label={`Edit ${p.name}`} className="grid w-9 h-9 place-items-center rounded-full border border-gray-200 text-gray-700"><Pencil className="w-4 h-4" aria-hidden="true" /></Link>
                          {p.status === 'active'
                            ? <button type="button" disabled={busyId === p.id} onClick={() => act(p, 'paused')} aria-label={`Pause ${p.name}`} className="grid w-9 h-9 place-items-center rounded-full border border-gray-200 text-gray-700 disabled:opacity-50"><Pause className="w-4 h-4" aria-hidden="true" /></button>
                            : <button type="button" disabled={busyId === p.id || p.pausedByAdmin} onClick={() => act(p, 'active')} aria-label={`Publish ${p.name}`} className="grid w-9 h-9 place-items-center rounded-full border border-gray-200 text-gray-700 disabled:opacity-50"><Play className="w-4 h-4" aria-hidden="true" /></button>}
                          {p.status !== 'sold' && <button type="button" disabled={busyId === p.id} onClick={() => act(p, 'sold')} className="h-9 rounded-full border border-gray-200 px-3 text-[12.5px] font-semibold text-gray-700 disabled:opacity-50">Sold</button>}
                          {p.status !== 'archived' && <button type="button" disabled={busyId === p.id} onClick={() => act(p, 'archived')} aria-label={`Archive ${p.name}`} className="grid w-9 h-9 place-items-center rounded-full border border-gray-200 text-gray-700 disabled:opacity-50"><Archive className="w-4 h-4" aria-hidden="true" /></button>}
                          <button type="button" disabled={busyId === p.id} onClick={() => act(p, 'delete')} aria-label={`Delete ${p.name}`} className="grid w-9 h-9 place-items-center rounded-full text-red-600 hover:bg-red-50 disabled:opacity-50"><Trash2 className="w-4 h-4" aria-hidden="true" /></button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </section>
          ) : null}

          {enquiries.length > 0 && (
            <section aria-label="Recent enquiries" className="mt-8">
              <h2 className="text-[17px] font-bold text-gray-900">Recent enquiries</h2>
              <ul className="mt-3 divide-y divide-gray-100 rounded-2xl border border-gray-100 bg-white">
                {enquiries.slice(0, 10).map((e) => (
                  <li key={e.id}>
                    <Link to={`/messages/${e.chatId}`} className="flex items-center gap-3 px-4 py-3 hover:bg-gray-50">
                      <MessageCircle className="w-4 h-4 text-blue-600 flex-shrink-0" aria-hidden="true" />
                      <span className="min-w-0 flex-1"><span className="block truncate text-[14px] text-gray-900">Someone asked about <strong>{e.productName || 'a listing'}</strong></span><span className="text-[12px] text-gray-500">{e.messageCount} message{e.messageCount === 1 ? '' : 's'} · {timeAgo(e.lastAtMs)}</span></span>
                      <span className="text-[13px] font-semibold text-blue-600">Open chat</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <PaymentNotice className="mt-10" />
        </>
      )}
    </div>
  )
}
