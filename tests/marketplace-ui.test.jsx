// Campus Marketplace UI: search + filters (URL-driven, paginated service
// calls), the product page's contact / unavailable / owner states, the
// listing editor's validation + prohibited-items check + payload, the brand
// application states, and the enquiry card in chat. Services are mocked —
// the security of every write is covered by the emulator rules tests
// (tests/rules/marketplace.emulator.test.mjs).
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'

vi.setConfig({ testTimeout: 30000 })

const SRC = vi.hoisted(() => process.env.SRC_DIR)
const s = vi.hoisted(() => ({ me: 'buyer', calls: [], product: null, identity: null, application: null, brand: null, searchPages: [], fail: {} }))

vi.mock(`${SRC}/firebase/firebase.js`, () => ({ auth: { get currentUser() { return { uid: s.me, email: `${s.me}@college.test` } } }, db: {}, storage: {}, default: {} }))
vi.mock(`${SRC}/firebase/marketplaceService.js`, () => ({
  PAGE_SIZE: 24,
  formatINR: (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`,
  percentOff: (p) => (p.compareAtPrice && p.compareAtPrice > p.price ? Math.round(((p.compareAtPrice - p.price) / p.compareAtPrice) * 100) : 0),
  searchListings: async (opts) => {
    s.calls.push(['search', opts])
    const page = s.searchPages.length ? s.searchPages.shift() : { items: [], cursor: null, hasMore: false }
    return page
  },
  getCategoryCounts: async () => ({}),
  getProductById: async (id) => { s.calls.push(['get', id]); return s.product && s.product.id === id ? s.product : null },
  getRelatedListings: async () => [],
  recordProductView: (...a) => { s.calls.push(['view', ...a]) },
  getListingStats: async () => ({ views: 12, enquiries: 3, saves: 2 }),
  setListingStatus: async (...a) => { s.calls.push(['status', ...a]); if (s.fail.status) throw Object.assign(new Error('no'), { code: 'permission-denied' }) },
  deleteListing: async (...a) => { s.calls.push(['delete', ...a]) },
  validatePhoto: (f) => (/^image\//.test(f.type) ? null : 'Use a JPG, PNG, WEBP or HEIC photo.'),
  uploadListingPhoto: async (uid, f) => { s.calls.push(['upload', uid, f.name]); return `https://firebasestorage.test/v0/b/x/o/products%2F${uid}%2F${f.name}?alt=media` },
  createListing: async (...a) => { s.calls.push(['create', ...a]); return 'new-listing' },
  updateListing: async (...a) => { s.calls.push(['update', ...a]) }
}))
vi.mock(`${SRC}/firebase/sellerService.js`, () => ({
  getMySellerIdentity: async () => s.identity,
  getSellerProfile: async () => ({ displayName: 'Stu', bio: 'Final-year mech student' }),
  getBrand: async () => s.brand,
  getActiveBrands: async () => [],
  getBrandApplication: async () => s.application,
  saveBrandApplication: async (uid, form, opts) => { s.calls.push(['saveApp', uid, form, opts]); return opts.submit ? 'submitted' : 'draft' },
  uploadBrandEvidence: async () => 'brandEvidence/x/doc.pdf',
  uploadBrandLogo: async () => 'https://logo.test/l.png'
}))
vi.mock(`${SRC}/marketplace/useSavedProducts.js`, () => ({ useSavedProducts: () => ({ savedIds: new Set(), toggleSave: (p) => s.calls.push(['save', p.id]) }) }))
vi.mock(`${SRC}/context/AuthContext.jsx`, () => ({ useAuth: () => ({ profile: { displayName: 'Me', collegeId: 'iitb', collegeName: 'IIT Bombay' } }) }))
vi.mock(`${SRC}/firebase/chatService.js`, () => ({ getOrCreateChat: async (a, b) => { s.calls.push(['chat', a, b]); return { chatId: `${a}_${b}` } } }))
vi.mock(`${SRC}/access/useMyVerification.js`, () => ({ useMyVerification: () => true }))
vi.mock(`${SRC}/access/VerificationGate.jsx`, () => ({ default: () => null }))
vi.mock(`${SRC}/components/ReportModal.jsx`, () => ({ default: ({ open, targetType, targetId }) => (open ? <div role="dialog" aria-label="Report">{`${targetType}:${targetId}`}</div> : null) }))
vi.mock(`${SRC}/firebase/postService.js`, () => ({ getPostById: async () => null }))
vi.mock(`${SRC}/firebase/storyService.js`, () => ({ getStoryById: async () => null }))
vi.mock(`${SRC}/media/privateMedia.jsx`, () => ({ PrivateMedia: () => null }))

const { MemoryRouter, Routes, Route, useLocation } = await import('react-router-dom')
const { default: MarketplaceHome } = await import(`${SRC}/marketplace/MarketplaceHome.jsx`)
const { default: ProductDetailPage } = await import(`${SRC}/marketplace/ProductDetailPage.jsx`)
const { default: ListingEditorPage } = await import(`${SRC}/marketplace/ListingEditorPage.jsx`)
const { default: BrandApplyPage } = await import(`${SRC}/marketplace/BrandApplyPage.jsx`)
const { default: SharedCard } = await import(`${SRC}/sharing/SharedCard.jsx`)

function Where() {
  const loc = useLocation()
  return <p data-testid="where">{loc.pathname}{loc.search}|{loc.state ? JSON.stringify(loc.state) : ''}</p>
}
const renderAt = (path, routes) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>{routes}</Routes>
      <Where />
    </MemoryRouter>
  )
