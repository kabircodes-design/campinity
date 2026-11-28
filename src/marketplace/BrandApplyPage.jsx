import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ArrowLeft, BadgeCheck, Clock3, FileText, ImagePlus, Loader2, Lock, ShieldAlert, Store, Trash2, Upload, XCircle } from 'lucide-react'
import { auth } from '../firebase/firebase.js'
import { useAuth } from '../context/AuthContext.jsx'
import { getBrand, getBrandApplication, saveBrandApplication, uploadBrandEvidence, uploadBrandLogo } from '../firebase/sellerService.js'
import { CATEGORIES } from './policy.js'
import { useImageCropper } from '../media/useImageCropper.jsx'

const EMPTY = { brandName: '', category: '', description: '', contactEmail: '', website: '', location: '', logoUrl: '', evidencePaths: [] }
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/

const STATUS = {
  draft: { icon: FileText, tone: 'bg-gray-50 text-gray-700 border-gray-200', title: 'Draft — not submitted yet', body: 'Finish your details and submit for review.' },
  submitted: { icon: Clock3, tone: 'bg-blue-50 text-blue-800 border-blue-100', title: 'Submitted — waiting for review', body: 'You can still make changes until a reviewer starts on it.' },
  under_review: { icon: Lock, tone: 'bg-blue-50 text-blue-800 border-blue-100', title: 'Being reviewed', body: 'A Campinity reviewer is checking your application. It can’t be changed during review.' },
  approved: { icon: BadgeCheck, tone: 'bg-emerald-50 text-emerald-800 border-emerald-100', title: 'Approved — your brand is verified', body: 'Your store is live. Add products from My selling.' },
  rejected: { icon: XCircle, tone: 'bg-amber-50 text-amber-900 border-amber-200', title: 'Needs changes', body: 'Update your application and submit it again.' },
  suspended: { icon: ShieldAlert, tone: 'bg-red-50 text-red-800 border-red-100', title: 'Brand store suspended', body: 'Contact Campinity support if you think this is a mistake.' }
}

function errorsFor(form, submitting) {
  const e = {}
  if (form.brandName.trim().length < 2 || form.brandName.trim().length > 60) e.brandName = 'Use 2–60 characters.'
  if (!form.category) e.category = 'Pick the closest category.'
  if (form.description.trim().length < 20) e.description = 'Tell us a little more (at least 20 characters).'
  if (form.description.length > 1000) e.description = 'Keep it under 1000 characters.'
  if (!EMAIL.test(form.contactEmail.trim())) e.contactEmail = 'Enter a business email address.'
  if (form.website.trim() && !/^https?:\/\/\S+$/.test(form.website.trim())) e.website = 'Start with https://'
  if (form.location.trim().length < 2) e.location = 'Where is the business based?'
  if (submitting && !form.evidencePaths.length) e.evidencePaths = 'Attach at least one document that shows you run this business.'
  return e
}

/**
 * Brand seller application. Separate from student selling: an account never
 * becomes a verified brand automatically — only an Admin approval creates
 * the verified store (server-side). Documents stay in private Storage.
 */
