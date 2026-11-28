import MascotState from '../mascot/MascotState.jsx'

/** Phase 4B: branded empty follower/following list; `message` is the page's own copy. */
export default function EmptyFollowState({ message }) {
  return <MascotState mood="curious" size={72} body={message} />
}
