import Loader from './Loader.jsx'

// Pill buttons from the public website: primary is near-black in light mode
// and white in dark mode; secondary is the outlined "ghost" button.
const variants = {
  primary: 'au-btn--primary',
  secondary: 'au-btn--secondary'
}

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
      className={`au-btn ${variants[variant] || variants.primary} ${className}`}
      {...props}
    >
      {loading ? (
        <Loader size="sm" tone={variant === 'primary' ? 'invert' : 'dark'} />
      ) : (
        icon
      )}
      {children}
    </button>
  )
}
