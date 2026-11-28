/** Loading state for search results — matches CommentSkeleton.jsx's established pulse pattern, sized for StudentCard/CollegeResultCard's row layout. */
export default function SearchSkeleton({ rows = 5 }) {
  return (
    <div aria-hidden="true">
      {Array.from({ length: rows }).map((_, index) => (
        <div key={index} className="flex items-center gap-3 px-4 py-2.5">
          <div className="cm-skeleton w-10 h-10 rounded-full flex-shrink-0" />
          <div className="flex-1 min-w-0 space-y-2">
            <div className="cm-skeleton h-2.5 rounded w-1/3" />
            <div className="cm-skeleton h-2 rounded w-1/4" />
          </div>
        </div>
      ))}
    </div>
  )
}
