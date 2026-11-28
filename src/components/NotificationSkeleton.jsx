/**
 * New — replaces the plain spinner NotificationsPage.jsx used for its
 * loading state. Row shape matches NotificationCard.jsx's actual
 * layout (avatar + two text lines + trailing space) so the skeleton
 * doesn't visually jump when real content replaces it. Phase 4B: the
 * shared .cm-skeleton shimmer (transform-only, static under reduced motion).
 */
export default function NotificationSkeleton({ rows = 6 }) {
  return (
    <div aria-hidden="true">
      {Array.from({ length: rows }).map((_, index) => (
        <div key={index} className="flex items-start gap-3 px-4 py-3.5">
          <div className="cm-skeleton w-11 h-11 rounded-full flex-shrink-0" />
          <div className="flex-1 min-w-0 pt-1 space-y-2">
            <div className="cm-skeleton h-3 rounded w-3/4" />
            <div className="cm-skeleton h-2.5 rounded w-1/3" />
          </div>
        </div>
      ))}
    </div>
  )
}
