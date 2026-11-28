import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { BadgeCheck, GraduationCap, Plus, Search, SlidersHorizontal, Sparkles, Store, Tag, X } from 'lucide-react'
import { auth } from '../firebase/firebase.js'
import { useAuth } from '../context/AuthContext.jsx'
import { searchListings, getCategoryCounts } from '../firebase/marketplaceService.js'
import { getActiveBrands } from '../firebase/sellerService.js'
import { CATEGORIES, CONDITIONS, CONDITION_LABELS } from './policy.js'
import { CATEGORY_ICONS, CATEGORY_TINTS, EmptyState, GridSkeleton, MarketplaceTabs, PaymentNotice, ProductCard, ProductGrid, SectionHeader, hideBrokenImage } from './components.jsx'
import { useSavedProducts } from './useSavedProducts.js'

const SECTION_COPY = {
  discover: { title: 'Campus Marketplace', subtitle: 'Buy and sell with students on campus and verified brands.' },
  students: { title: 'Student marketplace', subtitle: 'New, used and handmade — from verified Campinity students.' },
  brands: { title: 'Brand stores', subtitle: 'Products from businesses Campinity has verified.' },
  deals: { title: 'Deals & offers', subtitle: 'Listings with a reduced price.' }
}
const SORTS = [
  { value: 'newest', label: 'Newest first' },
  { value: 'price_asc', label: 'Price: low to high' },
  { value: 'price_desc', label: 'Price: high to low' }
]

/** Reads/writes the filter state in the URL (shareable, survives refresh). */
function useFilters(section) {
  const [params, setParams] = useSearchParams()
  const filters = {
    q: params.get('q') || '',
    category: params.get('cat') || '',
    sellerType: section === 'students' ? 'student' : section === 'brands' ? 'brand' : params.get('seller') || '',
    condition: params.get('cond') || '',
    campusOnly: params.get('campus') === '1',
    minPrice: params.get('min') ? Number(params.get('min')) : null,
    maxPrice: params.get('max') ? Number(params.get('max')) : null,
    sort: params.get('sort') || 'newest',
    status: params.get('avail') === 'sold' ? 'sold' : 'active',
    onSale: section === 'deals'
  }
  const set = useCallback(
    (patch) => {
      const next = new URLSearchParams(params)
      const keys = { q: 'q', category: 'cat', sellerType: 'seller', condition: 'cond', campusOnly: 'campus', minPrice: 'min', maxPrice: 'max', sort: 'sort', status: 'avail' }
      for (const [k, v] of Object.entries(patch)) {
        const key = keys[k]
        if (!key) continue
        const value = k === 'campusOnly' ? (v ? '1' : '') : k === 'status' ? (v === 'sold' ? 'sold' : '') : k === 'sort' ? (v === 'newest' ? '' : v) : v
        if (value === '' || value == null || Number.isNaN(value)) next.delete(key)
        else next.set(key, String(value))
      }
      setParams(next, { replace: true })
    },
    [params, setParams]
  )
  const active = Boolean(filters.q || filters.category || (section === 'discover' && filters.sellerType) || filters.condition || filters.campusOnly || filters.minPrice != null || filters.maxPrice != null || filters.sort !== 'newest' || filters.status !== 'active')
  return { filters, set, active, clear: () => setParams(new URLSearchParams(), { replace: true }) }
}

function SearchBar({ value, onSearch }) {
  const [text, setText] = useState(value)
  useEffect(() => setText(value), [value])
  return (
    <form
      role="search"
      onSubmit={(e) => {
        e.preventDefault()
        onSearch(text.trim())
      }}
      className="relative"
    >
      <Search className="absolute left-4 top-1/2 -translate-y-1/2 w-[18px] h-[18px] text-gray-400" aria-hidden="true" />
      <input
        type="search"
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="Search calculators, cycles, hoodies…"
        aria-label="Search the Marketplace"
        enterKeyHint="search"
        className="w-full h-12 rounded-2xl border border-gray-200 bg-white pl-11 pr-24 text-[15px] text-gray-900 placeholder:text-gray-400 outline-none focus:border-blue-500 focus:ring-4 focus:ring-blue-500/15"
      />
      <button type="submit" className="absolute right-1.5 top-1/2 -translate-y-1/2 h-9 rounded-xl bg-gray-900 px-4 text-[13.5px] font-semibold text-white dark:bg-white dark:text-gray-900">
        Search
      </button>
    </form>
  )
}

