import { useEffect, useMemo, useState } from 'react'
import { Link, Navigate, useLocation, useParams } from 'react-router-dom'
import { ArrowLeft, ArrowRight, ChevronDown, FileText, ShieldCheck, TriangleAlert } from 'lucide-react'
import Logo from '../components/Logo.jsx'
import { AuthThemeToggle } from '../auth/components/AuthLayout.jsx'
import LegalText, { openMarkers } from './LegalText.jsx'
import { LEGAL_DOCUMENTS, LEGAL_ORDER } from './documents.js'
import { CONTACT_EMAIL, DRAFT_LABEL, OPERATOR_NAME, isDraft } from './legalMeta.js'
import '../auth/auth.css'
import './legal.css'

const ICONS = { terms: FileText, privacy: ShieldCheck }

// Older addresses already linked from the website: keep them working.
const ALIASES = { 'delete-account': '/legal/privacy#account-deletion', guidelines: '/legal/terms#prohibited' }

function formatDate(iso) {
  return new Date(`${iso}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })
}

function LegalHeader({ active }) {
  return (
    <header className="lg-header">
      <div className="lg-header__inner">
        <Link to="/" className="inline-flex items-center rounded-lg" aria-label="Campinity home">
          <Logo className="w-7 h-7" withWordmark />
        </Link>
        <nav aria-label="Legal documents" className="lg-tabs">
          {LEGAL_ORDER.map((slug) => (
            <Link key={slug} to={`/legal/${slug}`} className={`lg-tab ${active === slug ? 'lg-tab--active' : ''}`} aria-current={active === slug ? 'page' : undefined}>
              {LEGAL_DOCUMENTS[slug].shortTitle}
            </Link>
          ))}
        </nav>
        <AuthThemeToggle />
      </div>
    </header>
  )
}

/** /legal/:doc — Terms & Conditions and Privacy Policy (drafts until published). */
export default function LegalDocumentPage() {
  const { doc: slug } = useParams()
  const location = useLocation()
  const doc = LEGAL_DOCUMENTS[slug]
  const [tocOpen, setTocOpen] = useState(false)

  const open = useMemo(() => (doc ? openMarkers(doc.sections, doc.effectiveDate ? [] : ['effective_date']) : null), [doc])

  useEffect(() => {
    if (!doc) {
      document.title = 'Legal — Campinity'
      return
    }
    document.title = `${doc.title}${isDraft(doc.status) ? ' (draft)' : ''} — Campinity`
  }, [doc])

  // In-page anchors (/legal/privacy#account-deletion): the router doesn't scroll to them.
  useEffect(() => {
    const id = decodeURIComponent(location.hash.replace(/^#/, ''))
    if (!id) {
      window.scrollTo?.(0, 0)
      return
    }
    const t = window.setTimeout(() => document.getElementById(id)?.scrollIntoView?.({ block: 'start' }), 60)
    return () => window.clearTimeout(t)
  }, [location.pathname, location.hash])

  if (!doc && ALIASES[slug]) return <Navigate to={ALIASES[slug]} replace />
  if (!doc) return <LegalNotFound />

  const draft = isDraft(doc.status)
  const Icon = ICONS[doc.slug] || FileText
  const other = LEGAL_DOCUMENTS[LEGAL_ORDER.find((s) => s !== doc.slug)]

  return (
    <div className="au lg-page" data-legal-doc={doc.slug}>
      <div className="au-bg lg-fixed" aria-hidden="true" />
      <div className="au-grid lg-fixed" aria-hidden="true" />
      <LegalHeader active={doc.slug} />

      <main className="lg-main">
        <div className="lg-hero">
          <p className="au-eyebrow inline-flex items-center gap-2">
            <Icon className="w-3.5 h-3.5" strokeWidth={2} aria-hidden="true" /> Legal
          </p>
          <h1 className="au-display lg-title">
            <span className="au-sheen">{doc.title}</span>
          </h1>
          <p className="lg-summary au-muted">{doc.summary}</p>

          {draft && (
            <div className="lg-draft" role="note" aria-label={DRAFT_LABEL}>
              <TriangleAlert className="w-5 h-5 flex-shrink-0 mt-0.5" strokeWidth={2} aria-hidden="true" />
              <div>
                <p className="lg-draft__title">{DRAFT_LABEL}</p>
                <p className="lg-draft__body">
                  This is a draft for review. It has not been legally reviewed and is not in effect. Details marked
                  “To be confirmed” are still being decided
                  {open.pending.length ? ` (${open.pending.length} open)` : ''}, and details marked “Not yet verified” could not be
                  confirmed yet.
                </p>
              </div>
            </div>
          )}

          <dl className="lg-meta">
            <div>
              <dt>Version</dt>
              <dd>{doc.version}</dd>
            </div>
            <div>
              <dt>Status</dt>
              <dd>{draft ? DRAFT_LABEL : 'In effect'}</dd>
            </div>
            <div>
              <dt>Effective date</dt>
              <dd>{doc.effectiveDate ? formatDate(doc.effectiveDate) : <span className="lg-marker lg-marker--pending">To be confirmed</span>}</dd>
            </div>
            <div>
              <dt>Founder, owner &amp; operator</dt>
              <dd>{OPERATOR_NAME}</dd>
            </div>
          </dl>
        </div>

        <div className="lg-layout">
          <nav className="lg-toc" aria-label="On this page">
            <button type="button" className="lg-toc__toggle" aria-expanded={tocOpen} onClick={() => setTocOpen((v) => !v)}>
              On this page
              <ChevronDown className={`w-4 h-4 transition-transform ${tocOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
            </button>
            <ol className={`lg-toc__list ${tocOpen ? 'lg-toc__list--open' : ''}`}>
              {doc.sections.map((s, i) => (
                <li key={s.id}>
                  <a href={`#${s.id}`} onClick={() => setTocOpen(false)}>
                    <span className="lg-toc__num">{i + 1}</span>
                    {s.title}
                  </a>
                </li>
              ))}
            </ol>
          </nav>

          <article className="lg-article au-card">
            {doc.sections.map((s, i) => (
              <section key={s.id} id={s.id} className="lg-section" aria-labelledby={`${s.id}-title`}>
                <h2 id={`${s.id}-title`} className="lg-h2">
                  <span className="lg-h2__num" aria-hidden="true">{String(i + 1).padStart(2, '0')}</span>
                  {s.title}
                </h2>
                {s.blocks.map((b, j) =>
                  Array.isArray(b) ? (
                    <ul key={j} className="lg-list">
                      {b.map((item, k) => (
                        <li key={k}>
                          <LegalText text={item} />
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p key={j} className="lg-p">
                      <LegalText text={b} />
                    </p>
                  )
                )}
              </section>
            ))}
          </article>
        </div>

        <div className="lg-next">
          <Link to={`/legal/${other.slug}`} className="lg-next__card au-card">
            <span>
              <span className="au-eyebrow">Also read</span>
              <span className="lg-next__title">
                {other.title}
                {isDraft(other.status) ? ' (draft)' : ''}
              </span>
            </span>
            <ArrowRight className="w-5 h-5" aria-hidden="true" />
          </Link>
          <p className="lg-foot au-faint">
            Questions? Email{' '}
            <a className="au-link" href={`mailto:${CONTACT_EMAIL}`}>
              {CONTACT_EMAIL}
            </a>
            . ·{' '}
            <Link to="/" className="au-link inline-flex items-center gap-1">
              <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" /> Back to Campinity
            </Link>
          </p>
        </div>
      </main>
    </div>
  )
}

/** Any /legal/<unknown> address: never fall through to the landing page. */
function LegalNotFound() {
  return (
    <div className="au lg-page">
      <div className="au-bg lg-fixed" aria-hidden="true" />
      <LegalHeader active={null} />
      <main className="lg-main">
        <div className="lg-hero">
          <p className="au-eyebrow">Legal</p>
          <h1 className="au-display lg-title">
            <span className="au-sheen">Page not found</span>
          </h1>
          <p className="lg-summary au-muted">That legal page doesn’t exist. These are Campinity’s legal documents:</p>
          <ul className="lg-notfound">
            {LEGAL_ORDER.map((slug) => (
              <li key={slug}>
                <Link to={`/legal/${slug}`} className="au-link">
                  {LEGAL_DOCUMENTS[slug].title}
                  {isDraft(LEGAL_DOCUMENTS[slug].status) ? ' (draft)' : ''}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </main>
    </div>
  )
}
