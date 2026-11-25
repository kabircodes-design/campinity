import { lazy, Suspense } from 'react'

/**
 * The public website at "/" (web only — the Android app goes straight into
 * the app via RootRoute). It lives in src/marketing/ and is loaded as its
 * own chunk, so people using the web app never download it, and the 3D
 * canvas inside it is a further lazy chunk.
 *
 * The previous landing (Nav, HeroPremium, FeatureGrid, …) is unchanged in
 * src/components/ and can be restored by reverting this file.
 */
const MarketingSite = lazy(() => import('../marketing/MarketingSite.jsx'))

export default function LandingPage() {
  return (
    <Suspense fallback={<div className="min-h-screen" style={{ background: '#05070d' }} aria-busy="true" />}>
      <MarketingSite />
    </Suspense>
  )
}
