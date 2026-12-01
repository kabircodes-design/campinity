import { Link, useNavigate } from 'react-router-dom'
import { ArrowLeft, ChevronRight, FileText, ShieldCheck } from 'lucide-react'
import Logo from '../components/Logo.jsx'
import { CONTACT_EMAIL, OWNERSHIP_STATEMENT, PRIVACY_STATUS, TERMS_STATUS, isDraft } from '../legal/legalMeta.js'

/** Real content, not a placeholder — App.jsx's /settings/about route previously rendered <ComingSoon>. */
export default function AboutSettingsPage() {
  const navigate = useNavigate()

  return (
    <div className="h-full w-full max-w-[100vw] lg:overflow-y-auto lg:min-w-0 overflow-x-hidden bg-gray-50 dark:bg-[#09090f]">
      <div className="mx-auto max-w-[480px] lg:max-w-[640px] bg-white dark:bg-[#11131a] min-h-full lg:min-h-0 lg:my-4 lg:rounded-2xl lg:border lg:border-gray-100 dark:lg:border-white/10 lg:shadow-[0_1px_3px_rgba(15,23,42,0.06)] dark:lg:shadow-none">
        <header className="sticky top-0 z-40 bg-white/95 dark:bg-[#11131a]/95 backdrop-blur-md border-b border-gray-100 dark:border-white/10 lg:rounded-t-2xl">
          <div className="h-14 flex items-center gap-2 px-3">
            <button
              type="button"
              aria-label="Back"
              onClick={() => navigate('/settings')}
              className="w-9 h-9 rounded-full flex items-center justify-center text-gray-500 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-white/10 transition-all duration-300"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <span className="text-base font-bold tracking-tight text-gray-900 dark:text-gray-50">About Campinity</span>
          </div>
        </header>

        <main className="px-4 py-8 text-center">
          <Logo className="w-14 h-14 mx-auto" />
          <p className="mt-4 text-lg font-bold text-gray-900 dark:text-gray-50">Campinity</p>
          <p className="mt-1 text-sm text-gray-400 dark:text-gray-500">Version 1.0.0 (MVP)</p>
          <p className="mt-4 text-sm text-gray-500 dark:text-gray-400 max-w-sm mx-auto leading-relaxed">
            Your campus, one place — feeds, notes, communities and people, all in one login.
          </p>

          <nav aria-label="Legal" className="mt-8 text-left rounded-2xl border border-gray-100 dark:border-white/10 divide-y divide-gray-100 dark:divide-white/10 overflow-hidden">
            {[
              { to: '/legal/terms', icon: FileText, title: 'Terms & Conditions', status: TERMS_STATUS },
              { to: '/legal/privacy', icon: ShieldCheck, title: 'Privacy Policy', status: PRIVACY_STATUS }
            ].map(({ to, icon: RowIcon, title, status }) => (
              <Link key={to} to={to} className="flex items-center gap-3 px-4 py-3.5 hover:bg-gray-50 dark:hover:bg-white/5 transition-colors duration-200">
                <RowIcon className="w-[18px] h-[18px] text-gray-400 dark:text-gray-500 flex-shrink-0" strokeWidth={1.8} aria-hidden="true" />
                <span className="flex-1 min-w-0 text-sm font-medium text-gray-900 dark:text-gray-50">{title}</span>
                {isDraft(status) && <span className="text-[11px] font-semibold rounded-full px-2 py-0.5 bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300">Draft</span>}
                <ChevronRight className="w-4 h-4 text-gray-300 dark:text-gray-600 flex-shrink-0" aria-hidden="true" />
              </Link>
            ))}
          </nav>
          <p className="mt-3 text-left text-[12px] text-gray-400 dark:text-gray-500">
            {OWNERSHIP_STATEMENT} Questions:{' '}
            <a href={`mailto:${CONTACT_EMAIL}`} className="text-blue-600 dark:text-blue-400 break-all">
              {CONTACT_EMAIL}
            </a>
          </p>
        </main>
      </div>
    </div>
  )
}
