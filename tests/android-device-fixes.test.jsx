// Regressions for bugs found during real-device (Galaxy A15) testing.
//  1. A private-community requester who reopened the page saw "Request to
//     Join" again (the page never loaded their pending request); tapping it
//     re-wrote a create-only request and showed the raw
//     "PERMISSION_DENIED: evaluation error at L1404…" text.
import { beforeEach, describe, expect, test, vi } from 'vitest'

const SRC = vi.hoisted(() => process.env.SRC_DIR)
const m = vi.hoisted(() => ({ docs: {}, writes: [] }))

vi.mock(`${SRC}/firebase/firebase.js`, () => ({ auth: { currentUser: { uid: 'bob' } }, db: {}, storage: {}, default: {} }))
vi.mock('firebase/firestore', async (orig) => ({
  ...(await orig()),
  doc: (_db, ...parts) => parts.join('/'),
  getDoc: async (ref) => ({ exists: () => ref in m.docs, data: () => m.docs[ref] }),
  setDoc: async (ref, data) => {
    if (ref in m.docs) {
      const e = new Error('PERMISSION_DENIED: evaluation error at L1404:24 for \'update\'')
      e.code = 'permission-denied'
      throw e
    }
    m.writes.push([ref, data])
    m.docs[ref] = data
  },
  serverTimestamp: () => 'ts'
}))

const svc = await import(`${SRC}/firebase/communityService.js`)
const { friendlyError } = await import(`${SRC}/pages/CommunityDetailPage.jsx`)

beforeEach(() => {
  m.docs = {}
  m.writes = []
})

describe('private community join request (device bug)', () => {
  test('the requester can read back their own pending request', async () => {
    m.docs['communityRequests/coders_bob'] = { uid: 'bob', communityId: 'coders', status: 'pending' }
    expect(await svc.getMyJoinRequest('coders', 'bob')).toMatchObject({ status: 'pending' })
    expect(await svc.getMyJoinRequest('coders', 'carol')).toBeNull()
    expect(await svc.getMyJoinRequest('coders', null)).toBeNull()
  })
  test('requesting again over a pending request is a no-op, not a denied update', async () => {
    m.docs['communityRequests/coders_bob'] = { uid: 'bob', communityId: 'coders', status: 'pending' }
    await expect(svc.requestToJoin('coders', 'bob')).resolves.toBeUndefined()
    expect(m.writes).toEqual([])
  })
  test('a first request is still created', async () => {
    await svc.requestToJoin('coders', 'bob')
    expect(m.writes).toEqual([['communityRequests/coders_bob', { communityId: 'coders', uid: 'bob', status: 'pending', requestedAt: 'ts' }]])
  })
})

describe('friendlyError (community page)', () => {
  test('Firebase errors never reach the user verbatim', () => {
    const e = Object.assign(new Error('PERMISSION_DENIED: evaluation error at L1404:24'), { code: 'permission-denied' })
    expect(friendlyError(e, "Couldn't send your request. Please try again.")).toBe("Couldn't send your request. Please try again.")
  })
  test('our own messages are kept; empty errors fall back', () => {
    expect(friendlyError(new Error('You need to be signed in to request to join.'), 'x')).toBe('You need to be signed in to request to join.')
    expect(friendlyError(undefined, 'fallback')).toBe('fallback')
  })
})

//  2. Radar re-opened as "Off. You're not shared" for a user the server had
//     visible: the profile mapper dropped radarVisible.
describe('profile mapper keeps the Radar opt-in (device bug)', () => {
  test('radarVisible survives mapProfileDoc; only an explicit true is on', async () => {
    const { mapProfileDoc } = await import(`${SRC}/firebase/profileService.js`)
    expect(mapProfileDoc({ radarVisible: true }).radarVisible).toBe(true)
    expect(mapProfileDoc({ radarVisible: false }).radarVisible).toBe(false)
    expect(mapProfileDoc({}).radarVisible).toBe(false)
    expect(mapProfileDoc({ radarVisible: 'true' }).radarVisible).toBe(false)
  })
  test('so Radar opens ON for a user who opted in', async () => {
    const { mapProfileDoc } = await import(`${SRC}/firebase/profileService.js`)
    const { isRadarOptedIn, isRadarEligible } = await import(`${SRC}/radar/radarEligibility.js`)
    const profile = mapProfileDoc({ verifiedCampus: true, collegeId: 'c1', radarVisible: true })
    expect(isRadarEligible(profile) && isRadarOptedIn(profile)).toBe(true)
  })
})

