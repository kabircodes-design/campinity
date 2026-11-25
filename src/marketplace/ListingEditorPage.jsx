import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, BadgeCheck, Eye, GraduationCap, ImagePlus, Loader2, ShieldAlert, Star, Trash2 } from 'lucide-react'
import { auth } from '../firebase/firebase.js'
import { useAuth } from '../context/AuthContext.jsx'
import { createListing, getProductById, updateListing, uploadListingPhoto, validatePhoto } from '../firebase/marketplaceService.js'
import { getMySellerIdentity } from '../firebase/sellerService.js'
import { CATEGORIES, CONDITIONS, CONDITION_LABELS, LIMITS, checkListing } from './policy.js'
import { CATEGORY_ICONS, PaymentNotice, ProductCard, hideBrokenImage } from './components.jsx'

const EMPTY = { name: '', description: '', category: '', price: '', compareAtPrice: '', negotiable: false, condition: '', quantity: 1, images: [], pickup: true, delivery: false, fulfilmentNote: '', locationLabel: '' }

function fieldErrors(form, sellerType) {
  const e = {}
  const name = form.name.trim()
  if (name.length < LIMITS.titleMin) e.name = `Give it a title (at least ${LIMITS.titleMin} characters).`
  if (name.length > LIMITS.titleMax) e.name = `Keep the title under ${LIMITS.titleMax} characters.`
  if (!form.category) e.category = 'Pick a category.'
  if (sellerType !== 'brand' && !form.condition) e.condition = 'Pick the condition.'
  const price = Number(form.price)
  if (form.price === '' || !Number.isFinite(price) || price < 0 || !Number.isInteger(price)) e.price = 'Enter a price in whole rupees (0 for free).'
  else if (price > LIMITS.priceMax) e.price = 'That price is too high for the Marketplace.'
  if (form.compareAtPrice !== '') {
    const c = Number(form.compareAtPrice)
    if (!Number.isInteger(c) || c <= price || c > LIMITS.priceMax) e.compareAtPrice = 'The original price must be higher than the selling price.'
  }
  const q = Number(form.quantity)
  if (!Number.isInteger(q) || q < 1 || q > LIMITS.quantityMax) e.quantity = `Between 1 and ${LIMITS.quantityMax}.`
  if (form.description.length > LIMITS.descriptionMax) e.description = `Keep it under ${LIMITS.descriptionMax} characters.`
  if (!form.images.length) e.images = 'Add at least one photo.'
  if (!form.pickup && !form.delivery) e.fulfilment = 'Choose pickup, delivery or both.'
  return e
}

