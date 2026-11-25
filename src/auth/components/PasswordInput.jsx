import { forwardRef, useState } from 'react'
import { Eye, EyeOff } from 'lucide-react'

/** Password field with a show/hide control (styles: src/auth/auth.css). */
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
      <div className="au-input-wrap">
        <input
          id={id}
          ref={ref}
          type={visible ? 'text' : 'password'}
          aria-invalid={!!error}
          aria-describedby={[errorId, hintId].filter(Boolean).join(' ') || undefined}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          className={`au-input au-input--with-action ${className}`}
          {...props}
        />
        <button
          type="button"
          onClick={() => setVisible((v) => !v)}
          aria-label={visible ? 'Hide password' : 'Show password'}
          aria-pressed={visible}
          aria-controls={id}
          className="au-input-action"
        >
          {visible ? <EyeOff className="w-[18px] h-[18px]" aria-hidden="true" /> : <Eye className="w-[18px] h-[18px]" aria-hidden="true" />}
        </button>
      </div>
      {hint && !error && (
        <p id={hintId} className="au-hint">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} role="alert" className="au-error">
          {error}
        </p>
      )}
    </div>
  )
})

export default PasswordInput
