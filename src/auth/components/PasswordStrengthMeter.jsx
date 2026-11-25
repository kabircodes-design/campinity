import { Check } from 'lucide-react'
import { usePasswordStrength } from '../hooks/usePasswordStrength.js'

/**
 * Live guidance for a new password: a five-step meter plus each rule the
 * password must meet (the same rules sign-up validates — authValidation.js).
 */
export default function PasswordStrengthMeter({ password }) {
  const { checks, score, label } = usePasswordStrength(password)

  if (!password) return null

  return (
    <div className="au-meter">
      <div className="au-meter__head">
        <span>Password strength</span>
        <span className="au-meter__label" aria-live="polite">{label}</span>
      </div>
      <div className="au-meter__bars" aria-hidden="true">
        {checks.map((check, i) => (
          <span key={check.id} className={`au-meter__bar ${i < score ? `au-meter__bar--${score}` : ''}`} />
        ))}
      </div>
      <ul className="au-rules" aria-label="Requirements for a new password">
        {checks.map((check) => (
          <li key={check.id} className={`au-rule ${check.passed ? 'au-rule--ok' : ''}`}>
            <span className="au-rule__mark" aria-hidden="true">
              <Check className="w-2.5 h-2.5" strokeWidth={3} />
            </span>
            {check.label}
            <span className="sr-only">{check.passed ? ' (met)' : ' (not met yet)'}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}