const where = () => screen.getByTestId('where').textContent

const listing = (over = {}) => ({
  id: 'p1', name: 'Casio fx-991EX', description: 'Barely used', category: 'electronics', price: 900, compareAtPrice: 1200, negotiable: true,
  condition: 'like_new', quantity: 1, images: ['https://img.test/1.png', 'https://img.test/2.png'], imageUrl: 'https://img.test/1.png',
  fulfilment: { pickup: true, delivery: false, note: '' }, status: 'active', sellerId: 'stu', sellerType: 'student', sellerName: 'Stu', collegeName: 'IIT Bombay', ...over
})

beforeEach(() => {
  s.me = 'buyer'
  s.calls = []
  s.product = null
  s.identity = null
  s.application = null
  s.brand = null
  s.searchPages = []
  s.fail = {}
})
afterEach(() => cleanup())

describe('Marketplace search and filters', () => {
  const home = (path, section = 'students') => renderAt(path, <Route path="/marketplace/*" element={<MarketplaceHome section={section} />} />)

  test('a section searches with its fixed seller type, and the search box drives the URL + query', async () => {
    s.searchPages = [{ items: [listing()], cursor: null, hasMore: false }, { items: [], cursor: null, hasMore: false }]
    home('/marketplace/students')
    await screen.findByText('Casio fx-991EX')
    expect(s.calls.find((c) => c[0] === 'search')[1]).toMatchObject({ sellerType: 'student', status: 'active', sort: 'newest', q: '' })

    fireEvent.change(screen.getByRole('searchbox', { name: 'Search the Marketplace' }), { target: { value: ' calculator ' } })
    fireEvent.submit(screen.getByRole('search'))
    await waitFor(() => expect(where()).toContain('q=calculator'))
    await waitFor(() => expect(s.calls.filter((c) => c[0] === 'search').at(-1)[1]).toMatchObject({ q: 'calculator', sellerType: 'student' }))
    expect(await screen.findByText('Nothing matches yet')).toBeTruthy()
  })

  test('filters from the URL reach the query (category, condition, price range, sort, availability, campus)', async () => {
    s.searchPages = [{ items: [], cursor: null, hasMore: false }]
    home('/marketplace/students?cat=books&cond=good&min=100&max=500&sort=price_asc&avail=sold&campus=1')
    await screen.findByText('Nothing matches yet')
    expect(s.calls.find((c) => c[0] === 'search')[1]).toMatchObject({ category: 'books', condition: 'good', minPrice: 100, maxPrice: 500, sort: 'price_asc', status: 'sold', collegeId: 'iitb' })
  })

  test('results are paginated with a cursor (“Load more”), never all at once', async () => {
    s.searchPages = [
      { items: [listing({ id: 'a', name: 'Item A' })], cursor: 'CUR1', hasMore: true },
      { items: [listing({ id: 'b', name: 'Item B' })], cursor: null, hasMore: false }
    ]
    home('/marketplace/deals', 'deals')
    await screen.findByText('Item A')
    expect(s.calls.find((c) => c[0] === 'search')[1]).toMatchObject({ onSale: true })
    fireEvent.click(screen.getByRole('button', { name: 'Load more' }))
    await screen.findByText('Item B')
    const searches = s.calls.filter((c) => c[0] === 'search')
    expect(searches.at(-1)[1]).toMatchObject({ cursor: 'CUR1', onSale: true })
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull()
  })
})