/** Create or edit a listing (student or verified brand). */
export default function ListingEditorPage() {
  const { productId } = useParams()
  const editing = Boolean(productId)
  const navigate = useNavigate()
  const uid = auth.currentUser?.uid
  const { profile } = useAuth()
  const [identity, setIdentity] = useState(null)
  const [sellAs, setSellAs] = useState('student')
  const [form, setForm] = useState(EMPTY)
  const [original, setOriginal] = useState(null)
  const [loadState, setLoadState] = useState('loading')
  const [touched, setTouched] = useState({})
  const [uploading, setUploading] = useState(0)
  const [photoError, setPhotoError] = useState('')
  const [preview, setPreview] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const fileRef = useRef(null)

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      const id = await getMySellerIdentity(uid)
      if (cancelled) return
      setIdentity(id)
      if (editing) {
        const p = await getProductById(productId)
        if (cancelled) return
        if (!p || p.sellerId !== uid) return setLoadState('forbidden')
        setOriginal(p)
        setSellAs(p.sellerType)
        setForm({ name: p.name, description: p.description, category: p.category, price: String(p.price), compareAtPrice: p.compareAtPrice ? String(p.compareAtPrice) : '', negotiable: p.negotiable, condition: p.condition || '', quantity: p.quantity, images: p.images, pickup: p.fulfilment.pickup, delivery: p.fulfilment.delivery, fulfilmentNote: p.fulfilment.note, locationLabel: p.locationLabel || id.brand?.location || '' })
      } else {
        if (!id.student && !id.brand) return navigate('/marketplace/sell/start', { replace: true })
        setSellAs(id.student && id.student.status === 'active' ? 'student' : 'brand')
        if (id.brand) setForm((f) => ({ ...f, locationLabel: id.brand.location || '' }))
      }
      setLoadState('ready')
    })().catch(() => !cancelled && setLoadState('error'))
    return () => { cancelled = true }
  }, [uid, productId]) // eslint-disable-line react-hooks/exhaustive-deps

  const seller = useMemo(() => {
    if (!identity) return null
    if (sellAs === 'brand') return identity.brand ? { type: 'brand', name: identity.brand.name, location: identity.brand.location || '' } : null
    return identity.student ? { type: 'student', name: identity.student.displayName, collegeId: profile?.collegeId || null, collegeName: profile?.collegeName || '' } : null
  }, [identity, sellAs, profile?.collegeId, profile?.collegeName])
  const sellerActive = sellAs === 'brand' ? identity?.brand?.status === 'active' : identity?.student?.status === 'active'

  const errors = fieldErrors(form, sellAs)
  const violation = checkListing({ name: form.name, description: form.description })
  const set = (patch) => setForm((f) => ({ ...f, ...patch }))
  const show = (k) => (touched[k] || touched.all) && errors[k]

  const addPhotos = async (files) => {
    setPhotoError('')
    const room = LIMITS.imagesMax - form.images.length
    const list = [...files].slice(0, room)
    if (files.length > room) setPhotoError(`You can add up to ${LIMITS.imagesMax} photos.`)
    for (const file of list) {
      const problem = validatePhoto(file)
      if (problem) {
        setPhotoError(problem)
        continue
      }
      setUploading((n) => n + 1)
      try {
        const url = await uploadListingPhoto(uid, file)
        setForm((f) => ({ ...f, images: [...f.images, url].slice(0, LIMITS.imagesMax) }))
      } catch (err) {
        setPhotoError(err?.code === 'storage/unauthorized' ? 'You can’t upload photos right now — check that selling is active for your account.' : err?.message || 'Upload failed. Try again.')
      } finally {
        setUploading((n) => n - 1)
      }
    }
  }

  const submit = async (status) => {
    setTouched({ all: true })
    if (Object.keys(errors).length || violation || !seller || saving || uploading) return
    setSaving(true)
    setError('')
    try {
      if (editing) {
        await updateListing(productId, uid, { ...form, status: status || original.status }, seller)
        navigate(`/marketplace/${productId}`, { replace: true })
      } else {
        const id = await createListing(uid, { ...form, status }, seller)
        navigate(`/marketplace/${id}`, { replace: true, state: { justListed: status === 'active' } })
      }
    } catch (err) {
      setError(err?.code === 'permission-denied'
        ? 'This listing couldn’t be saved. Check that selling is active for your account and every field is filled in correctly.'
        : 'Something went wrong. Please try again.')
    } finally {
      setSaving(false)
    }
  }

  if (loadState === 'loading') return <Frame title={editing ? 'Edit listing' : 'New listing'}><div className="py-16 grid place-items-center"><Loader2 className="w-6 h-6 animate-spin text-gray-400" aria-label="Loading" /></div></Frame>
  if (loadState === 'forbidden') return <Frame title="Edit listing"><p className="text-[14px] text-gray-600">You can only edit your own listings.</p></Frame>
  if (loadState === 'error') return <Frame title="New listing"><p className="text-[14px] text-gray-600">Couldn’t load your seller details. Check your connection and try again.</p></Frame>

  const input = 'w-full h-12 rounded-xl border border-gray-200 bg-white px-4 text-[16px] text-gray-900 outline-none focus:border-blue-500 focus:ring-4 focus:ring-blue-500/15'
  const label = 'block text-[13.5px] font-semibold text-gray-900'
  const err = (k) => show(k) && <p role="alert" className="mt-1.5 text-[12.5px] text-red-600">{errors[k]}</p>
  const previewProduct = { id: 'preview', sellerType: sellAs, sellerName: seller?.name || '', collegeName: seller?.collegeName, name: form.name || 'Your listing title', price: Number(form.price) || 0, compareAtPrice: form.compareAtPrice ? Number(form.compareAtPrice) : null, condition: sellAs === 'brand' ? 'new' : form.condition, imageUrl: form.images[0] || '', status: 'active' }

  return (
    <Frame title={editing ? 'Edit listing' : 'New listing'}>
      {identity.student && identity.brand && !editing && (
        <div role="radiogroup" aria-label="Sell as" className="mb-6 grid grid-cols-2 gap-2">
          {[['student', identity.student.displayName, GraduationCap, 'Student seller'], ['brand', identity.brand.name, BadgeCheck, 'Verified brand']].map(([v, name, Icon, kind]) => (
            <button key={v} type="button" role="radio" aria-checked={sellAs === v} onClick={() => setSellAs(v)} className={`flex items-center gap-2 rounded-2xl border p-3 text-left ${sellAs === v ? 'border-blue-600 ring-2 ring-blue-600/20' : 'border-gray-200'}`}>
              <Icon className="w-5 h-5 text-blue-600 flex-shrink-0" aria-hidden="true" />
              <span className="min-w-0"><span className="block truncate text-[13.5px] font-semibold text-gray-900">{name}</span><span className="block text-[12px] text-gray-500">{kind}</span></span>
            </button>
          ))}
        </div>
      )}
      {!sellerActive && (
        <p role="alert" className="mb-5 flex items-start gap-2 rounded-xl bg-amber-50 px-4 py-3 text-[13px] text-amber-800">
          <ShieldAlert className="w-4 h-4 mt-0.5 flex-shrink-0" aria-hidden="true" /> Selling is suspended for this {sellAs === 'brand' ? 'brand' : 'account'}. You can pause or archive listings, but not publish.
        </p>
      )}

      <form onSubmit={(e) => { e.preventDefault(); submit(editing ? null : 'active') }} noValidate className="space-y-6">
        <section aria-labelledby="photos-h">
          <h2 id="photos-h" className={label}>Photos <span className="font-normal text-gray-500">({form.images.length}/{LIMITS.imagesMax} · first is the cover)</span></h2>
          <div className="mt-2 grid grid-cols-3 gap-2 sm:grid-cols-6">
            {form.images.map((url, i) => (
              <div key={url} className="relative aspect-square overflow-hidden rounded-xl bg-gray-100">
                <img onError={hideBrokenImage} src={url} alt={`Photo ${i + 1}`} className="w-full h-full object-cover" />
                {i === 0 && <span className="absolute left-1 top-1 rounded-full bg-gray-900/80 px-1.5 py-0.5 text-[10px] font-bold text-white">Cover</span>}
                <div className="absolute inset-x-1 bottom-1 flex justify-between">
                  {i > 0 && <button type="button" onClick={() => set({ images: [url, ...form.images.filter((u) => u !== url)] })} aria-label={`Make photo ${i + 1} the cover`} className="grid w-7 h-7 place-items-center rounded-full bg-white/90 text-gray-700"><Star className="w-3.5 h-3.5" aria-hidden="true" /></button>}
                  <button type="button" onClick={() => set({ images: form.images.filter((u) => u !== url) })} aria-label={`Remove photo ${i + 1}`} className="ml-auto grid w-7 h-7 place-items-center rounded-full bg-white/90 text-red-600"><Trash2 className="w-3.5 h-3.5" aria-hidden="true" /></button>
                </div>
              </div>
            ))}
            {form.images.length < LIMITS.imagesMax && (
              <button type="button" onClick={() => fileRef.current?.click()} disabled={uploading > 0} className="aspect-square rounded-xl border-2 border-dashed border-gray-200 grid place-items-center text-gray-500 hover:border-blue-400 hover:text-blue-600 disabled:opacity-60">
                {uploading > 0 ? <Loader2 className="w-5 h-5 animate-spin" aria-label="Uploading" /> : <span className="grid place-items-center gap-1 text-[12px] font-semibold"><ImagePlus className="w-5 h-5" aria-hidden="true" />Add photo</span>}
              </button>
            )}
          </div>
          <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif,image/gif" multiple hidden onChange={(e) => { addPhotos(e.target.files || []); e.target.value = '' }} />
          {photoError && <p role="alert" className="mt-1.5 text-[12.5px] text-red-600">{photoError}</p>}
          {err('images')}
        </section>

        <div>
          <label htmlFor="l-title" className={label}>Title</label>
          <input id="l-title" value={form.name} onChange={(e) => set({ name: e.target.value })} onBlur={() => setTouched((t) => ({ ...t, name: true }))} maxLength={LIMITS.titleMax} placeholder="e.g. Casio fx-991EX calculator" className={`mt-2 ${input}`} />
          {err('name')}
        </div>

        <fieldset>
          <legend className={label}>Category</legend>
          <div className="mt-2 flex flex-wrap gap-2">
            {CATEGORIES.map((c) => {
              const Icon = CATEGORY_ICONS[c.slug]
              return (
                <button key={c.slug} type="button" aria-pressed={form.category === c.slug} onClick={() => set({ category: c.slug })} className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[13px] font-medium ${form.category === c.slug ? 'border-blue-600 bg-blue-600 text-white' : 'border-gray-200 bg-white text-gray-700'}`}>
                  <Icon className="w-3.5 h-3.5" aria-hidden="true" /> {c.label}
                </button>
              )
            })}
          </div>
          {err('category')}
        </fieldset>

        {sellAs === 'student' ? (
          <fieldset>
            <legend className={label}>Condition</legend>
            <div role="radiogroup" className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
              {CONDITIONS.map((c) => (
                <button key={c} type="button" role="radio" aria-checked={form.condition === c} onClick={() => set({ condition: c })} className={`h-11 rounded-xl border text-[13.5px] font-semibold ${form.condition === c ? 'border-blue-600 bg-blue-50 text-blue-700' : 'border-gray-200 bg-white text-gray-700'}`}>{CONDITION_LABELS[c]}</button>
              ))}
            </div>
            {err('condition')}
          </fieldset>
        ) : (
          <p className="text-[13px] text-gray-500">Brand listings are sold as <strong className="text-gray-900">New</strong>.</p>
        )}

        <div className="grid gap-4 sm:grid-cols-3">
          <div>
            <label htmlFor="l-price" className={label}>Price (₹)</label>
            <input id="l-price" inputMode="numeric" value={form.price} onChange={(e) => set({ price: e.target.value.replace(/\D/g, '') })} onBlur={() => setTouched((t) => ({ ...t, price: true }))} placeholder="0" className={`mt-2 ${input}`} />
            {err('price')}
          </div>
          <div>
            <label htmlFor="l-compare" className={label}>Original price <span className="font-normal text-gray-500">(optional)</span></label>
            <input id="l-compare" inputMode="numeric" value={form.compareAtPrice} onChange={(e) => set({ compareAtPrice: e.target.value.replace(/\D/g, '') })} onBlur={() => setTouched((t) => ({ ...t, compareAtPrice: true }))} placeholder="Shows it as a deal" className={`mt-2 ${input}`} />
            {err('compareAtPrice')}
          </div>
          <div>
            <label htmlFor="l-qty" className={label}>Quantity</label>
            <input id="l-qty" inputMode="numeric" value={form.quantity} onChange={(e) => set({ quantity: e.target.value.replace(/\D/g, '') })} className={`mt-2 ${input}`} />
            {err('quantity')}
          </div>
        </div>
        <label className="flex items-center gap-2.5 text-[14px] text-gray-900">
          <input type="checkbox" checked={form.negotiable} onChange={(e) => set({ negotiable: e.target.checked })} className="w-4 h-4 accent-blue-600" /> Open to offers
        </label>

        <div>
          <label htmlFor="l-desc" className={label}>Description</label>
          <textarea id="l-desc" value={form.description} onChange={(e) => set({ description: e.target.value })} rows={5} maxLength={LIMITS.descriptionMax} placeholder="What it is, its condition, what’s included, why you’re selling…" className="mt-2 w-full rounded-xl border border-gray-200 bg-white px-4 py-3 text-[16px] text-gray-900 outline-none focus:border-blue-500 focus:ring-4 focus:ring-blue-500/15" />
          <p className="mt-1 text-right text-[11.5px] text-gray-400">{form.description.length}/{LIMITS.descriptionMax}</p>
          {err('description')}
        </div>

        <fieldset className="space-y-2">
          <legend className={label}>Pickup & delivery</legend>
          <label className="flex items-center gap-2.5 text-[14px] text-gray-900"><input type="checkbox" checked={form.pickup} onChange={(e) => set({ pickup: e.target.checked })} className="w-4 h-4 accent-blue-600" /> Pickup {sellAs === 'student' ? 'on campus' : 'available'}</label>
          <label className="flex items-center gap-2.5 text-[14px] text-gray-900"><input type="checkbox" checked={form.delivery} onChange={(e) => set({ delivery: e.target.checked })} className="w-4 h-4 accent-blue-600" /> I can deliver</label>
          <input aria-label="Pickup or delivery note" value={form.fulfilmentNote} onChange={(e) => set({ fulfilmentNote: e.target.value })} maxLength={200} placeholder="e.g. Library gate after 4 pm (keep it general — no room numbers)" className={input} />
          {err('fulfilment')}
        </fieldset>

        {sellAs === 'brand' ? (
          <div>
            <label htmlFor="l-loc" className={label}>Location</label>
            <input id="l-loc" value={form.locationLabel} onChange={(e) => set({ locationLabel: e.target.value })} maxLength={80} placeholder="City or area" className={`mt-2 ${input}`} />
          </div>
        ) : (
          <p className="text-[13px] text-gray-500">Listed at <strong className="text-gray-900">{profile?.collegeName || 'your campus'}</strong> — buyers see your campus, never your address.</p>
        )}

        {violation && (
          <p role="alert" className="flex items-start gap-2 rounded-xl bg-red-50 px-4 py-3 text-[13px] text-red-700">
            <ShieldAlert className="w-4 h-4 mt-0.5 flex-shrink-0" aria-hidden="true" />
            <span>This looks like a prohibited item ({violation.label}). It can’t be listed on Campinity. <Link to="/legal/guidelines" className="font-semibold underline">See the rules</Link></span>
          </p>
        )}
        {error && <p role="alert" className="rounded-xl bg-red-50 px-4 py-3 text-[13.5px] text-red-700">{error}</p>}

        <div>
          <button type="button" onClick={() => setPreview((v) => !v)} aria-expanded={preview} className="inline-flex items-center gap-2 text-[13.5px] font-semibold text-blue-600"><Eye className="w-4 h-4" aria-hidden="true" /> {preview ? 'Hide preview' : 'Preview listing'}</button>
          {preview && <div className="mt-3 max-w-[240px]"><ProductCard product={previewProduct} /></div>}
        </div>

        <PaymentNotice />

        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          {!editing && <button type="button" onClick={() => submit('paused')} disabled={saving || uploading > 0} className="h-12 rounded-full border border-gray-200 bg-white px-6 text-[14.5px] font-semibold text-gray-900 disabled:opacity-50">Save without publishing</button>}
          <button type="submit" disabled={saving || uploading > 0 || Boolean(violation) || (!sellerActive && !editing)} className="h-12 rounded-full bg-blue-600 px-7 text-[14.5px] font-semibold text-white disabled:opacity-50">
            {saving ? 'Saving…' : editing ? 'Save changes' : 'Publish listing'}
          </button>
        </div>
      </form>
    </Frame>
  )
}

function Frame({ title, children }) {
  const navigate = useNavigate()
  return (
    <div className="min-h-screen bg-gray-50">
      <header className="sticky top-0 z-10 border-b border-gray-100 bg-white/90 backdrop-blur pt-[var(--app-safe-top,0px)]">
        <div className="max-w-3xl mx-auto flex h-14 items-center gap-2 px-4">
          <button type="button" onClick={() => navigate(-1)} aria-label="Back" className="grid w-10 h-10 place-items-center rounded-full text-gray-600 hover:bg-gray-100"><ArrowLeft className="w-5 h-5" aria-hidden="true" /></button>
          <h1 className="text-[17px] font-bold text-gray-900">{title}</h1>
        </div>
      </header>
      <main className="max-w-3xl mx-auto px-4 py-6 pb-16"><div className="rounded-3xl border border-gray-100 bg-white p-5 sm:p-8">{children}</div></main>
    </div>
  )
}
