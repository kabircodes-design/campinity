import { NavLink, useNavigate } from 'react-router-dom'
import {
  BadgeCheck, BedDouble, Bike, BookOpen, Cookie, Dumbbell, GraduationCap, Heart, Info, Laptop, Package, Palette, Scissors, Shirt, Store
} from 'lucide-react'
import { CONDITION_LABELS, PAYMENT_NOTICE } from './policy.js'
import { formatINR, percentOff } from '../firebase/marketplaceService.js'
import PopBurst from '../motion/PopBurst.jsx'
import { usePop, hapticTick } from '../motion/motionHooks.js'
import CampusBuddy from '../mascot/CampusBuddy.jsx'

/** Failed photo: show the tile background instead of a broken-image icon. */
export const hideBrokenImage = (e) => { e.currentTarget.style.visibility = 'hidden' }

export const CATEGORY_ICONS = {
  books: BookOpen, electronics: Laptop, cycles: Bike, fashion: Shirt, hostel: BedDouble,
  sports: Dumbbell, handmade: Scissors, art: Palette, food: Cookie, other: Package
}
export const CATEGORY_TINTS = {
  books: 'bg-amber-50 text-amber-600', electronics: 'bg-blue-50 text-blue-600', cycles: 'bg-emerald-50 text-emerald-600',
  fashion: 'bg-pink-50 text-pink-600', hostel: 'bg-teal-50 text-teal-600', sports: 'bg-orange-50 text-orange-600',
  handmade: 'bg-rose-50 text-rose-600', art: 'bg-violet-50 text-violet-600', food: 'bg-yellow-50 text-yellow-700', other: 'bg-gray-100 text-gray-500'
}

const SECTIONS = [
  { to: '/marketplace', label: 'Discover', end: true },
  { to: '/marketplace/students', label: 'Students' },
  { to: '/marketplace/brands', label: 'Brand stores' },
  { to: '/marketplace/deals', label: 'Deals' },
  { to: '/marketplace/saved', label: 'Saved' },
  { to: '/marketplace/selling', label: 'My selling' }
]

