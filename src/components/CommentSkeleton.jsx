/** Loading state for the comment list — matches CommentCard.jsx's actual layout shape. */
export default function CommentSkeleton({ rows = 4 }) {
  return (
    <div aria-hidden="true">
      {Array.from({ length: rows }).map((_, index) => (
        <div key={index} className="flex items-start gap-2.5 px-4 py-3">
          <div className="cm-skeleton w-8 h-8 rounded-full flex-shrink-0" />
          <div className="flex-1 min-w-0 space-y-2">
            <div className="cm-skeleton h-2.5 rounded w-1/4" />
            <div className="cm-skeleton h-3 rounded w-3/4" />
            <div className="cm-skeleton h-2 rounded w-1/5" />
          </div>
        </div>
      ))}
    </div>
  )
}
