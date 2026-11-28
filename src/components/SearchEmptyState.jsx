import MascotState from '../mascot/MascotState.jsx'

/** Shown when a search genuinely returns zero results across every category (Phase 4B: branded). */
export default function SearchEmptyState({ query, suggestions = [], onSuggestionClick }) {
  return (
    <div>
      <MascotState
        mood="thinking"
        className="pb-2"
        title={`No results for "${query}"`}
        body="Try a username, roll number, college, class, or division."
      />
      {suggestions.length > 0 && (
        <div className="pb-12 px-6 flex items-center justify-center gap-2 flex-wrap">
          {suggestions.map((name) => (
            <button
              key={name}
              type="button"
              onClick={() => onSuggestionClick?.(name)}
              className="cm-press rounded-full bg-gray-100 dark:bg-white/10 text-gray-600 dark:text-gray-300 text-xs font-medium px-3 py-1.5 hover:bg-gray-200 transition-colors duration-200"
            >
              {name}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
