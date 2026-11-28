import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Heart } from 'lucide-react'
import { auth } from '../firebase/firebase.js'
import { getSavedListings } from '../firebase/marketplaceService.js'
import { EmptyState, GridSkeleton, MarketplaceTabs, ProductCard, ProductGrid } from './components.jsx'
import { useSavedProducts } from './useSavedProducts.js'

/** Listings the user saved (their private savedItems). Removed listings simply drop out. */
export default function SavedListingsPage() {
  const uid = auth.currentUser?.uid
  const saved = useSavedProducts(uid)
  const [state, setState] = useState({ status: 'loading', items: [] })

  useEffect(() => {
    let cancelled = false
    getSavedListings(uid)
      .then((items) => !cancelled && setState({ status: 'ready', items }))
      .catch(() => !cancelled && setState({ status: 'error', items: [] }))
    return () => { cancelled = true }
  }, [uid])

  // Unsaving here removes the card straight away.
  const visible = state.items.filter((p) => saved.savedIds.has(p.id) || state.status !== 'ready')

  return (
    <div className="max-w-6xl mx-auto px-4 pt-4 pb-24 lg:pt-8">
      <h1 className="text-[26px] lg:text-[30px] font-extrabold tracking-tight text-gray-900">Saved listings</h1>
      <p className="mt-1 text-[14px] text-gray-500">Only you can see what you’ve saved.</p>
      <div className="mt-4"><MarketplaceTabs /></div>
      <div className="mt-6">
        {state.status === 'loading' ? <GridSkeleton count={4} /> : state.status === 'error' ? (
          <EmptyState mood="oops" title="Couldn’t load your saved listings" body="Check your connection and try again." />
        ) : visible.length === 0 ? (
          <EmptyState icon={Heart} title="Nothing saved yet" body="Tap the heart on any listing to keep it here." action={<Link to="/marketplace" className="inline-flex items-center rounded-full bg-gray-900 px-4 py-2 text-[13.5px] font-semibold text-white dark:bg-white dark:text-gray-900">Browse the Marketplace</Link>} />
        ) : (
          <ProductGrid>{visible.map((p) => <ProductCard key={p.id} product={p} saved={saved.savedIds.has(p.id)} onToggleSave={saved.toggleSave} />)}</ProductGrid>
        )}
      </div>
    </div>
  )
}
