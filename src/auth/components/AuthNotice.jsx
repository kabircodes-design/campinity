import { AlertCircle, CheckCircle2, Info, TriangleAlert } from 'lucide-react'

const icons = { error: AlertCircle, success: CheckCircle2, info: Info, warn: TriangleAlert }

/**
 * The one inline message style for the sign-in and onboarding screens
 * (errors, confirmations, info, warnings). Errors announce assertively
 * (role="alert"); everything else politely (role="status").
 */
export default function AuthNotice({ tone = 'info', children, className = '', role, icon = true, ...props }) {
  const NoticeIcon = icons[tone] || Info
  return (
    <div role={role || (tone === 'error' ? 'alert' : 'status')} className={`au-notice au-notice--${tone} ${className}`} {...props}>
      {icon && <NoticeIcon className="w-4 h-4 mt-[1px] flex-shrink-0" strokeWidth={2} aria-hidden="true" />}
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  )
}
