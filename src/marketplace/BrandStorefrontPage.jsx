import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, BadgeCheck, ExternalLink, Loader2, MapPin, MessageCircle, Pencil, Store, Tag } from 'lucide-react'
import { auth } from '../firebase/firebase.js'
import { searchListings } from '../firebase/marketplaceService.js'
import { getBrand, updateBrand, uploadBrandLogo } from '../firebase/sellerService.js'
import { useStartConversation } from '../hooks/useStartConversation.js'
import VerificationGate from '../access/VerificationGate.jsx'
import { FEATURES } from '../access/permissions.js'
import { categoryLabel } from './policy.js'
import { EmptyState, GridSkeleton, PaymentNotice, ProductCard, ProductGrid, SectionHeader, hideBrokenImage } from './components.jsx'
import { useSavedProducts } from './useSavedProducts.js'

function EditStore({ brand, onSaved, onCancel }) {
  const uid = auth.currentUser?.uid
  const [form, setForm] = useState({ description: brand.description || '', tagline: brand.tagline || '', website: brand.website || '', logoUrl: brand.logoUrl || '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const fileRef = useRef(null)
  const input = 'w-full h-11 rounded-xl border border-gray-200 bg-white px-3.5 text-[15px] text-gray-900 outline-none focus:border-blue-500'
  const save = async (e) => {
    e.preventDefault()
    if (form.website && !/^https?:\/\/\S+$/.test(form.website)) return setError('The website must start with https://')
    setBusy(true)
    setError('')
    try {
      await updateBrand(uid, form)
      onSaved(form)
    } catch {
      setError('Couldn’t save your store. Try again.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <form onSubmit={save} className="mt-5 space-y-3 rounded-2xl border border-gray-100 bg-gray-50 p-4" aria-label="Edit store">
      <div className="flex items-center gap-3">
        <button type="button" onClick={() => fileRef.current?.click()} className="rounded-full border border-gray-200 bg-white px-3 py-1.5 text-[13px] font-semibold text-gray-900">Change logo</button>
        <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (!f) return; try { setBusy(true); const url = await uploadBrandLogo(uid, f); setForm((x) => ({ ...x, logoUrl: url })) } catch (err) { setError(err?.message || 'Upload failed.') } finally { setBusy(false) } }} />
        <span className="text-[12px] text-gray-500">Your brand name and verification can only be changed by Campinity.</span>
      </div>
      <label className="block text-[13px] font-semibold text-gray-900">Tagline<input value={form.tagline} onChange={(e) => setForm({ ...form, tagline: e.target.value })} maxLength={80} className={`mt-1 ${input}`} /></label>
      <label className="block text-[13px] font-semibold text-gray-900">About<textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} maxLength={1000} rows={4} className="mt-1 w-full rounded-xl border border-gray-200 bg-white px-3.5 py-2.5 text-[15px] text-gray-900 outline-none focus:border-blue-500" /></label>
      <label className="block text-[13px] font-semibold text-gray-900">Website<input value={form.website} onChange={(e) => setForm({ ...form, website: e.target.value })} placeholder="https://" className={`mt-1 ${input}`} /></label>
      {error && <p role="alert" className="text-[13px] text-red-600">{error}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onCancel} className="h-10 rounded-full px-4 text-[13.5px] font-semibold text-gray-700">Cancel</button>
        <button type="submit" disabled={busy} className="h-10 rounded-full bg-blue-600 px-5 text-[13.5px] font-semibold text-white disabled:opacity-50">{busy ? 'Saving…' : 'Save store'}</button>
      </div>
    </form>
  )
}

/** A verified brand's storefront: identity, offers and catalogue, "Contact Brand". */
export default function BrandStorefrontPage() {
  const { brandId } = useParams()
  const navigate = useNavigate()
  const uid = auth.currentUser?.uid
  const saved = useSavedProducts(uid)
  const [brand, setBrand] = useState(null)
  const [state, setState] = useState('loading')
  const [products, setProducts] = useState({ status: 'loading', items: [], cursor: null, hasMore: false })
  const [category, setCategory] = useState('')
  const [editing, setEditing] = useState(false)
  const { startConversation, busy: messaging, gateOpen, setGateOpen, error: messageError } = useStartConversation()

  useEffect(() => {
    getBrand(brandId).then((b) => {
      if (!b || b.verified !== true) return setState('notfound')
      setBrand(b)
      setState(b.status === 'active' ? 'ready' : 'suspended')
    }).catch(() => setState('error'))
  }, [brandId])

  useEffect(() => {
    if (state !== 'ready') return
    setProducts((p) => ({ ...p, status: 'loading' }))
    searchListings({ sellerId: brandId, sellerType: 'brand', category })
      .then((r) => setProducts({ status: 'ready', ...r }))
      .catch(() => setProducts({ status: 'error', items: [], cursor: null, hasMore: false }))
  }, [state, brandId, category])

  const offers = useMemo(() => products.items.filter((p) => p.onSale), [products.items])
  const categories = useMemo(() => [...new Set(products.items.map((p) => p.category))], [products.items])
  const isOwner = uid === brandId

  const more = async () => {
    const r = await searchListings({ sellerId: brandId, sellerType: 'brand', category, cursor: products.cursor })
    setProducts((p) => ({ ...p, items: [...p.items, ...r.items], cursor: r.cursor, hasMore: r.hasMore }))
  }

  return (
    <div className="min-h-screen bg-gray-50">
      <header className="sticky top-0 z-10 border-b border-gray-100 bg-white/90 backdrop-blur pt-[var(--app-safe-top,0px)]">
        <div className="max-w-6xl mx-auto flex h-14 items-center gap-2 px-4">
          <button type="button" onClick={() => (window.history.length > 1 ? navigate(-1) : navigate('/marketplace/brands'))} aria-label="Back" className="grid w-10 h-10 place-items-center rounded-full text-gray-600 hover:bg-gray-100"><ArrowLeft className="w-5 h-5" aria-hidden="true" /></button>
          <Link to="/marketplace/brands" className="text-[15px] font-bold text-gray-900">Brand stores</Link>
        </div>
      </header>
      <main className="max-w-6xl mx-auto px-4 py-6 pb-24">
        {state === 'loading' && <div className="py-16 grid place-items-center"><Loader2 className="w-6 h-6 animate-spin text-gray-400" aria-label="Loading store" /></div>}
        {(state === 'notfound' || state === 'suspended' || state === 'error') && (
          <EmptyState icon={Store} mood={state === 'error' ? 'oops' : 'curious'} title={state === 'notfound' ? 'This store doesn’t exist' : state === 'suspended' ? 'This store isn’t available right now' : 'Couldn’t load this store'} body={state === 'error' ? 'Check your connection and try again.' : 'Browse other verified brands instead.'} action={<Link to="/marketplace/brands" className="inline-flex rounded-full bg-gray-900 px-4 py-2 text-[13.5px] font-semibold text-white dark:bg-white dark:text-gray-900">All brand stores</Link>} />
        )}
        {state === 'ready' && brand && (
          <>
            <section aria-label="About the brand" className="overflow-hidden rounded-3xl border border-gray-100 bg-white">
              <div className="h-24 sm:h-32 bg-[radial-gradient(120%_120%_at_0%_0%,rgba(59,130,246,0.22),transparent_60%),radial-gradient(120%_120%_at_100%_100%,rgba(34,211,238,0.18),transparent_60%)]" aria-hidden="true" />
              <div className="px-5 pb-5 sm:px-8 sm:pb-8">
                <div className="-mt-10 flex flex-wrap items-end justify-between gap-3">
                  <span className="grid w-20 h-20 place-items-center overflow-hidden rounded-2xl border-4 border-white bg-gray-50 text-gray-400 shadow-sm">
                    {brand.logoUrl ? <img onError={hideBrokenImage} src={brand.logoUrl} alt={`${brand.name} logo`} className="w-full h-full object-cover" /> : <Store className="w-7 h-7" aria-hidden="true" />}
                  </span>
                  {isOwner ? (
                    <button type="button" onClick={() => setEditing((v) => !v)} className="inline-flex h-10 items-center gap-2 rounded-full border border-gray-200 px-4 text-[13.5px] font-semibold text-gray-900"><Pencil className="w-4 h-4" aria-hidden="true" />Edit store</button>
                  ) : (
                    <button type="button" onClick={() => startConversation(uid, brandId)} disabled={messaging} className="inline-flex h-11 items-center gap-2 rounded-full bg-blue-600 px-5 text-[14px] font-semibold text-white disabled:opacity-50"><MessageCircle className="w-4 h-4" aria-hidden="true" />{messaging ? 'Opening chat…' : 'Contact Brand'}</button>
                  )}
                </div>
                <h1 className="mt-3 flex items-center gap-1.5 text-[24px] sm:text-[28px] font-extrabold tracking-tight text-gray-900">
                  {brand.name}<BadgeCheck className="w-6 h-6 text-blue-600" aria-label="Verified brand" />
                </h1>
                <p className="text-[13px] font-semibold text-blue-600">Verified brand · {categoryLabel(brand.category)}</p>
                {brand.tagline && <p className="mt-2 text-[15px] text-gray-700">{brand.tagline}</p>}
                {brand.description && <p className="mt-2 max-w-3xl whitespace-pre-wrap text-[14px] leading-relaxed text-gray-600">{brand.description}</p>}
                <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-gray-500">
                  {brand.location && <span className="inline-flex items-center gap-1"><MapPin className="w-3.5 h-3.5" aria-hidden="true" />{brand.location}</span>}
                  {brand.website && <a href={brand.website} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex items-center gap-1 font-semibold text-blue-600">Website<ExternalLink className="w-3.5 h-3.5" aria-hidden="true" /></a>}
                </div>
                {messageError && <p role="alert" className="mt-3 rounded-xl bg-red-50 px-4 py-3 text-[13px] text-red-700">{messageError}</p>}
                {editing && <EditStore brand={brand} onCancel={() => setEditing(false)} onSaved={(f) => { setBrand((b) => ({ ...b, ...f })); setEditing(false) }} />}
              </div>
            </section>

            {offers.length > 0 && !category && (
              <section className="mt-8" aria-label="Offers">
                <SectionHeader title={<span className="inline-flex items-center gap-2"><Tag className="w-[18px] h-[18px] text-emerald-600" aria-hidden="true" />Offers</span>} />
                <ProductGrid>{offers.slice(0, 4).map((p) => <ProductCard key={p.id} product={p} saved={saved.savedIds.has(p.id)} onToggleSave={saved.toggleSave} />)}</ProductGrid>
              </section>
            )}

            <section className="mt-8" aria-label="Products">
              <SectionHeader title="Products" action={isOwner && <Link to="/marketplace/sell/new" className="text-[13px] font-semibold text-blue-600">Add product</Link>} />
              {(categories.length > 1 || category) && (
                <div className="mb-4 flex flex-wrap gap-2" role="group" aria-label="Filter by category">
                  {['', ...categories].map((c) => (
                    <button key={c || 'all'} type="button" aria-pressed={category === c} onClick={() => setCategory(c)} className={`rounded-full px-3 py-1.5 text-[13px] font-semibold ${category === c ? 'bg-gray-900 text-white dark:bg-white dark:text-gray-900' : 'bg-white text-gray-700 border border-gray-200'}`}>{c ? categoryLabel(c) : 'All'}</button>
                  ))}
                </div>
              )}
              {products.status === 'loading' ? <GridSkeleton /> : products.status === 'error' ? <EmptyState mood="oops" title="Couldn’t load products" /> : products.items.length === 0 ? (
                <EmptyState icon={Store} title="No products yet" body={isOwner ? 'Add your first product to open your store.' : 'Check back soon.'} />
              ) : (
                <>
                  <ProductGrid>{products.items.map((p) => <ProductCard key={p.id} product={p} saved={saved.savedIds.has(p.id)} onToggleSave={saved.toggleSave} />)}</ProductGrid>
                  {products.hasMore && <div className="mt-6 flex justify-center"><button type="button" onClick={more} className="rounded-full border border-gray-200 bg-white px-5 py-2.5 text-[13.5px] font-semibold text-gray-900">Load more</button></div>}
                </>
              )}
            </section>
            <PaymentNotice className="mt-10" />
          </>
        )}
      </main>
      <VerificationGate open={gateOpen} onClose={() => setGateOpen(false)} feature={FEATURES.SEND_MESSAGE} />
    </div>
  )
}
