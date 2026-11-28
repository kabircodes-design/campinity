import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ArrowLeft, BadgeCheck, CheckCircle2, GraduationCap, ShieldAlert, Store } from 'lucide-react'
import { auth } from '../firebase/firebase.js'
import { useAuth } from '../context/AuthContext.jsx'
import { useMyVerification } from '../access/useMyVerification.js'
import { activateStudentSelling, getMySellerIdentity } from '../firebase/sellerService.js'
import { SELLER_TERMS } from './policy.js'

/**
 * Student seller activation: a campus-verified student picks a seller name,
 * an optional bio, and accepts the seller terms. Their campus comes from the
 * verified profile (the rules check it). No private account details are shown
 * to buyers — only the seller name, bio and campus.
 */
export default function SellerOnboardingPage() {
  const navigate = useNavigate()
  const uid = auth.currentUser?.uid
  const { profile } = useAuth()
  const verified = useMyVerification()
  const [identity, setIdentity] = useState(null)
  const [displayName, setDisplayName] = useState('')
  const [bio, setBio] = useState('')
  const [agreed, setAgreed] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    getMySellerIdentity(uid).then(setIdentity).catch(() => setIdentity({ student: null, brand: null, application: null }))
  }, [uid])
  useEffect(() => {
    if (!displayName && profile?.displayName) setDisplayName(profile.displayName)
  }, [profile?.displayName]) // eslint-disable-line react-hooks/exhaustive-deps

  if (identity?.student) {
    return (
      <Shell>
        <div className="text-center">
          <CheckCircle2 className="mx-auto w-10 h-10 text-emerald-500" aria-hidden="true" />
          <h1 className="mt-3 text-[22px] font-bold text-gray-900">You’re already selling</h1>
          <p className="mt-1 text-[14px] text-gray-500">as {identity.student.displayName}{identity.student.status === 'suspended' ? ' — selling is currently suspended.' : '.'}</p>
          <div className="mt-6 flex justify-center gap-2">
            <Link to="/marketplace/sell/new" className="rounded-full bg-blue-600 px-5 py-2.5 text-[14px] font-semibold text-white">Create a listing</Link>
            <Link to="/marketplace/selling" className="rounded-full border border-gray-200 px-5 py-2.5 text-[14px] font-semibold text-gray-900">My selling</Link>
          </div>
        </div>
      </Shell>
    )
  }

  const notEligible = verified === false || profile?.moderationStatus === 'suspended'
  const valid = displayName.trim().length >= 2 && displayName.trim().length <= 60 && bio.length <= 300 && agreed

  const submit = async (e) => {
    e.preventDefault()
    if (!valid || saving) return
    setSaving(true)
    setError('')
    try {
      await activateStudentSelling(uid, { displayName, bio, collegeId: profile?.collegeId || null, collegeName: profile?.collegeName || '' })
      navigate('/marketplace/sell/new', { replace: true })
    } catch (err) {
      setError(err?.code === 'permission-denied' ? 'We couldn’t activate selling for this account. Make sure your campus is verified and your account is in good standing.' : 'Something went wrong. Please try again.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Shell>
      <span className="grid w-12 h-12 place-items-center rounded-2xl bg-blue-50 text-blue-600"><GraduationCap className="w-6 h-6" aria-hidden="true" /></span>
      <h1 className="mt-4 text-[24px] font-extrabold tracking-tight text-gray-900">Start selling on campus</h1>
      <p className="mt-1.5 text-[14px] text-gray-500 leading-relaxed">Sell new or used things, your handmade work or your own small business’s products to verified students.</p>

      {notEligible ? (
        <div className="mt-6 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-[13.5px] text-amber-800" role="alert">
          <p className="flex items-center gap-2 font-semibold"><ShieldAlert className="w-4 h-4" aria-hidden="true" /> {profile?.moderationStatus === 'suspended' ? 'Your account is restricted' : 'Verify your campus first'}</p>
          <p className="mt-1">{profile?.moderationStatus === 'suspended' ? 'Selling isn’t available while your account is restricted.' : 'Selling is for campus-verified students. It only takes a minute.'}</p>
          {profile?.moderationStatus !== 'suspended' && <Link to="/verify-college" className="mt-3 inline-flex rounded-full bg-amber-600 px-4 py-2 text-white font-semibold">Verify my campus</Link>}
        </div>
      ) : (
        <form onSubmit={submit} className="mt-6 space-y-5" noValidate>
          <div>
            <label htmlFor="seller-name" className="block text-[13.5px] font-semibold text-gray-900">Seller name</label>
            <p className="text-[12.5px] text-gray-500">Shown on your listings. Your email and phone are never shown.</p>
            <input id="seller-name" value={displayName} onChange={(e) => setDisplayName(e.target.value)} maxLength={60} className="mt-2 w-full h-12 rounded-xl border border-gray-200 bg-white px-4 text-[16px] text-gray-900 outline-none focus:border-blue-500 focus:ring-4 focus:ring-blue-500/15" />
          </div>
          <div>
            <label htmlFor="seller-bio" className="block text-[13.5px] font-semibold text-gray-900">About you <span className="font-normal text-gray-500">(optional)</span></label>
            <textarea id="seller-bio" value={bio} onChange={(e) => setBio(e.target.value)} maxLength={300} rows={3} placeholder="e.g. Second-year design student — I make tote bags and prints." className="mt-2 w-full rounded-xl border border-gray-200 bg-white px-4 py-3 text-[16px] text-gray-900 outline-none focus:border-blue-500 focus:ring-4 focus:ring-blue-500/15" />
            <p className="mt-1 text-right text-[11.5px] text-gray-400">{bio.length}/300</p>
          </div>
          <div className="rounded-2xl border border-gray-100 bg-gray-50 p-4">
            <p className="flex items-center gap-2 text-[13.5px] font-semibold text-gray-900"><BadgeCheck className="w-4 h-4 text-blue-600" aria-hidden="true" /> Campus</p>
            <p className="mt-1 text-[13.5px] text-gray-600">{profile?.collegeName || 'Your verified campus'} — buyers see this on your listings.</p>
          </div>
          <fieldset className="rounded-2xl border border-gray-100 bg-white p-4">
            <legend className="px-1 text-[13.5px] font-semibold text-gray-900">Seller terms</legend>
            <ul className="mt-1 space-y-2 text-[13px] leading-relaxed text-gray-600 list-disc pl-5">
              {SELLER_TERMS.map((t) => <li key={t}>{t}</li>)}
            </ul>
            <p className="mt-2 flex flex-wrap gap-x-3 gap-y-1">
              <Link to="/legal/terms#marketplace" className="text-[13px] font-semibold text-blue-600">Marketplace terms</Link>
              <Link to="/legal/guidelines" className="text-[13px] font-semibold text-blue-600">Community guidelines</Link>
            </p>
            <label className="mt-3 flex items-start gap-2.5 text-[13.5px] text-gray-900">
              <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} className="mt-0.5 w-4 h-4 accent-blue-600" />
              I agree to the seller terms
            </label>
          </fieldset>
          {error && <p role="alert" className="rounded-xl bg-red-50 px-4 py-3 text-[13.5px] text-red-700">{error}</p>}
          <button type="submit" disabled={!valid || saving} className="w-full h-12 rounded-full bg-blue-600 text-[15px] font-semibold text-white disabled:opacity-50">
            {saving ? 'Activating…' : 'Start selling'}
          </button>
          <p className="text-center text-[13px] text-gray-500">Running a registered business? <Link to="/marketplace/brand/apply" className="font-semibold text-blue-600">Register your brand</Link> instead.</p>
        </form>
      )}
    </Shell>
  )
}

function Shell({ children }) {
  const navigate = useNavigate()
  return (
    <div className="min-h-screen bg-gray-50">
      <div className="max-w-xl mx-auto px-4 pt-[calc(1rem+var(--app-safe-top,0px))] pb-16">
        <button type="button" onClick={() => navigate(-1)} aria-label="Back" className="mb-4 grid w-10 h-10 place-items-center rounded-full text-gray-600 hover:bg-white"><ArrowLeft className="w-5 h-5" aria-hidden="true" /></button>
        <div className="rounded-3xl border border-gray-100 bg-white p-6 sm:p-8">{children}</div>
        <p className="mt-4 flex items-center justify-center gap-1.5 text-[12px] text-gray-400"><Store className="w-3.5 h-3.5" aria-hidden="true" /> Campinity doesn’t process payments — you deal directly with buyers.</p>
      </div>
    </div>
  )
}
