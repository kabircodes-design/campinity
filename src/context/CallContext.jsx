import { createContext, useContext, useEffect, useMemo, useState } from 'react'
import { onAuthStateChanged } from 'firebase/auth'
import { auth } from '../firebase/firebase.js'
import { refreshIceServers } from '../firebase/callService.js'
import { useCall } from '../hooks/useCall.js'
import { useGroupCall } from '../hooks/useGroupCall.js'
import IncomingCallToast from '../components/IncomingCallToast.jsx'
import CallOverlay from '../components/CallOverlay.jsx'
import IncomingGroupCallToast from '../components/IncomingGroupCallToast.jsx'
import GroupCallOverlay from '../components/GroupCallOverlay.jsx'
import { cancelCallNotification, onCallNotificationAction } from '../native/callNotifications.js'

const CallActionsContext = createContext(null)

/**
 * THE fix for two real bugs at once:
 *
 * 1. "Calling another user does not reach them" — useCall() used to be
 *    called directly inside MessagesPage.jsx and ChatPage.jsx, so
 *    incoming-call detection only ran while the recipient happened to
 *    be on a Messages route. Mounted here instead (in main.jsx, above
 *    <App/>/<Routes/> — same pattern as PostingStatusProvider), it runs
 *    for the entire authenticated session regardless of which page is
 *    open.
 *
 * 2. "Recipient's whole app freezes during a call" — useCall()'s
 *    durationSec ticks every second for the length of an active call.
 *    When the hook lived inside ChatPage (which also owns the full
 *    message-list state), every tick re-rendered that entire page —
 *    hundreds of message bubbles, scroll effects, everything — once a
 *    second. Here, `children` (the app's actual routed pages) is a prop
 *    this component receives from ITS OWN parent in main.jsx and never
 *    creates itself — so when useCall()'s internal state changes and
 *    CallProvider re-renders, `children`'s element reference is
 *    unchanged and React bails out of re-rendering that entire subtree.
 *    Only CallOverlay/IncomingCallToast (rendered directly here, as real
 *    children of THIS component) ever re-render on a tick — a small,
 *    cheap, fully isolated part of the tree, never Home/ChatPage/
 *    Marketplace/anything else.
 *
 * Pages only ever consume useCallActions() — `startCall` (a stable
 * function reference) and `isBusy` (a boolean that changes only at
 * call start/end, not every second) — never the fast-changing call
 * state itself, so a page that just shows a "Call" button in its
 * header doesn't re-render on every duration tick either.
 */
export function CallProvider({ children }) {
  // Short-lived TURN credentials, fetched ahead of any call and refreshed
  // well inside their 6h lifetime (no-op unless VITE_TURN_CREDENTIALS=function).
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      if (user) refreshIceServers()
    })
    const timer = window.setInterval(() => {
      if (auth.currentUser) refreshIceServers({ force: true })
    }, 4 * 60 * 60 * 1000)
    return () => {
      unsubscribe()
      window.clearInterval(timer)
    }
  }, [])

  const call = useCall()
  const groupCall = useGroupCall()
  // Busy if EITHER a 1:1 or a group call is in progress — additive, not
  // a replacement: starting a group call while already on a 1:1 (or
  // vice versa) is refused the same way starting a second 1:1 call
  // already was, by disabling the trigger buttons via this same flag.
  const isBusy = call.callState !== 'idle' || groupCall.groupCallState !== 'idle'

  // Android: "Answer" on the ringing notification opened the app. Answer
  // that call once our own listener shows it ringing (it can take a
  // moment after a cold start), or give up after 60 s.
  const [pendingAnswer, setPendingAnswer] = useState(null)
  useEffect(() => onCallNotificationAction((data) => {
    if (data && data.action === 'answer' && data.callId) setPendingAnswer({ callId: data.callId, isGroup: Boolean(data.isGroup), at: Date.now() })
  }), [])
  useEffect(() => {
    if (!pendingAnswer) return undefined
    const timer = window.setTimeout(() => setPendingAnswer(null), Math.max(0, pendingAnswer.at + 60000 - Date.now()))
    if (!pendingAnswer.isGroup && call.callState === 'incoming' && call.incomingCall?.id === pendingAnswer.callId) {
      setPendingAnswer(null)
      call.answerCall()
    } else if (pendingAnswer.isGroup && groupCall.groupCallState === 'incoming' && groupCall.incomingGroupCall?.id === pendingAnswer.callId) {
      setPendingAnswer(null)
      groupCall.joinGroupCall()
    }
    return () => window.clearTimeout(timer)
  }, [pendingAnswer, call.callState, call.incomingCall?.id, groupCall.groupCallState, groupCall.incomingGroupCall?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  // The in-app ringing screen is ON SCREEN: make sure no native ring for
  // the same call keeps going (e.g. it arrived just before the app was
  // opened). Only while visible — JS keeps running for a while after the
  // app goes to the background, and must not silence the native ring then.
  const ringingId = call.callState === 'incoming' ? call.incomingCall?.id : null
  const groupRingingId = groupCall.groupCallState === 'incoming' ? groupCall.incomingGroupCall?.id : null
  useEffect(() => {
    if (!ringingId && !groupRingingId) return undefined
    const cancelIfVisible = () => {
      if (document.visibilityState !== 'visible') return
      if (ringingId) cancelCallNotification(ringingId)
      if (groupRingingId) cancelCallNotification(groupRingingId)
    }
    cancelIfVisible()
    document.addEventListener('visibilitychange', cancelIfVisible)
    return () => document.removeEventListener('visibilitychange', cancelIfVisible)
  }, [ringingId, groupRingingId])

  // Memoized on the DERIVED boolean, not the raw callState string —
  // callState changes on every transition (calling → connecting →
  // active → ended), which would otherwise hand consumers a new
  // `actions` object (and re-render them) several times per call even
  // though `isBusy` itself only flips twice: true at call start, false
  // again once the terminal screen auto-dismisses back to idle.
  const actions = useMemo(
    () => ({ startCall: call.startCall, startGroupCall: groupCall.startGroupCall, isBusy }),
    [call.startCall, groupCall.startGroupCall, isBusy]
  )

  return (
    <CallActionsContext.Provider value={actions}>
      {children}
      {call.callState === 'incoming' ? <IncomingCallToast call={call} /> : <CallOverlay call={call} />}
      {groupCall.groupCallState === 'incoming' ? (
        <IncomingGroupCallToast call={groupCall} />
      ) : (
        <GroupCallOverlay call={groupCall} />
      )}
    </CallActionsContext.Provider>
  )
}

export function useCallActions() {
  const context = useContext(CallActionsContext)
  if (!context) {
    throw new Error('useCallActions must be used within a CallProvider')
  }
  return context
}
