import CampusBuddy from './CampusBuddy.jsx'

/**
 * Branded empty / error / loading state (Phase 4B): the mascot in the right
 * mood, a short title, one helpful sentence and at most two actions.
 *
 *   <MascotState mood="curious" title="No messages yet" body="Say hi to someone on your campus." action={{ label: 'Find people', onClick }} />
 *
 * - kind="error" uses role="alert" (announced) and the "oops" mood by default;
 *   empty/loading states use role="status".
 * - The text carries all the meaning; the mascot is decorative.
 * - Content arrives with the shared "rise" motion (off with reduced motion).
 */
export default function MascotState({ kind = 'empty', mood, title, body, action, secondaryAction, size = 88, className = '', compact = false }) {
  const m = mood || (kind === 'error' ? 'oops' : kind === 'loading' ? 'thinking' : 'curious')
  return (
    <div
      role={kind === 'error' ? 'alert' : 'status'}
      data-testid={`mascot-state-${kind}`}
      className={`cm-rise flex flex-col items-center text-center ${compact ? 'py-6 px-4' : 'py-12 px-6'} ${className}`}
    >
      <CampusBuddy mood={m} size={compact ? Math.min(size, 64) : size} />
      {title && <p className="mt-3 text-[15px] font-semibold text-gray-900 dark:text-gray-50">{title}</p>}
      {body && <p className="mt-1 text-sm text-gray-500 dark:text-gray-400 max-w-[300px] leading-relaxed">{body}</p>}
      {(action || secondaryAction) && (
        <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
          {action && (
            <button type="button" onClick={action.onClick} className="cm-press rounded-full bg-blue-600 px-4 py-2 text-[13px] font-semibold text-white hover:bg-blue-700">
              {action.label}
            </button>
          )}
          {secondaryAction && (
            <button type="button" onClick={secondaryAction.onClick} className="cm-press rounded-full bg-gray-100 dark:bg-white/10 px-4 py-2 text-[13px] font-semibold text-gray-700 dark:text-gray-200">
              {secondaryAction.label}
            </button>
          )}
        </div>
      )}
    </div>
  )
}