function CategoryRail({ selected, onSelect, counts }) {
  return (
    <div className="-mx-4 px-4 overflow-x-auto scroll-hidden" role="group" aria-label="Categories">
      <div className="flex gap-2 min-w-max pb-1">
        {CATEGORIES.map((c) => {
          const Icon = CATEGORY_ICONS[c.slug]
          const on = selected === c.slug
          return (
            <button
              key={c.slug}
              type="button"
              onClick={() => onSelect(on ? '' : c.slug)}
              aria-pressed={on}
              className={`flex items-center gap-2 rounded-2xl border px-3 py-2 text-left transition-all duration-200 ${on ? 'border-gray-900 bg-gray-900 text-white dark:border-white dark:bg-white dark:text-gray-900' : 'border-gray-100 bg-white hover:border-gray-300'}`}
            >
              <span className={`grid w-8 h-8 place-items-center rounded-xl ${on ? 'bg-white/15' : CATEGORY_TINTS[c.slug]}`}><Icon className="w-4 h-4" aria-hidden="true" /></span>
              <span>
                <span className={`block text-[13px] font-semibold ${on ? '' : 'text-gray-900'}`}>{c.label}</span>
                {counts && counts[c.slug] != null && <span className={`block text-[11px] ${on ? 'opacity-70' : 'text-gray-500'}`}>{counts[c.slug]} available</span>}
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
}

function FilterBar({ section, filters, set, onClear, campusAvailable }) {
  const [open, setOpen] = useState(false)
  const [min, setMin] = useState(filters.minPrice ?? '')
  const [max, setMax] = useState(filters.maxPrice ?? '')
  useEffect(() => { setMin(filters.minPrice ?? ''); setMax(filters.maxPrice ?? '') }, [filters.minPrice, filters.maxPrice])
  const sel = 'h-10 rounded-xl border border-gray-200 bg-white px-3 text-[13.5px] text-gray-900 outline-none focus:border-blue-500'
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-controls="mp-filters" className="inline-flex h-10 items-center gap-2 rounded-xl border border-gray-200 bg-white px-3.5 text-[13.5px] font-semibold text-gray-900">
          <SlidersHorizontal className="w-4 h-4" aria-hidden="true" /> Filters
        </button>
        <label className="sr-only" htmlFor="mp-sort">Sort</label>
        <select id="mp-sort" value={filters.sort} onChange={(e) => set({ sort: e.target.value })} className={sel}>
          {SORTS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
        </select>
        {section === 'discover' && (
          <div role="group" aria-label="Seller type" className="inline-flex rounded-xl border border-gray-200 bg-white p-0.5">
            {[['', 'All'], ['student', 'Students'], ['brand', 'Brands']].map(([v, label]) => (
              <button key={label} type="button" aria-pressed={filters.sellerType === v} onClick={() => set({ sellerType: v })} className={`h-9 rounded-[10px] px-3 text-[13px] font-semibold ${filters.sellerType === v ? 'bg-gray-900 text-white dark:bg-white dark:text-gray-900' : 'text-gray-600'}`}>{label}</button>
            ))}
          </div>
        )}
        <button type="button" onClick={onClear} className="h-10 rounded-xl px-3 text-[13px] font-semibold text-blue-600 hover:bg-blue-50">Clear all</button>
      </div>
      {open && (
        <div id="mp-filters" className="grid gap-3 rounded-2xl border border-gray-100 bg-white p-4 sm:grid-cols-2 lg:grid-cols-4">
          <label className="text-[12.5px] font-semibold text-gray-600">Category
            <select value={filters.category} onChange={(e) => set({ category: e.target.value })} className={`mt-1 w-full ${sel}`}>
              <option value="">All categories</option>
              {CATEGORIES.map((c) => <option key={c.slug} value={c.slug}>{c.label}</option>)}
            </select>
          </label>
          {section !== 'brands' && (
            <label className="text-[12.5px] font-semibold text-gray-600">Condition
              <select value={filters.condition} onChange={(e) => set({ condition: e.target.value })} className={`mt-1 w-full ${sel}`}>
                <option value="">Any condition</option>
                {CONDITIONS.map((c) => <option key={c} value={c}>{CONDITION_LABELS[c]}</option>)}
              </select>
            </label>
          )}
          <fieldset className="text-[12.5px] font-semibold text-gray-600">
            <legend>Price (₹)</legend>
            <form className="mt-1 flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); set({ minPrice: min === '' ? null : Math.max(0, Number(min)), maxPrice: max === '' ? null : Math.max(0, Number(max)) }) }}>
              <input inputMode="numeric" aria-label="Minimum price" placeholder="Min" value={min} onChange={(e) => setMin(e.target.value.replace(/\D/g, ''))} className={`w-full ${sel}`} />
              <input inputMode="numeric" aria-label="Maximum price" placeholder="Max" value={max} onChange={(e) => setMax(e.target.value.replace(/\D/g, ''))} className={`w-full ${sel}`} />
              <button type="submit" className="h-10 rounded-xl bg-gray-900 px-3 text-white text-[12.5px] dark:bg-white dark:text-gray-900">Apply</button>
            </form>
          </fieldset>
          <div className="text-[12.5px] font-semibold text-gray-600 space-y-2">
            <span className="block">Availability</span>
            <div role="group" aria-label="Availability" className="inline-flex rounded-xl border border-gray-200 bg-white p-0.5">
              {[['active', 'Available'], ['sold', 'Sold']].map(([v, label]) => (
                <button key={v} type="button" aria-pressed={filters.status === v} onClick={() => set({ status: v })} className={`h-9 rounded-[10px] px-3 text-[13px] font-semibold ${filters.status === v ? 'bg-gray-900 text-white dark:bg-white dark:text-gray-900' : 'text-gray-600'}`}>{label}</button>
              ))}
            </div>
            {campusAvailable && (
              <label className="flex items-center gap-2 font-medium text-gray-700">
                <input type="checkbox" checked={filters.campusOnly} onChange={(e) => set({ campusOnly: e.target.checked })} className="w-4 h-4 accent-blue-600" />
                My campus only
              </label>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

/** One horizontal row of listings for the Discover page. */
function ListingRow({ title, subtitle, icon: Icon, load, to, saved }) {
  const [state, setState] = useState({ status: 'loading', items: [] })
  useEffect(() => {
    let cancelled = false
    load().then((items) => !cancelled && setState({ status: 'ready', items })).catch(() => !cancelled && setState({ status: 'error', items: [] }))
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  if (state.status === 'ready' && !state.items.length) return null
  return (
    <section aria-label={title} className="mt-8">
      <SectionHeader title={<span className="inline-flex items-center gap-2">{Icon && <Icon className="w-[18px] h-[18px] text-blue-600" aria-hidden="true" />}{title}</span>} subtitle={subtitle} action={to && <Link to={to} className="text-[13px] font-semibold text-blue-600 hover:underline whitespace-nowrap">See all</Link>} />
      {state.status === 'loading' ? <GridSkeleton count={4} /> : state.status === 'error' ? (
        <p className="text-[13px] text-gray-500">Couldn’t load these listings right now.</p>
      ) : (
        <ProductGrid>{state.items.slice(0, 8).map((p) => <ProductCard key={p.id} product={p} saved={saved.savedIds.has(p.id)} onToggleSave={saved.toggleSave} />)}</ProductGrid>
      )}
    </section>
  )
}

function BrandStrip() {
  const [brands, setBrands] = useState(null)
  useEffect(() => { getActiveBrands({ max: 20 }).then(setBrands).catch(() => setBrands([])) }, [])
  if (brands && !brands.length) {
    return <EmptyState icon={Store} title="No brand stores yet" body="Verified brands will appear here once Campinity approves them." action={<Link to="/marketplace/brand/apply" className="inline-flex items-center rounded-full bg-gray-900 px-4 py-2 text-[13.5px] font-semibold text-white dark:bg-white dark:text-gray-900">Register your brand</Link>} />
  }
  return (
    <div className="-mx-4 px-4 overflow-x-auto scroll-hidden">
      <ul className="flex gap-3 min-w-max pb-1" aria-label="Verified brand stores">
        {(brands || Array.from({ length: 4 })).map((b, i) => (
          <li key={b?.id || i}>
            {b ? (
              <Link to={`/marketplace/brand/${b.id}`} className="flex w-56 items-center gap-3 rounded-2xl border border-gray-100 bg-white p-3 hover:border-gray-300 transition-colors">
                <span className="grid w-12 h-12 flex-shrink-0 place-items-center overflow-hidden rounded-xl bg-gray-50 text-gray-500">
                  {b.logoUrl ? <img onError={hideBrokenImage} src={b.logoUrl} alt="" className="w-full h-full object-cover" /> : <Store className="w-5 h-5" aria-hidden="true" />}
                </span>
                <span className="min-w-0">
                  <span className="flex items-center gap-1 text-[14px] font-semibold text-gray-900"><span className="truncate">{b.name}</span><BadgeCheck className="w-4 h-4 flex-shrink-0 text-blue-600" aria-label="Verified brand" /></span>
                  <span className="block truncate text-[12px] text-gray-500">{b.tagline || b.location || 'Verified brand'}</span>
                </span>
              </Link>
            ) : (
              <div className="w-56 h-[74px] rounded-2xl border border-gray-100 bg-white animate-pulse motion-reduce:animate-none" aria-hidden="true" />
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}

function Results({ filters, collegeId, saved }) {
  const [state, setState] = useState({ status: 'loading', items: [], cursor: null, hasMore: false })
  const [loadingMore, setLoadingMore] = useState(false)
  const key = JSON.stringify({ ...filters, collegeId })
  const runRef = useRef(0)
  const opts = useMemo(() => ({
    q: filters.q, category: filters.category, sellerType: filters.sellerType, condition: filters.condition,
    collegeId: filters.campusOnly ? collegeId || '' : '', onSale: filters.onSale, status: filters.status,
    minPrice: filters.minPrice, maxPrice: filters.maxPrice, sort: filters.sort
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [key])
  useEffect(() => {
    const run = ++runRef.current
    setState({ status: 'loading', items: [], cursor: null, hasMore: false })
    searchListings(opts)
      .then((r) => run === runRef.current && setState({ status: 'ready', ...r }))
      .catch(() => run === runRef.current && setState({ status: 'error', items: [], cursor: null, hasMore: false }))
  }, [opts])
  const more = async () => {
    setLoadingMore(true)
    try {
      const r = await searchListings({ ...opts, cursor: state.cursor })
      setState((s) => ({ ...s, items: [...s.items, ...r.items], cursor: r.cursor, hasMore: r.hasMore }))
    } finally {
      setLoadingMore(false)
    }
  }
  if (state.status === 'loading') return <GridSkeleton />
  if (state.status === 'error') return <EmptyState mood="oops" title="Couldn’t load listings" body="Check your connection and try again." />
  if (!state.items.length) return <EmptyState icon={Search} mood="thinking" title="Nothing matches yet" body="Try another word, a different category or fewer filters." />
  return (
    <>
      <p className="mb-3 text-[12.5px] text-gray-500" role="status">{state.items.length}{state.hasMore ? '+' : ''} listing{state.items.length === 1 ? '' : 's'}</p>
      <ProductGrid>{state.items.map((p) => <ProductCard key={p.id} product={p} saved={saved.savedIds.has(p.id)} onToggleSave={saved.toggleSave} />)}</ProductGrid>
      {state.hasMore && (
        <div className="mt-6 flex justify-center">
          <button type="button" onClick={more} disabled={loadingMore} className="rounded-full border border-gray-200 bg-white px-5 py-2.5 text-[13.5px] font-semibold text-gray-900 hover:border-gray-300 disabled:opacity-60">
            {loadingMore ? 'Loading…' : 'Load more'}
          </button>
        </div>
      )}
    </>
  )
}

/**
 * The Marketplace front: Discover (curated rows), Students, Brand stores
 * and Deals. Searching or filtering switches to a paginated results grid.
 */
export default function MarketplaceHome({ section = 'discover' }) {
  const navigate = useNavigate()
  const { profile } = useAuth()
  const uid = auth.currentUser?.uid
  const saved = useSavedProducts(uid)
  const { filters, set, active, clear } = useFilters(section)
  const [counts, setCounts] = useState(null)
  const copy = SECTION_COPY[section]
  const showResults = section !== 'discover' || active

  useEffect(() => {
    if (section === 'discover') getCategoryCounts().then(setCounts).catch(() => {})
  }, [section])

  return (
    <div className="max-w-6xl mx-auto px-4 pt-4 pb-24 lg:pt-8">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-[26px] lg:text-[30px] font-extrabold tracking-tight text-gray-900">{copy.title}</h1>
          <p className="mt-1 text-[14px] text-gray-500">{copy.subtitle}</p>
        </div>
        <button type="button" onClick={() => navigate('/marketplace/sell')} className="inline-flex h-11 items-center gap-2 rounded-full bg-blue-600 px-5 text-[14px] font-semibold text-white shadow-[0_10px_24px_-12px_rgba(37,99,235,0.7)] hover:bg-blue-700">
          <Plus className="w-4 h-4" aria-hidden="true" /> Sell something
        </button>
      </header>

      <div className="mt-4"><MarketplaceTabs /></div>
      <div className="mt-4"><SearchBar value={filters.q} onSearch={(q) => set({ q })} /></div>

      {section === 'discover' && (
        <div className="mt-5">
          <CategoryRail selected={filters.category} onSelect={(category) => set({ category })} counts={counts} />
        </div>
      )}

      {section === 'brands' && !active && (
        <section className="mt-6" aria-label="Verified brand stores">
          <SectionHeader title="Verified stores" subtitle="Every brand here was reviewed and approved by Campinity." action={<Link to="/marketplace/brand/apply" className="text-[13px] font-semibold text-blue-600 hover:underline whitespace-nowrap">Register your brand</Link>} />
          <BrandStrip />
        </section>
      )}

      {showResults ? (
        <section className="mt-6" aria-label="Listings">
          <FilterBar section={section} filters={filters} set={set} onClear={clear} campusAvailable={Boolean(profile?.collegeId) && section !== 'brands'} />
          {filters.campusOnly && !profile?.collegeId && <p className="mt-2 text-[12.5px] text-gray-500">Verify your campus to filter by it.</p>}
          <div className="mt-4"><Results filters={filters} collegeId={profile?.collegeId} saved={saved} /></div>
        </section>
      ) : (
        <>
          {profile?.collegeId && (
            <ListingRow title={`From ${profile.collegeName || 'your campus'}`} subtitle="Students selling on your campus" icon={GraduationCap} load={() => searchListings({ collegeId: profile.collegeId, pageSize: 8 }).then((r) => r.items)} to="/marketplace/students?campus=1" saved={saved} />
          )}
          <ListingRow title="Verified brand picks" subtitle="New products from brands Campinity has verified" icon={BadgeCheck} load={() => searchListings({ sellerType: 'brand', pageSize: 8 }).then((r) => r.items)} to="/marketplace/brands" saved={saved} />
          <ListingRow title="Deals & offers" subtitle="Reduced prices" icon={Tag} load={() => searchListings({ onSale: true, pageSize: 8 }).then((r) => r.items)} to="/marketplace/deals" saved={saved} />
          <ListingRow title="From students" subtitle="New, used and handmade" icon={Sparkles} load={() => searchListings({ sellerType: 'student', pageSize: 8 }).then((r) => r.items)} to="/marketplace/students" saved={saved} />
          <section className="mt-8" aria-label="Recently added">
            <SectionHeader title="Recently added" subtitle="Everything new on the Marketplace" />
            <Results filters={{ ...filters, sort: 'newest' }} collegeId={profile?.collegeId} saved={saved} />
          </section>
        </>
      )}

      <PaymentNotice className="mt-10" />
      {active && section === 'discover' && (
        <button type="button" onClick={clear} className="sr-only focus:not-sr-only"><X className="inline w-4 h-4" /> Clear filters</button>
      )}
    </div>
  )
}
