import MascotState from '../mascot/MascotState.jsx'

/** Phase 4B: branded empty inbox (same copy as before). */
export default function EmptyChat() {
  return (
    <MascotState
      mood="curious"
      className="py-20"
      title="No messages yet"
      body="When you start a conversation, it'll show up here."
    />
  )
}