//  3. A saved Marketplace listing showed "Unsupported item" in the Saved
//     library: Marketplace saves use entityType 'product', which the
//     library's registry didn't know.
describe('Saved library shows saved Marketplace listings (device bug)', () => {
  test('a product save renders its name and price and opens the listing', async () => {
    const { render, screen, fireEvent, cleanup } = await import('@testing-library/react')
    const { MemoryRouter, Routes, Route } = await import('react-router-dom')
    const { default: SavedItemCard } = await import(`${SRC}/saved/SavedItemCard.jsx`)
    const item = { entityType: 'product', entityId: 'dt-book', preview: { name: 'DSA textbook', price: 350, imageUrl: '' } }
    render(
      <MemoryRouter initialEntries={['/saved']}>
        <Routes>
          <Route path="/saved" element={<SavedItemCard item={item} currentUid="bob" />} />
          <Route path="/marketplace/:id" element={<p>listing page</p>} />
        </Routes>
      </MemoryRouter>
    )
    const tile = await screen.findByRole('button', { name: 'DSA textbook, ₹350' })
    expect(screen.queryByText('Unsupported item')).toBeNull()
    fireEvent.click(tile)
    expect(await screen.findByText('listing page')).toBeTruthy()
    cleanup()
  })
})

//  4. (2026-11-28) The native splash stayed over a fully loaded app after the
//     first launch following an in-place update: RootRoute's single hide()
//     raced the splash appearing. A safety net re-hides it (idempotent).
// Mimics a Capacitor plugin proxy: every unknown property is a "native method",
// including "then" — which is what broke promise resolution on the device.
const capProxy = (name, impl) => new Proxy(impl, { get: (t, k) => (k in t ? t[k] : () => { throw new Error(`"${name}.${String(k)}()" is not implemented on android`) }) })
describe('native splash safety net (device bug)', () => {
  test('device regression: the default loaders never resolve a promise WITH a plugin proxy', async () => {
    const src = (await import('node:fs')).readFileSync(`${SRC}/native/splashSafetyNet.js`, 'utf8')
    expect(src).not.toMatch(/\.then\(\(m\) => m\.(SplashScreen|App)\)/)
    // and a proxy really does poison promise resolution (why the wrapper exists)
    await expect(Promise.resolve().then(() => capProxy('SplashScreen', {}))).rejects.toThrow(/SplashScreen\.then\(\)/)
  })
  test('native: hides again after the retry delays and on every resume; web: does nothing', async () => {
    vi.useFakeTimers()
    const core = await import('@capacitor/core')
    const spy = vi.spyOn(core.Capacitor, 'isNativePlatform')
    const { installSplashSafetyNet } = await import(`${SRC}/native/splashSafetyNet.js`)
    const hides = []
    let resume = null
    const loadSplash = async () => ({ plugin: capProxy('SplashScreen', { hide: async (o) => { hides.push(o) } }) })
    const loadApp = async () => ({ plugin: capProxy('App', { addListener: async (name, cb) => { if (name === 'resume') resume = cb; return { remove() { resume = null } } } }) })
    spy.mockReturnValue(false)
    installSplashSafetyNet({ delays: [100, 200], loadSplash, loadApp })
    await vi.advanceTimersByTimeAsync(500)
    expect(hides).toEqual([])
    spy.mockReturnValue(true)
    const stop = installSplashSafetyNet({ delays: [100, 200], loadSplash, loadApp })
    await vi.advanceTimersByTimeAsync(250)
    expect(hides).toHaveLength(2)
    resume()
    await vi.advanceTimersByTimeAsync(1)
    expect(hides).toHaveLength(3)
    stop()
    expect(resume).toBeNull()
    spy.mockRestore()
    vi.useRealTimers()
  })
})
