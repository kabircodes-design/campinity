import { useParams } from 'react-router-dom'
import SettingsPageShell from '../components/settings/SettingsPageShell.jsx'
import { DOCS } from '../legal/policies.js'
import TermsPage from './TermsPage.jsx'

/**
 * Community guidelines, the Privacy Policy, the account-deletion page
 * (public URLs given to Google Play) and the terms summary. Content lives
 * in src/legal/policies.js.
 */
export default function LegalPage({ publicView = false }) {
  const { doc: key } = useParams()
  // Full Terms & Conditions page (src/legal/terms.js); the short summary is its "Key points".
  if (key === 'terms') return <TermsPage publicView={publicView} />
  const d = DOCS[key] || DOCS.guidelines
  // Public view: back to wherever the visitor came from (login, sign-up,
  // landing), or the landing page when opened directly in a new tab.
  const back = publicView ? (window.history.length > 1 ? -1 : '/') : '/settings/help'
  return (
    <SettingsPageShell title={d.title} back={back}>
      <p className="px-4 pt-3 text-[14px] leading-relaxed text-gray-600 dark:text-gray-300">{d.intro}</p>
      <div className="px-4 pt-4 pb-10 space-y-4">
        {d.sections.map(([h, body]) => (
          <section key={h}>
            <h2 className="text-[14.5px] font-bold text-gray-900 dark:text-gray-50">{h}</h2>
            {Array.isArray(body) ? (
              <ul className="mt-1 space-y-1.5 list-disc pl-5 text-[14px] leading-relaxed text-gray-600 dark:text-gray-300">
                {body.map((item) => <li key={item}>{item}</li>)}
              </ul>
            ) : (
              <p className="mt-1 text-[14px] leading-relaxed text-gray-600 dark:text-gray-300">{body}</p>
            )}
          </section>
        ))}
      </div>
    </SettingsPageShell>
  )
}
