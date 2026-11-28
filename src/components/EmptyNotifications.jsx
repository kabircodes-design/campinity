import MascotState from '../mascot/MascotState.jsx'

/**
 * Phase 4B: the branded empty state (mascot + same copy as before). The
 * mascot "sleeps" — nothing needs the user's attention.
 */
export default function EmptyNotifications() {
  return (
    <MascotState
      mood="sleepy"
      className="py-16"
      title="You're all caught up!"
      body="Nothing new here. We'll let you know when something happens."
    />
  )
}
