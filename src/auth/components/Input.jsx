import { forwardRef } from 'react'

const Input = forwardRef(function Input(
  { label, id, error, hint, className = '', containerClassName = '', ...props },
  ref
) {
  const errorId = error ? `${id}-error` : undefined
  const hintId = hint ? `${id}-hint` : undefined

  return (
    <div className={`w-full ${containerClassName}`}>
      <label htmlFor={id} className="au-label">
        {label}
      </label>
      <input
        id={id}
        ref={ref}
        aria-invalid={!!error}
        aria-describedby={[errorId, hintId].filter(Boolean).join(' ') || undefined}
        className={`au-input ${error ? 'au-input--error' : ''} ${className}`}
        {...props}
      />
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

export default Input