describe('Product detail', () => {
  const detail = (id = 'p1', state) =>
    render(
      <MemoryRouter initialEntries={[{ pathname: `/marketplace/${id}`, state }]}>
        <Routes>
          <Route path="/marketplace/:productId" element={<ProductDetailPage />} />
          <Route path="/messages/:chatId" element={<p>chat</p>} />
          <Route path="/marketplace/selling" element={<p>selling</p>} />
        </Routes>
        <Where />
      </MemoryRouter>
    )

  test('“Message Seller” opens the 1:1 chat carrying the listing as enquiry context; a view is recorded', async () => {
    s.product = listing()
    detail()
    const btn = await screen.findByRole('button', { name: 'Message Seller' })
    expect(screen.getByText(/doesn’t take payments/)).toBeTruthy()
    expect(s.calls).toContainEqual(['view', 'p1', 'stu', 'buyer'])
    fireEvent.click(btn)
    await waitFor(() => expect(where()).toContain('/messages/buyer_stu'))
    expect(s.calls).toContainEqual(['chat', 'buyer', 'stu'])
    expect(JSON.parse(where().split('|')[1])).toEqual({ enquiry: { productId: 'p1', productName: 'Casio fx-991EX', imageUrl: 'https://img.test/1.png', price: 900 } })
  })

  test('a brand listing says “Contact Brand” and links to the store', async () => {
    s.product = listing({ sellerType: 'brand', sellerId: 'brandco', sellerName: 'Chai Co', condition: 'new' })
    s.brand = { name: 'Chai Co', description: 'Tea for hostels', status: 'active', verified: true }
    detail()
    expect(await screen.findByRole('button', { name: 'Contact Brand' })).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Visit store' }).getAttribute('href')).toBe('/marketplace/brand/brandco')
  })

  test('a sold listing cannot be contacted', async () => {
    s.product = listing({ status: 'sold' })
    detail()
    const btn = await screen.findByRole('button', { name: 'Message Seller' })
    expect(btn.disabled).toBe(true)
    expect(screen.getByText('This item has been sold.')).toBeTruthy()
    fireEvent.click(btn)
    expect(s.calls.some((c) => c[0] === 'chat')).toBe(false)
  })

  test('a missing / removed listing shows an unavailable state', async () => {
    detail('gone')
    expect(await screen.findByText('This listing isn’t available')).toBeTruthy()
  })

  test('report listing and report seller open the report flow for the right target', async () => {
    s.product = listing()
    detail()
    fireEvent.click(await screen.findByRole('button', { name: 'Report listing' }))
    expect(screen.getByRole('dialog', { name: 'Report' }).textContent).toBe('product:p1')
    cleanup()
    detail()
    fireEvent.click(await screen.findByRole('button', { name: 'Report seller' }))
    expect(screen.getByRole('dialog', { name: 'Report' }).textContent).toBe('user:stu')
  })

  test('the owner sees stats and management instead of contact, and can pause / mark sold', async () => {
    s.me = 'stu'
    s.product = listing()
    detail()
    expect(await screen.findByText('Your listing')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Message Seller' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Report listing' })).toBeNull()
    await screen.findByText('12')
    fireEvent.click(screen.getByRole('button', { name: 'Pause' }))
    await screen.findByRole('button', { name: 'Publish' })
    expect(s.calls).toContainEqual(['status', 'p1', 'paused'])
    fireEvent.click(screen.getByRole('button', { name: 'Mark as sold' }))
    await waitFor(() => expect(s.calls).toContainEqual(['status', 'p1', 'sold']))
  })

  test('a listing paused by Campinity cannot be re-published by the owner', async () => {
    s.me = 'stu'
    s.product = listing({ status: 'paused', pausedByAdmin: true })
    detail()
    expect(await screen.findByText(/Paused by Campinity/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Publish' }).disabled).toBe(true)
  })
})

