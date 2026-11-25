import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import {
  ArrowLeft, BadgeCheck, ChevronLeft, ChevronRight, Eye, Flag, GraduationCap, Heart, MapPin, MessageCircle, Package, Pause, Pencil, Play, ShieldAlert, Store, Tag, Trash2, Truck, UserX
} from 'lucide-react'
import { auth } from '../firebase/firebase.js'
import { deleteListing, getListingStats, getProductById, getRelatedListings, recordProductView, setListingStatus } from '../firebase/marketplaceService.js'
import { getBrand, getSellerProfile } from '../firebase/sellerService.js'
import { useStartConversation } from '../hooks/useStartConversation.js'
import ReportModal from '../components/ReportModal.jsx'
import VerificationGate from '../access/VerificationGate.jsx'
import { FEATURES } from '../access/permissions.js'
import { categoryLabel } from './policy.js'
import { ConditionChip, PaymentNotice, PriceTag, ProductCard, ProductGrid, SellerBadge, hideBrokenImage } from './components.jsx'
import { useSavedProducts } from './useSavedProducts.js'

function Gallery({ images, name }) {
  const [i, setI] = useState(0)
  const scroller = useRef(null)
  const go = (n) => {
    const next = (n + images.length) % images.length
    setI(next)
    const el = scroller.current
    if (el) el.scrollTo({ left: next * el.clientWidth, behavior: 'smooth' })
  }
  if (!images.length) return <div className="aspect-square rounded-3xl bg-gray-100 grid place-items-center text-gray-300"><Package className="w-10 h-10" aria-hidden="true" /></div>
  return (
    <div onKeyDown={(e) => { if (e.key === 'ArrowRight') go(i + 1); if (e.key === 'ArrowLeft') go(i - 1) }}>
      <div className="relative">
        <div
          ref={scroller}
          className="flex snap-x snap-mandatory overflow-x-auto scroll-hidden rounded-3xl bg-gray-100"
          onScroll={(e) => { const w = e.currentTarget.clientWidth; if (w) setI(Math.round(e.currentTarget.scrollLeft / w)) }}
          aria-roledescription="carousel"
          aria-label={`${name} photos`}
        >
          {images.map((src, n) => (
            <div key={src} className="w-full flex-shrink-0 snap-center aspect-square" aria-roledescription="slide" aria-label={`Photo ${n + 1} of ${images.length}`}>
              <img onError={hideBrokenImage} src={src} alt={n === 0 ? name : ''} className="w-full h-full object-cover" loading={n === 0 ? 'eager' : 'lazy'} />
            </div>
          ))}
        </div>
        {images.length > 1 && (
          <>
            <button type="button" onClick={() => go(i - 1)} aria-label="Previous photo" className="absolute left-3 top-1/2 -translate-y-1/2 hidden sm:grid w-10 h-10 place-items-center rounded-full bg-white/90 shadow text-gray-800"><ChevronLeft className="w-5 h-5" aria-hidden="true" /></button>
            <button type="button" onClick={() => go(i + 1)} aria-label="Next photo" className="absolute right-3 top-1/2 -translate-y-1/2 hidden sm:grid w-10 h-10 place-items-center rounded-full bg-white/90 shadow text-gray-800"><ChevronRight className="w-5 h-5" aria-hidden="true" /></button>
            <span className="absolute bottom-3 right-3 rounded-full bg-gray-900/75 px-2.5 py-0.5 text-[12px] font-semibold text-white" aria-hidden="true">{i + 1}/{images.length}</span>
          </>
        )}
      </div>
      {images.length > 1 && (
        <div className="mt-3 flex gap-2 overflow-x-auto scroll-hidden">
          {images.map((src, n) => (
            <button key={src} type="button" onClick={() => go(n)} aria-label={`Show photo ${n + 1}`} aria-current={n === i} className={`w-16 h-16 flex-shrink-0 overflow-hidden rounded-xl border-2 ${n === i ? 'border-blue-600' : 'border-transparent opacity-70'}`}>
              <img onError={hideBrokenImage} src={src} alt="" className="w-full h-full object-cover" loading="lazy" />
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

function SellerCard({ product }) {
  const [info, setInfo] = useState(null)
  useEffect(() => {
    const load = product.sellerType === 'brand' ? getBrand(product.sellerId) : getSellerProfile(product.sellerId)
    load.then(setInfo).catch(() => setInfo(null))
  }, [product.sellerId, product.sellerType])
  const brand = product.sellerType === 'brand'
  return (
    <section aria-label="Seller" className="rounded-2xl border border-gray-100 bg-white p-4">
      <div className="flex items-center gap-3">
        <span className="grid w-12 h-12 flex-shrink-0 place-items-center overflow-hidden rounded-2xl bg-gray-50 text-gray-500">
          {brand && info?.logoUrl ? <img onError={hideBrokenImage} src={info.logoUrl} alt="" className="w-full h-full object-cover" /> : brand ? <Store className="w-5 h-5" aria-hidden="true" /> : <GraduationCap className="w-5 h-5" aria-hidden="true" />}
        </span>
        <div className="min-w-0">
          <p className="flex items-center gap-1 text-[15px] font-semibold text-gray-900">
            <span className="truncate">{product.sellerName}</span>
            {brand && <BadgeCheck className="w-4 h-4 flex-shrink-0 text-blue-600" aria-hidden="true" />}
          </p>
          <p className="text-[12.5px] text-gray-500">{brand ? 'Verified brand' : `Student seller${product.collegeName ? ` · ${product.collegeName}` : ''}`}</p>
        </div>
      </div>
      {(brand ? info?.tagline || info?.description : info?.bio) && <p className="mt-3 text-[13.5px] leading-relaxed text-gray-600 line-clamp-3">{brand ? info.tagline || info.description : info.bio}</p>}
      {brand && <Link to={`/marketplace/brand/${product.sellerId}`} className="mt-3 inline-flex text-[13.5px] font-semibold text-blue-600">Visit store</Link>}
    </section>
  )
}

const STATUS_COPY = {
  sold: 'This item has been sold.',
  paused: 'This listing is paused and not available right now.',
  archived: 'This listing is archived.'
}

/** A listing: gallery, details, seller, and "Message Seller" / "Contact Brand" via existing 1:1 messaging. */
export default function ProductDetailPage() {
  const { productId } = useParams()
  const navigate = useNavigate()
  const location = useLocation()
  const uid = auth.currentUser?.uid
  const saved = useSavedProducts(uid)
  const [product, setProduct] = useState(null)
  const [status, setStatus] = useState('loading')
  const [related, setRelated] = useState([])
  const [stats, setStats] = useState(null)
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState('')
  const [report, setReport] = useState(null) // 'listing' | 'seller'
  const { startConversation, busy: messaging, gateOpen, setGateOpen, error: messageError } = useStartConversation()

  useEffect(() => {
    let cancelled = false
    setStatus('loading')
    getProductById(productId)
      .then((p) => {
        if (cancelled) return
        if (!p) return setStatus('notfound')
        setProduct(p)
        setStatus('ready')
        recordProductView(p.id, p.sellerId, uid)
        getRelatedListings(p).then((r) => !cancelled && setRelated(r)).catch(() => {})
        if (p.sellerId === uid) getListingStats(p, uid).then((s) => !cancelled && setStats(s)).catch(() => {})
      })
      .catch(() => !cancelled && setStatus('error'))
    return () => { cancelled = true }
  }, [productId, uid])

  const isOwner = Boolean(uid && product?.sellerId === uid)
  const isBrand = product?.sellerType === 'brand'
  const available = product?.status === 'active'

  const contact = () => {
    if (!product || isOwner || !available) return
    startConversation(uid, product.sellerId, { enquiry: { productId: product.id, productName: product.name, imageUrl: product.imageUrl, price: product.price } })
  }

  const changeStatus = async (next) => {
    setBusy(true)
    setActionError('')
    try {
      await setListingStatus(product.id, next)
      setProduct((p) => ({ ...p, status: next }))
    } catch (err) {
      setActionError(err?.code === 'permission-denied' && next === 'active' ? 'This listing can’t be published right now — check your selling status, or edit the listing to complete it.' : 'Couldn’t update the listing. Try again.')
    } finally {
      setBusy(false)
    }
  }

  const remove = async () => {
    if (!window.confirm('Delete this listing for good? This can’t be undone.')) return
    setBusy(true)
    try {
      await deleteListing(product.id)
      navigate('/marketplace/selling', { replace: true })
    } catch {
      setActionError('Couldn’t delete the listing. Try again.')
      setBusy(false)
    }
  }

  const isSaved = product ? saved.savedIds.has(product.id) : false

  return (
    <div className="min-h-screen bg-gray-50">
      <header className="sticky top-0 z-10 border-b border-gray-100 bg-white/90 backdrop-blur pt-[var(--app-safe-top,0px)]">
        <div className="max-w-6xl mx-auto flex h-14 items-center gap-2 px-4">
          <button type="button" onClick={() => (window.history.length > 1 ? navigate(-1) : navigate('/marketplace'))} aria-label="Back" className="grid w-10 h-10 place-items-center rounded-full text-gray-600 hover:bg-gray-100"><ArrowLeft className="w-5 h-5" aria-hidden="true" /></button>
          <Link to="/marketplace" className="text-[15px] font-bold text-gray-900">Marketplace</Link>
          {product && !isOwner && (
            <button type="button" onClick={() => saved.toggleSave(product)} aria-pressed={isSaved} aria-label={isSaved ? 'Remove from saved' : 'Save listing'} className="ml-auto grid w-10 h-10 place-items-center rounded-full text-gray-700 hover:bg-gray-100">
              <Heart className="w-5 h-5" fill={isSaved ? '#ef4444' : 'none'} stroke={isSaved ? '#ef4444' : 'currentColor'} aria-hidden="true" />
            </button>
          )}
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 py-5 pb-24">
        {status === 'loading' && (
          <div className="grid gap-6 lg:grid-cols-[1.1fr_1fr]" aria-hidden="true">
            <div className="aspect-square rounded-3xl bg-gray-100 animate-pulse motion-reduce:animate-none" />
            <div className="space-y-3"><div className="h-8 w-32 rounded bg-gray-100" /><div className="h-6 w-3/4 rounded bg-gray-100" /><div className="h-24 rounded-2xl bg-gray-100" /></div>
          </div>
        )}
        {status === 'loading' && <span className="sr-only" role="status">Loading listing…</span>}
        {(status === 'notfound' || status === 'error') && (
          <div className="rounded-3xl border border-gray-100 bg-white px-6 py-16 text-center">
            <Package className="mx-auto w-10 h-10 text-gray-300" aria-hidden="true" />
            <p className="mt-3 text-[16px] font-semibold text-gray-900">{status === 'notfound' ? 'This listing isn’t available' : 'Couldn’t load this listing'}</p>
            <p className="mt-1 text-[13.5px] text-gray-500">{status === 'notfound' ? 'It may have been sold, removed or archived.' : 'Check your connection and try again.'}</p>
            <Link to="/marketplace" className="mt-5 inline-flex rounded-full bg-gray-900 px-5 py-2.5 text-[14px] font-semibold text-white dark:bg-white dark:text-gray-900">Back to the Marketplace</Link>
          </div>
        )}

        {status === 'ready' && product && (
          <>
            {location.state?.justListed && <p role="status" className="mb-4 rounded-xl bg-emerald-50 px-4 py-3 text-[13.5px] font-medium text-emerald-700">Your listing is live.</p>}
            <div className="grid gap-6 lg:grid-cols-[1.1fr_1fr] lg:gap-10">
              <Gallery images={product.images} name={product.name} />

              <div className="min-w-0">
                {!available && <p role="status" className="mb-3 flex items-center gap-2 rounded-xl bg-gray-900 px-4 py-2.5 text-[13.5px] font-medium text-white dark:bg-white dark:text-gray-900"><ShieldAlert className="w-4 h-4" aria-hidden="true" />{product.pausedByAdmin && product.status === 'paused' ? 'Paused by Campinity while the seller’s account is under review.' : STATUS_COPY[product.status]}</p>}
                <div className="flex flex-wrap items-center gap-2">
                  <SellerBadge product={product} />
                  <Link to={`/marketplace?cat=${product.category}`} className="inline-flex items-center gap-1 rounded-full bg-gray-100 px-2 py-0.5 text-[11.5px] font-semibold text-gray-600"><Tag className="w-3 h-3" aria-hidden="true" />{categoryLabel(product.category)}</Link>
                </div>
                <h1 className="mt-3 text-[24px] lg:text-[28px] font-extrabold leading-tight tracking-tight text-gray-900">{product.name}</h1>
                <div className="mt-3"><PriceTag product={product} size="lg" /></div>
                <div className="mt-3 flex flex-wrap items-center gap-2 text-[13px] text-gray-600">
                  {!isBrand && <ConditionChip condition={product.condition} />}
                  {product.negotiable && <span className="rounded-full bg-blue-50 px-2 py-0.5 text-[11.5px] font-semibold text-blue-700">Open to offers</span>}
                  {product.quantity > 1 && <span>{product.quantity} available</span>}
                </div>

                {isOwner ? (
                  <section aria-label="Manage listing" className="mt-6 rounded-2xl border border-gray-100 bg-white p-4">
                    <p className="text-[13.5px] font-semibold text-gray-900">Your listing</p>
                    {stats && (
                      <dl className="mt-3 grid grid-cols-3 gap-2 text-center">
                        {[['Views', stats.views, Eye], ['Enquiries', stats.enquiries, MessageCircle], ['Saves', stats.saves, Heart]].map(([label, value, Icon]) => (
                          <div key={label} className="rounded-xl bg-gray-50 py-2.5"><dt className="flex items-center justify-center gap-1 text-[11.5px] text-gray-500"><Icon className="w-3 h-3" aria-hidden="true" />{label}</dt><dd className="text-[18px] font-bold text-gray-900">{value}</dd></div>
                        ))}
                      </dl>
                    )}
                    <div className="mt-3 grid grid-cols-2 gap-2">
                      <Link to={`/marketplace/sell/${product.id}`} className="inline-flex h-11 items-center justify-center gap-2 rounded-full border border-gray-200 text-[14px] font-semibold text-gray-900"><Pencil className="w-4 h-4" aria-hidden="true" />Edit</Link>
                      {product.status === 'active' ? (
                        <button type="button" disabled={busy} onClick={() => changeStatus('paused')} className="inline-flex h-11 items-center justify-center gap-2 rounded-full border border-gray-200 text-[14px] font-semibold text-gray-900 disabled:opacity-50"><Pause className="w-4 h-4" aria-hidden="true" />Pause</button>
                      ) : (
                        <button type="button" disabled={busy || product.pausedByAdmin} onClick={() => changeStatus('active')} className="inline-flex h-11 items-center justify-center gap-2 rounded-full border border-gray-200 text-[14px] font-semibold text-gray-900 disabled:opacity-50"><Play className="w-4 h-4" aria-hidden="true" />Publish</button>
                      )}
                      {product.status !== 'sold' && <button type="button" disabled={busy} onClick={() => changeStatus('sold')} className="h-11 rounded-full bg-gray-900 text-[14px] font-semibold text-white disabled:opacity-50 dark:bg-white dark:text-gray-900">Mark as sold</button>}
                      <button type="button" disabled={busy} onClick={remove} className="inline-flex h-11 items-center justify-center gap-2 rounded-full text-[14px] font-semibold text-red-600 hover:bg-red-50 disabled:opacity-50"><Trash2 className="w-4 h-4" aria-hidden="true" />Delete</button>
                    </div>
                    {actionError && <p role="alert" className="mt-3 text-[13px] text-red-600">{actionError}</p>}
                  </section>
                ) : (
                  <div className="mt-6 space-y-3">
                    <button type="button" onClick={contact} disabled={!available || messaging} className="inline-flex w-full h-12 items-center justify-center gap-2 rounded-full bg-blue-600 text-[15px] font-semibold text-white shadow-[0_10px_24px_-12px_rgba(37,99,235,0.7)] hover:bg-blue-700 disabled:opacity-50 disabled:shadow-none">
                      <MessageCircle className="w-[18px] h-[18px]" aria-hidden="true" />{messaging ? 'Opening chat…' : isBrand ? 'Contact Brand' : 'Message Seller'}
                    </button>
                    {!available && <p className="text-center text-[12.5px] text-gray-500">You can’t contact the seller about an unavailable listing.</p>}
                    {messageError && <p role="alert" className="rounded-xl bg-red-50 px-4 py-3 text-[13px] text-red-700">{messageError}</p>}
                    <PaymentNotice />
                  </div>
                )}

                {product.description && (
                  <section aria-label="Description" className="mt-6">
                    <h2 className="text-[15px] font-bold text-gray-900">About this item</h2>
                    <p className="mt-2 whitespace-pre-wrap text-[14.5px] leading-relaxed text-gray-700">{product.description}</p>
                  </section>
                )}
                <section aria-label="Pickup and delivery" className="mt-5 space-y-1.5 text-[13.5px] text-gray-700">
                  {product.fulfilment.pickup && <p className="flex items-center gap-2"><MapPin className="w-4 h-4 text-gray-400" aria-hidden="true" />Pickup{product.collegeName ? ` at ${product.collegeName}` : product.locationLabel ? ` · ${product.locationLabel}` : ''}</p>}
                  {product.fulfilment.delivery && <p className="flex items-center gap-2"><Truck className="w-4 h-4 text-gray-400" aria-hidden="true" />Seller can deliver</p>}
                  {product.fulfilment.note && <p className="pl-6 text-gray-500">{product.fulfilment.note}</p>}
                </section>

                <div className="mt-6"><SellerCard product={product} /></div>

                {!isOwner && (
                  <div className="mt-4 flex flex-wrap gap-2">
                    <button type="button" onClick={() => setReport('listing')} className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[12.5px] font-semibold text-gray-500 hover:bg-gray-100"><Flag className="w-3.5 h-3.5" aria-hidden="true" />Report listing</button>
                    <button type="button" onClick={() => setReport('seller')} className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[12.5px] font-semibold text-gray-500 hover:bg-gray-100"><UserX className="w-3.5 h-3.5" aria-hidden="true" />Report seller</button>
                  </div>
                )}
              </div>
            </div>

            {related.length > 0 && (
              <section aria-label="Related listings" className="mt-12">
                <h2 className="mb-3 text-[17px] font-bold text-gray-900">More in {categoryLabel(product.category)}</h2>
                <ProductGrid>{related.map((p) => <ProductCard key={p.id} product={p} saved={saved.savedIds.has(p.id)} onToggleSave={saved.toggleSave} />)}</ProductGrid>
              </section>
            )}
          </>
        )}
      </main>

      {product && (
        <ReportModal
          open={report !== null}
          onClose={() => setReport(null)}
          targetType={report === 'seller' ? 'user' : 'product'}
          targetId={report === 'seller' ? product.sellerId : product.id}
          targetOwnerUid={product.sellerId}
        />
      )}
      <VerificationGate open={gateOpen} onClose={() => setGateOpen(false)} feature={FEATURES.SEND_MESSAGE} />
    </div>
  )
}
