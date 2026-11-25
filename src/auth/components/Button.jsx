/**
 * Full-width action button for the auth screens (styles: src/auth/auth.css).
 * While `loading`, it shows a spinner, sets aria-busy and is disabled so a
 * request can't be sent twice.
 */
export default function Button({
  children,
  type = 'button',
  variant = 'primary',
  loading = false,
  disabled = false,
  icon = null,
  className = '',
  ...props
}) {
  const isDisabled = disabled || loading

  return (
    <button
      type={type}
      disabled={isDisabled}
      aria-busy={loading}
      className={`au-btn au-btn--${variant === 'secondary' ? 'secondary' : 'primary'} ${className}`}
      {...props}
    >
      {loading ? <span className="au-spinner" aria-hidden="true" /> : icon}
      {children}
    </button>
  )
}
