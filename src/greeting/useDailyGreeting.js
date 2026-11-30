import { useEffect, useState } from 'react'
import { currentOpeningId, subscribeOpenings } from './appOpenings.js'
import { greetingFor } from './dailyGreeting.js'

/**
 * The Home greeting for the signed-in user ("Good Morning ☀️" on the first
 * opening of the 6 AM-to-6 AM cycle, a "welcome back" after that). Counted
 * once per app opening; stable across re-renders, remounts and StrictMode.
 * Returns null without a user.
 */
export function useDailyGreeting(uid) {
  const [openingId, setOpeningId] = useState(currentOpeningId)
  useEffect(() => subscribeOpenings(setOpeningId), [])
  return uid ? greetingFor({ uid, openingId }) : null
}