export default function BrandApplyPage() {
  // Shared fixed-frame cropper (media/useImageCropper.jsx).
  const [cropperUI, cropImage] = useImageCropper()
  const navigate = useNavigate()
  const uid = auth.currentUser?.uid
  const { profile } = useAuth()
  const [app, setApp] = useState(null)
  const [brand, setBrand] = useState(null)
  const [form, setForm] = useState(EMPTY)
  const [state, setState] = useState('loading')
  const [touched, setTouched] = useState(false)
  const [uploading, setUploading] = useState('')
  const [saving, setSaving] = useState('')
  const [message, setMessage] = useState(null)
  const logoRef = useRef(null)
  const docRef = useRef(null)

  useEffect(() => {
    Promise.all([getBrandApplication(uid), getBrand(uid)])
      .then(([a, b]) => {
        setApp(a)
        setBrand(b)
        if (a) setForm({ brandName: a.brandName || '', category: a.category || '', description: a.description || '', contactEmail: a.contactEmail || '', website: a.website || '', location: a.location || '', logoUrl: a.logoUrl || '', evidencePaths: a.evidencePaths || [] })
        else setForm((f) => ({ ...f, contactEmail: auth.currentUser?.email || '' }))
        setState('ready')
      })
      .catch(() => setState('error'))
  }, [uid])

  const status = app?.status || null
  const editable = !status || ['draft', 'submitted', 'rejected'].includes(status)
  const set = (patch) => setForm((f) => ({ ...f, ...patch }))
  const errors = errorsFor(form, true)
  const draftErrors = errorsFor(form, false)
  const show = (k) => touched && errors[k] && <p role="alert" className="mt-1.5 text-[12.5px] text-red-600">{errors[k]}</p>

  const upload = async (kind, files) => {
    const picked = files && files[0]
    if (!picked) return
    // Logos go through the shared square cropper; evidence documents are uploaded untouched.
    const file = kind === 'logo' ? await cropImage(picked, 'avatar', { title: 'Adjust your logo' }) : picked
    if (!file) return
    setUploading(kind)
    setMessage(null)
    try {
      if (kind === 'logo') set({ logoUrl: await uploadBrandLogo(uid, file) })
      else {
        if (form.evidencePaths.length >= 5) throw new Error('You can attach up to 5 documents.')
        const path = await uploadBrandEvidence(uid, file)
        setForm((f) => ({ ...f, evidencePaths: [...f.evidencePaths, path].slice(0, 5) }))
      }
    } catch (err) {
      setMessage({ tone: 'error', text: err?.message || 'Upload failed. Try again.' })
    } finally {
      setUploading('')
    }
  }

  const save = async (submit) => {
    setTouched(true)
    if (Object.keys(submit ? errors : draftErrors).length) return
    setSaving(submit ? 'submit' : 'draft')
    setMessage(null)
    try {
      const next = await saveBrandApplication(uid, form, { submit, existing: app })
      setApp((a) => ({ ...(a || {}), ...form, status: next }))
      setMessage({ tone: 'ok', text: submit ? 'Submitted. We’ll notify you when a reviewer has looked at it.' : 'Draft saved.' })
      window.scrollTo({ top: 0, behavior: 'smooth' })
    } catch (err) {
      setMessage({ tone: 'error', text: err?.code === 'permission-denied' ? 'This application can’t be changed right now (it may be under review).' : 'Something went wrong. Please try again.' })
    } finally {
      setSaving('')
    }
  }

  const input = 'w-full h-12 rounded-xl border border-gray-200 bg-white px-4 text-[16px] text-gray-900 outline-none focus:border-blue-500 focus:ring-4 focus:ring-blue-500/15 disabled:bg-gray-50 disabled:text-gray-500'
  const label = 'block text-[13.5px] font-semibold text-gray-900'
  const S = status ? STATUS[status] : null

  return (
    <div className="min-h-screen bg-gray-50">
      {cropperUI}
      <header className="sticky top-0 z-10 border-b border-gray-100 bg-white/90 backdrop-blur pt-[var(--app-safe-top,0px)]">
        <div className="max-w-3xl mx-auto flex h-14 items-center gap-2 px-4">
          <button type="button" onClick={() => navigate(-1)} aria-label="Back" className="grid w-10 h-10 place-items-center rounded-full text-gray-600 hover:bg-gray-100"><ArrowLeft className="w-5 h-5" aria-hidden="true" /></button>
          <h1 className="text-[17px] font-bold text-gray-900">Register your brand</h1>
        </div>
      </header>
      <main className="max-w-3xl mx-auto px-4 py-6 pb-16">
        {state === 'loading' && <div className="py-16 grid place-items-center"><Loader2 className="w-6 h-6 animate-spin text-gray-400" aria-label="Loading" /></div>}
        {state === 'error' && <p className="text-[14px] text-gray-600">Couldn’t load your application. Check your connection and try again.</p>}
        {state === 'ready' && (
          <div className="rounded-3xl border border-gray-100 bg-white p-5 sm:p-8">
            <span className="grid w-12 h-12 place-items-center rounded-2xl bg-blue-50 text-blue-600"><Store className="w-6 h-6" aria-hidden="true" /></span>
            <h2 className="mt-4 text-[24px] font-extrabold tracking-tight text-gray-900">Sell as a verified brand</h2>
            <p className="mt-1.5 text-[14px] leading-relaxed text-gray-500">For registered businesses and small brands. Campinity reviews every application — a brand is only marked <strong className="text-gray-900">verified</strong> after a reviewer approves it.</p>

            {S && (
              <div role="status" className={`mt-6 rounded-2xl border p-4 ${S.tone}`}>
                <p className="flex items-center gap-2 text-[14px] font-semibold"><S.icon className="w-4 h-4" aria-hidden="true" />{S.title}</p>
                <p className="mt-1 text-[13.5px]">{S.body}</p>
                {status === 'rejected' && app?.rejectionReason && <p className="mt-2 rounded-xl bg-white/70 px-3 py-2 text-[13.5px]"><strong>Reviewer’s note:</strong> {app.rejectionReason}</p>}
                {status === 'approved' && brand && (
                  <div className="mt-3 flex gap-2">
                    <Link to="/marketplace/selling" className="rounded-full bg-emerald-600 px-4 py-2 text-[13.5px] font-semibold text-white">Go to My selling</Link>
                    <Link to={`/marketplace/brand/${uid}`} className="rounded-full border border-emerald-200 bg-white px-4 py-2 text-[13.5px] font-semibold text-emerald-800">View store</Link>
                  </div>
                )}
              </div>
            )}
            {message && <p role={message.tone === 'error' ? 'alert' : 'status'} className={`mt-4 rounded-xl px-4 py-3 text-[13.5px] ${message.tone === 'error' ? 'bg-red-50 text-red-700' : 'bg-emerald-50 text-emerald-700'}`}>{message.text}</p>}

            {editable && profile?.moderationStatus !== 'suspended' && (
              <form onSubmit={(e) => { e.preventDefault(); save(true) }} noValidate className="mt-6 space-y-5">
                <div className="flex items-center gap-4">
                  <button type="button" onClick={() => logoRef.current?.click()} aria-label={form.logoUrl ? 'Change logo' : 'Add logo'} className="grid w-20 h-20 flex-shrink-0 place-items-center overflow-hidden rounded-2xl border-2 border-dashed border-gray-200 text-gray-400 hover:border-blue-400">
                    {uploading === 'logo' ? <Loader2 className="w-5 h-5 animate-spin" aria-hidden="true" /> : form.logoUrl ? <img src={form.logoUrl} alt="Brand logo" className="w-full h-full object-cover" /> : <ImagePlus className="w-6 h-6" aria-hidden="true" />}
                  </button>
                  <div><p className={label}>Logo <span className="font-normal text-gray-500">(optional)</span></p><p className="text-[12.5px] text-gray-500">Square image, JPG/PNG/WebP, up to 5 MB.</p></div>
                  <input ref={logoRef} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => { upload('logo', e.target.files); e.target.value = '' }} />
                </div>
                <div>
                  <label htmlFor="b-name" className={label}>Brand or business name</label>
                  <input id="b-name" value={form.brandName} onChange={(e) => set({ brandName: e.target.value })} maxLength={60} className={`mt-2 ${input}`} />
                  {show('brandName')}
                </div>
                <div>
                  <label htmlFor="b-cat" className={label}>Main category</label>
                  <select id="b-cat" value={form.category} onChange={(e) => set({ category: e.target.value })} className={`mt-2 ${input}`}>
                    <option value="">Choose…</option>
                    {CATEGORIES.map((c) => <option key={c.slug} value={c.slug}>{c.label}</option>)}
                  </select>
                  {show('category')}
                </div>
                <div>
                  <label htmlFor="b-desc" className={label}>What do you sell?</label>
                  <textarea id="b-desc" value={form.description} onChange={(e) => set({ description: e.target.value })} rows={4} maxLength={1000} className="mt-2 w-full rounded-xl border border-gray-200 bg-white px-4 py-3 text-[16px] text-gray-900 outline-none focus:border-blue-500 focus:ring-4 focus:ring-blue-500/15" />
                  {show('description')}
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label htmlFor="b-email" className={label}>Business contact email</label>
                    <input id="b-email" type="email" inputMode="email" autoComplete="email" value={form.contactEmail} onChange={(e) => set({ contactEmail: e.target.value })} className={`mt-2 ${input}`} />
                    <p className="mt-1 text-[12px] text-gray-500">For Campinity reviewers only — not shown to buyers.</p>
                    {show('contactEmail')}
                  </div>
                  <div>
                    <label htmlFor="b-loc" className={label}>Business location</label>
                    <input id="b-loc" value={form.location} onChange={(e) => set({ location: e.target.value })} maxLength={80} placeholder="City or area" className={`mt-2 ${input}`} />
                    {show('location')}
                  </div>
                </div>
                <div>
                  <label htmlFor="b-web" className={label}>Website or official social page <span className="font-normal text-gray-500">(optional)</span></label>
                  <input id="b-web" type="url" inputMode="url" value={form.website} onChange={(e) => set({ website: e.target.value })} placeholder="https://" className={`mt-2 ${input}`} />
                  {show('website')}
                </div>
                <fieldset className="rounded-2xl border border-gray-100 bg-gray-50 p-4">
                  <legend className="px-1 text-[13.5px] font-semibold text-gray-900">Proof you run this business</legend>
                  <p className="text-[13px] leading-relaxed text-gray-600">Any one document is enough — for example a GST or Udyam registration certificate, a shop or trade licence, or a screenshot of your business’s official page. PDF or photo, up to 10 MB each. <strong className="text-gray-900">Kept private:</strong> only Campinity reviewers can see it.</p>
                  <ul className="mt-3 space-y-2">
                    {form.evidencePaths.map((p) => (
                      <li key={p} className="flex items-center gap-2 rounded-xl bg-white px-3 py-2 text-[13px] text-gray-700">
                        <FileText className="w-4 h-4 flex-shrink-0 text-gray-400" aria-hidden="true" /><span className="truncate">{p.split('/').pop().replace(/^\d+-/, '')}</span>
                        <button type="button" onClick={() => set({ evidencePaths: form.evidencePaths.filter((x) => x !== p) })} aria-label="Remove document" className="ml-auto grid w-8 h-8 place-items-center rounded-full text-red-600 hover:bg-red-50"><Trash2 className="w-3.5 h-3.5" aria-hidden="true" /></button>
                      </li>
                    ))}
                  </ul>
                  {form.evidencePaths.length < 5 && (
                    <button type="button" onClick={() => docRef.current?.click()} disabled={uploading === 'doc'} className="mt-3 inline-flex h-10 items-center gap-2 rounded-full border border-gray-200 bg-white px-4 text-[13.5px] font-semibold text-gray-900 disabled:opacity-60">
                      {uploading === 'doc' ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" /> : <Upload className="w-4 h-4" aria-hidden="true" />} Attach a document
                    </button>
                  )}
                  <input ref={docRef} type="file" accept="application/pdf,image/jpeg,image/png,image/webp,image/heic" hidden onChange={(e) => { upload('doc', e.target.files); e.target.value = '' }} />
                  {show('evidencePaths')}
                </fieldset>
                <p className="text-[12.5px] text-gray-500">Campinity doesn’t process payments or charge brands in this phase. Verified brands list products and talk to buyers through Campinity messaging.</p>
                <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                  {status !== 'submitted' && <button type="button" onClick={() => save(false)} disabled={Boolean(saving || uploading)} className="h-12 rounded-full border border-gray-200 bg-white px-6 text-[14.5px] font-semibold text-gray-900 disabled:opacity-50">{saving === 'draft' ? 'Saving…' : 'Save draft'}</button>}
                  <button type="submit" disabled={Boolean(saving || uploading)} className="h-12 rounded-full bg-blue-600 px-7 text-[14.5px] font-semibold text-white disabled:opacity-50">{saving === 'submit' ? 'Submitting…' : status === 'submitted' ? 'Update application' : status === 'rejected' ? 'Resubmit for review' : 'Submit for review'}</button>
                </div>
                <p className="text-[12.5px] text-gray-500">By submitting you agree to Campinity’s <Link to="/legal/terms#marketplace" className="font-semibold text-blue-600">Terms & Conditions (Marketplace)</Link>.</p>
              </form>
            )}
          </div>
        )}
      </main>
    </div>
  )
}