describe('Listing editor', () => {
  const editor = (path = '/marketplace/sell/new') =>
    renderAt(path, (
      <>
        <Route path="/marketplace/sell/new" element={<ListingEditorPage />} />
        <Route path="/marketplace/sell/start" element={<p>onboarding</p>} />
        <Route path="/marketplace/:productId" element={<p>listing page</p>} />
      </>
    ))
  const student = { student: { displayName: 'Stu', status: 'active' }, brand: null }

  test('someone who isn’t a seller yet is sent to onboarding', async () => {
    s.identity = { student: null, brand: null }
    editor()
    await waitFor(() => expect(where()).toContain('/marketplace/sell/start'))
  })

  test('publishing an empty form shows every missing field and saves nothing', async () => {
    s.identity = student
    editor()
    fireEvent.click(await screen.findByRole('button', { name: 'Publish listing' }))
    expect(await screen.findByText(/Give it a title/)).toBeTruthy()
    expect(screen.getByText('Pick a category.')).toBeTruthy()
    expect(screen.getByText('Pick the condition.')).toBeTruthy()
    expect(screen.getByText(/Enter a price/)).toBeTruthy()
    expect(screen.getByText('Add at least one photo.')).toBeTruthy()
    expect(s.calls.some((c) => c[0] === 'create')).toBe(false)
  })

  const fillValid = async (container) => {
    fireEvent.change(await screen.findByLabelText('Title'), { target: { value: 'Hero Sprint cycle' } })
    fireEvent.click(screen.getByRole('button', { name: /Cycles & accessories/ }))
    fireEvent.click(screen.getByRole('radio', { name: 'Good' }))
    fireEvent.change(screen.getByLabelText('Price (₹)'), { target: { value: '3500' } })
    const file = new File(['x'], 'cycle.png', { type: 'image/png' })
    fireEvent.change(container.querySelector('input[type="file"]'), { target: { files: [file] } })
    await waitFor(() => expect(s.calls.some((c) => c[0] === 'upload')).toBe(true))
  }

  test('a valid student listing is created with the seller identity and opens its page', async () => {
    s.identity = student
    const { container } = editor()
    await fillValid(container)
    fireEvent.click(screen.getByRole('button', { name: 'Publish listing' }))
    await waitFor(() => expect(where()).toContain('/marketplace/new-listing'))
    const [, uid, form, seller] = s.calls.find((c) => c[0] === 'create')
    expect(uid).toBe('buyer')
    expect(form).toMatchObject({ name: 'Hero Sprint cycle', category: 'cycles', condition: 'good', price: '3500', status: 'active' })
    expect(form.images).toHaveLength(1)
    expect(seller).toEqual({ type: 'student', name: 'Stu', collegeId: 'iitb', collegeName: 'IIT Bombay' })
  })

  test('“Save without publishing” creates a paused listing', async () => {
    s.identity = student
    const { container } = editor()
    await fillValid(container)
    fireEvent.click(screen.getByRole('button', { name: 'Save without publishing' }))
    await waitFor(() => expect(s.calls.find((c) => c[0] === 'create')?.[2].status).toBe('paused'))
  })

  test('a prohibited item is blocked before it is ever sent', async () => {
    s.identity = student
    const { container } = editor()
    await fillValid(container)
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Replica Rolex watch' } })
    expect(await screen.findByText(/This looks like a prohibited item \(Counterfeit or replica goods\)/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Publish listing' }))
    await new Promise((r) => setTimeout(r, 50))
    expect(s.calls.some((c) => c[0] === 'create')).toBe(false)
  })

  test('a non-photo upload is refused with a clear message', async () => {
    s.identity = student
    const { container } = editor()
    await screen.findByLabelText('Title')
    fireEvent.change(container.querySelector('input[type="file"]'), { target: { files: [new File(['x'], 'notes.pdf', { type: 'application/pdf' })] } })
    expect(await screen.findByText('Use a JPG, PNG, WEBP or HEIC photo.')).toBeTruthy()
    expect(s.calls.some((c) => c[0] === 'upload')).toBe(false)
  })
})

describe('Brand application', () => {
  const apply = () => renderAt('/marketplace/brand/apply', <Route path="/marketplace/brand/apply" element={<BrandApplyPage />} />)

  test('submitting needs business details and at least one private document', async () => {
    apply()
    fireEvent.click(await screen.findByRole('button', { name: 'Submit for review' }))
    expect(await screen.findByText('Use 2–60 characters.')).toBeTruthy()
    expect(screen.getByText('Attach at least one document that shows you run this business.')).toBeTruthy()
    expect(s.calls.some((c) => c[0] === 'saveApp')).toBe(false)
  })

  test('a draft can be saved without documents', async () => {
    apply()
    fireEvent.change(await screen.findByLabelText('Brand or business name'), { target: { value: 'Chai Co' } })
    fireEvent.change(screen.getByLabelText('Main category'), { target: { value: 'food' } })
    fireEvent.change(screen.getByLabelText('What do you sell?'), { target: { value: 'Packaged tea blends for hostel students.' } })
    fireEvent.change(screen.getByLabelText('Business location'), { target: { value: 'Pune' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }))
    await screen.findByText('Draft saved.')
    const [, uid, form, opts] = s.calls.find((c) => c[0] === 'saveApp')
    expect(uid).toBe('buyer')
    expect(form).toMatchObject({ brandName: 'Chai Co', category: 'food', contactEmail: 'buyer@college.test' })
    expect(opts.submit).toBe(false)
  })

  test('under review: locked, no submit button', async () => {
    s.application = { status: 'under_review', brandName: 'Chai Co', category: 'food', description: 'x'.repeat(30), contactEmail: 'a@b.co', location: 'Pune', evidencePaths: ['brandEvidence/buyer/a.pdf'] }
    apply()
    expect(await screen.findByText('Being reviewed')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Submit for review|Update application/ })).toBeNull()
  })

  test('rejected: shows the reviewer’s note and offers to resubmit', async () => {
    s.application = { status: 'rejected', rejectionReason: 'The GST certificate is unreadable.', brandName: 'Chai Co', category: 'food', description: 'x'.repeat(30), contactEmail: 'a@b.co', location: 'Pune', evidencePaths: ['brandEvidence/buyer/a.pdf'] }
    apply()
    expect(await screen.findByText('The GST certificate is unreadable.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Resubmit for review' })).toBeTruthy()
  })
})

describe('Enquiry card in chat', () => {
  const card = (msg) => render(<MemoryRouter><SharedCard message={msg} currentUid="stu" /><Where /></MemoryRouter>)
  const msg = { type: 'shared_product', sharedPayload: { referenceId: 'p1', referenceType: 'product', preview: { title: 'Casio fx-991EX' } } }

  test('shows the live listing and opens it', async () => {
    s.product = listing()
    card(msg)
    const el = await screen.findByTestId('shared-product-card')
    expect(within(el).getByText('Casio fx-991EX')).toBeTruthy()
    expect(within(el).getByText('₹900')).toBeTruthy()
    fireEvent.click(el)
    expect(where()).toContain('/marketplace/p1')
  })

  test('says when the listing has sold, and handles a removed one', async () => {
    s.product = listing({ status: 'sold' })
    card(msg)
    expect(await screen.findByText('Sold')).toBeTruthy()
    cleanup()
    s.product = null
    card(msg)
    expect(await screen.findByText('This listing is no longer available.')).toBeTruthy()
  })
})