/** Marketplace section navigation (scrolls sideways on phones). */
export function MarketplaceTabs() {
  return (
    <nav aria-label="Marketplace sections" className="-mx-4 px-4 overflow-x-auto scroll-hidden">
      <ul className="flex items-center gap-1.5 min-w-max">
        {SECTIONS.map((s) => (
          <li key={s.to}>
            <NavLink
              to={s.to}
              end={s.end}
              className={({ isActive }) =>
                `inline-flex items-center rounded-full px-3.5 py-1.5 text-[13.5px] font-semibold transition-colors duration-200 ${
                  isActive ? 'bg-gray-900 text-white dark:bg-white dark:text-gray-900' : 'text-gray-600 hover:bg-gray-100'
                }`
              }
            >
              {s.label}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  )
}

/** Who's selling: a student (with campus) or a VERIFIED brand. Only `sellerType: 'brand'` listings — which the rules allow only for approved brands — get the badge. */
export function SellerBadge({ product, compact = false }) {
  if (product.sellerType === 'brand') {
    return (
      <span className="inline-flex min-w-0 items-center gap-1 text-[12px] font-semibold text-blue-600" title="Verified brand on Campinity">
        <BadgeCheck className="w-3.5 h-3.5 flex-shrink-0" aria-hidden="true" />
        <span className="truncate">{product.sellerName}</span>
        {!compact && <span className="sr-only">(verified brand)</span>}
      </span>
    )
  }
  return (
    <span className="inline-flex min-w-0 items-center gap-1 text-[12px] text-gray-500" title="Student seller">
      <GraduationCap className="w-3.5 h-3.5 flex-shrink-0" aria-hidden="true" />
      <span className="truncate">{compact ? product.sellerName : `${product.sellerName}${product.collegeName ? ` · ${product.collegeName}` : ''}`}</span>
    </span>
  )
}

export function PriceTag({ product, size = 'md' }) {
  const off = percentOff(product)
  return (
    <span className="inline-flex flex-wrap items-baseline gap-x-1.5">
      <span className={`font-bold tracking-tight text-gray-900 ${size === 'lg' ? 'text-[26px]' : 'text-[15.5px]'}`}>{product.price === 0 ? 'Free' : formatINR(product.price)}</span>
      {off > 0 && (
        <>
          <span className={`text-gray-400 line-through ${size === 'lg' ? 'text-[15px]' : 'text-[12px]'}`}>{formatINR(product.compareAtPrice)}</span>
          <span className={`font-semibold text-emerald-600 ${size === 'lg' ? 'text-[14px]' : 'text-[11.5px]'}`}>{off}% off</span>
        </>
      )}
    </span>
  )
}

export function ConditionChip({ condition }) {
  if (!condition) return null
  return <span className="inline-flex items-center rounded-full bg-gray-100 px-2 py-0.5 text-[11px] font-semibold text-gray-600">{CONDITION_LABELS[condition] || condition}</span>
}

const STATUS_LABEL = { sold: 'Sold', paused: 'Paused', archived: 'Archived' }

/** A listing card: photo, price (and deal), title, condition, seller. */
export function ProductCard({ product, saved = false, onToggleSave = null }) {
  const navigate = useNavigate()
  const [savePop, popSave] = usePop() // Phase 4B save pop
  const inactive = product.status !== 'active'
  return (
    <article className="group relative rounded-2xl border border-gray-100 bg-white overflow-hidden transition-all duration-200 hover:-translate-y-0.5 hover:shadow-[0_12px_32px_-16px_rgba(15,23,42,0.25)] motion-reduce:hover:translate-y-0">
      <button type="button" onClick={() => navigate(`/marketplace/${product.id}`)} className="block w-full text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500 rounded-2xl" aria-label={`${product.name}, ${product.price === 0 ? 'free' : formatINR(product.price)}`}>
        <div className="relative aspect-[4/5] bg-gray-50 overflow-hidden">
          {product.imageUrl ? (
            <img onError={hideBrokenImage} src={product.imageUrl} alt="" loading="lazy" decoding="async" className={`w-full h-full object-cover transition-transform duration-500 group-hover:scale-[1.03] motion-reduce:group-hover:scale-100 ${inactive ? 'opacity-60' : ''}`} />
          ) : (
            <div className="w-full h-full grid place-items-center text-gray-300"><Package className="w-8 h-8" aria-hidden="true" /></div>
          )}
          {percentOff(product) > 0 && !inactive && (
            <span className="absolute left-2 top-2 rounded-full bg-emerald-600 px-2 py-0.5 text-[11px] font-bold text-white shadow">{percentOff(product)}% off</span>
          )}
          {inactive && (
            <span className="absolute left-2 top-2 rounded-full bg-gray-900/80 px-2.5 py-0.5 text-[11px] font-bold text-white">{STATUS_LABEL[product.status] || product.status}</span>
          )}
        </div>
        <div className="p-3">
          <PriceTag product={product} />
          <h3 className="mt-0.5 text-[13.5px] font-medium leading-snug text-gray-900 line-clamp-2 min-h-[2.4em]">{product.name}</h3>
          <div className="mt-2 flex items-center justify-between gap-2">
            <SellerBadge product={product} compact />
            {product.sellerType === 'student' && <ConditionChip condition={product.condition} />}
          </div>
        </div>
      </button>
      {onToggleSave && (
        <button
          type="button"
          onClick={() => {
            if (!saved) {
              popSave()
              hapticTick()
            }
            onToggleSave(product)
          }}
          aria-label={saved ? `Remove ${product.name} from saved` : `Save ${product.name}`}
          aria-pressed={saved}
          className="absolute right-2 top-2 w-9 h-9 grid place-items-center rounded-full bg-white/90 backdrop-blur shadow-sm text-gray-700 hover:scale-105 active:scale-95 transition-transform"
        >
          <PopBurst popKey={savePop} color="#ef4444">
            <Heart className="w-[17px] h-[17px]" fill={saved ? '#ef4444' : 'none'} stroke={saved ? '#ef4444' : 'currentColor'} aria-hidden="true" />
          </PopBurst>
        </button>
      )}
    </article>
  )
}

export function ProductGrid({ children, className = '' }) {
  return <div className={`grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:gap-4 ${className}`}>{children}</div>
}

export function ProductCardSkeleton() {
  return (
    <div className="rounded-2xl border border-gray-100 bg-white overflow-hidden" aria-hidden="true">
      <div className="aspect-[4/5] rounded-none cm-skeleton" />
      <div className="p-3 space-y-2">
        <div className="h-4 w-16 rounded cm-skeleton" />
        <div className="h-3.5 w-full rounded cm-skeleton" />
        <div className="h-3 w-24 rounded cm-skeleton" />
      </div>
    </div>
  )
}

export function GridSkeleton({ count = 8 }) {
  return (
    <ProductGrid>
      <span className="sr-only" role="status">Loading listings…</span>
      {Array.from({ length: count }).map((_, i) => <ProductCardSkeleton key={i} />)}
    </ProductGrid>
  )
}

// Phase 4B: the mascot by default (`mood`); pass mood={null} for the plain icon.
export function EmptyState({ icon: Icon = Store, mood = 'curious', title, body, action = null }) {
  return (
    <div className="cm-rise rounded-2xl border border-dashed border-gray-200 bg-white px-6 py-12 text-center">
      {mood ? (
        <CampusBuddy mood={mood} size={72} />
      ) : (
        <span className="mx-auto grid w-12 h-12 place-items-center rounded-2xl bg-gray-50 text-gray-400"><Icon className="w-6 h-6" aria-hidden="true" /></span>
      )}
      <p className="mt-4 text-[15px] font-semibold text-gray-900">{title}</p>
      {body && <p className="mt-1.5 text-[13.5px] text-gray-500 max-w-sm mx-auto">{body}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  )
}

/** Campinity facilitates discovery and messaging — not payments. No buyer-protection claims. */
export function PaymentNotice({ className = '' }) {
  return (
    <p className={`flex items-start gap-2 rounded-xl bg-gray-50 px-3.5 py-3 text-[12.5px] leading-relaxed text-gray-600 ${className}`}>
      <Info className="w-4 h-4 mt-0.5 flex-shrink-0 text-gray-400" aria-hidden="true" />
      <span>{PAYMENT_NOTICE}</span>
    </p>
  )
}

export function SectionHeader({ title, subtitle, action = null, id }) {
  return (
    <div className="flex items-end justify-between gap-3 mb-3">
      <div className="min-w-0">
        <h2 id={id} className="text-[17px] font-bold tracking-tight text-gray-900">{title}</h2>
        {subtitle && <p className="text-[12.5px] text-gray-500 mt-0.5">{subtitle}</p>}
      </div>
      {action}
    </div>
  )
}
