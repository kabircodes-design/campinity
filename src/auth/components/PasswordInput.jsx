import { forwardRef, useState } from 'react'
import Icon from '../../components/Icon.jsx'

const PasswordInput = forwardRef(function PasswordInput(
  { label, id, error, hint, className = '', containerClassName = '', ...props },
  ref
) {
  const [visible, setVisible] = useState(false)
  const errorId = error ? `${id}-error` : undefined
  const hintId = hint ? `${id}-hint` : undefined

  return (
    <div className={`w-full ${containerClassName}`}>
      <label htmlFor={id} className="au-label">
        {label}
      </label>
      <div className="relative">
        <input
          id={id}
          ref={ref}
          type={visible ? 'text' : 'password'}
          aria-invalid={!!error}
          aria-describedby={[errorId, hintId].filter(Boolean).join(' ') || undefined}
          className={`au-input !pr-12 ${error ? 'au-input--error' : ''} ${className}`}
          {...props}
        />
        <button
          type="button"
          onClick={() => setVisible((v) => !v)}
          aria-label={visible ? 'Hide password' : 'Show password'}
          aria-pressed={visible}
          tabIndex={0}
          className="au-text-btn absolute right-2 top-1/2 -translate-y-1/2 w-9 h-9 flex items-center justify-center rounded-full focus-visible:outline focus-visible:outline-2 focus-visible:outline-[color:var(--au-focus)]"
        >
          <Icon name={visible ? 'eyeOff' : 'eye'} className="w-[18px] h-[18px]" strokeWidth={1.6} />
        </button>
      </div>
      {hint && !error && (
        <p id={hintId} className="au-field-hint">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} role="alert" className="au-field-error">
          {error}
        </p>
      )}
    </div>
  )
})

export default PasswordInput
