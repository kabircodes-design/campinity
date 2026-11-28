import { useEffect } from 'react'
import { useLocation } from 'react-router-dom'
import SettingsPageShell, { Notice } from '../components/settings/SettingsPageShell.jsx'
import { DOCS } from '../legal/policies.js'
import { TERMS_EFFECTIVE_DATE, TERMS_PLACEHOLDERS, TERMS_SECTIONS, TERMS_STATUS, TERMS_VERSION, splitPlaceholders, unresolvedPlaceholders } from '../legal/terms.js'

/** "To be confirmed" chip for a legal fact that hasn't been decided yet. */
function Placeholder({ label }) {
  return (
    <mark data-testid="terms-placeholder" className="rounded-md bg-amber-100 text-amber-900 dark:bg-amber-500/20 dark:text-amber-200 px-1.5 py-0.5 text-[13px] font-semibold not-italic">
      [To be confirmed: {label}]
    </mark>
  )
}

function Rich({ text }) {
  return splitPlaceholders(text).map((p, i) => (p.placeholder ? <Placeholder key={i} label={p.label} /> : <span key={i}>{p.text}</span>))
}

/**
 * Terms & Conditions (pre-deployment feature 3). Public at /legal/terms (linked
 * from sign-up, the auth screens, the website footers and Settings → About).
 * Content: src/legal/terms.js. While TERMS_STATUS is 'draft' the page says so
 * plainly and shows every undecided legal fact as "To be confirmed".
 */
export default function TermsPage({ publicView = false }) {
  const { hash } = useLocation()
  const open = unresolvedPlaceholders()
  const back = publicView ? (window.history.length > 1 ? -1 : '/') : '/settings/about'
  // Deep links such as /legal/terms#marketplace (seller onboarding).
  useEffect(() => {
    if (!hash) return
    const el = document.getElementById(`terms-${hash.slice(1)}`)
    el?.scrollIntoView?.({ block: 'start' })
  }, [hash])

  return (
    <SettingsPageShell title="Terms & Conditions" back={back}>
      <div className="px-4 pt-4">
        <p className="text-[12px] font-semibold uppercase tracking-[0.08em] text-gray-400 dark:text-gray-500">Campinity</p>
        <p className="mt-1 text-[22px] font-bold tracking-tight text-gray-900 dark:text-gray-50">Terms & Conditions</p>
        <p className="mt-1 text-[13px] text-gray-500 dark:text-gray-400" data-testid="terms-meta">
          Version {TERMS_VERSION} · Effective {TERMS_EFFECTIVE_DATE ? TERMS_EFFECTIVE_DATE : <Placeholder label={TERMS_PLACEHOLDERS.effective_date} />}
        </p>
      </div>
      {TERMS_STATUS !== 'published' && (
        <Notice tone="warn">
          Draft — not yet in effect. {open.length} legal detail{open.length === 1 ? '' : 's'} still need{open.length === 1 ? 's' : ''} the owner's confirmation, and the full text needs legal review before publication. Until then the Community guidelines and Privacy Policy describe how Campinity works.
        </Notice>
      )}

      <section className="mx-4 mt-4 rounded-2xl border border-gray-100 dark:border-white/10 bg-gray-50 dark:bg-white/5 p-4" aria-labelledby="terms-keypoints">
        <h2 id="terms-keypoints" className="text-[14.5px] font-bold text-gray-900 dark:text-gray-50">Key points</h2>
        <ul className="mt-2 space-y-1.5 list-disc pl-5 text-[13.5px] leading-relaxed text-gray-600 dark:text-gray-300">
          {DOCS.terms.sections.map(([h, body]) => <li key={h}><span className="font-semibold text-gray-800 dark:text-gray-100">{h}.</span> {body}</li>)}
          <li><span className="font-semibold text-gray-800 dark:text-gray-100">Marketplace.</span> Campinity doesn't process payments — there is no escrow, payout or refund system; buyers and sellers deal directly.</li>
        </ul>
      </section>

      <nav aria-label="Contents" className="mx-4 mt-4">
        <h2 className="text-[13px] font-semibold text-gray-500 dark:text-gray-400">Contents</h2>
        <ol className="mt-2 grid gap-1 text-[13.5px]">
          {TERMS_SECTIONS.map(([id, heading]) => (
            <li key={id}><a href={`#${id}`} onClick={(e) => { e.preventDefault(); document.getElementById(`terms-${id}`)?.scrollIntoView?.({ block: 'start' }) }} className="text-blue-600 dark:text-blue-400 hover:underline">{heading}</a></li>
          ))}
        </ol>
      </nav>

      <div className="px-4 pt-5 pb-12 space-y-6">
        {TERMS_SECTIONS.map(([id, heading, blocks]) => (
          <section key={id} id={`terms-${id}`} aria-labelledby={`terms-h-${id}`} className="scroll-mt-16">
            <h2 id={`terms-h-${id}`} className="text-[15.5px] font-bold text-gray-900 dark:text-gray-50">{heading}</h2>
            {blocks.map((b, i) => Array.isArray(b) ? (
              <ul key={i} className="mt-2 space-y-1.5 list-disc pl-5 text-[14px] leading-relaxed text-gray-600 dark:text-gray-300">
                {b.map((item) => <li key={item}><Rich text={item} /></li>)}
              </ul>
            ) : (
              <p key={i} className="mt-2 text-[14px] leading-relaxed text-gray-600 dark:text-gray-300"><Rich text={b} /></p>
            ))}
          </section>
        ))}
      </div>
    </SettingsPageShell>
  )
}
