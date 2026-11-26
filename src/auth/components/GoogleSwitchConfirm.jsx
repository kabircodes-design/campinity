import { useEffect, useRef, useState } from 'react'
import { Info, LogOut } from 'lucide-react'
import Button from './Button.jsx'
import { auth } from '../../firebase/firebase.js'
import { logOut } from '../../firebase/accountService.js'
import { getAuthErrorMessage, logAuthErrorForDebug } from '../utils/authErrorMessages.js'

/**
 * Phase 3.5: Google sign-in while another account is still signed in.
 *
 * The login and signup pages are also shown to half-signed-in accounts
 * (unverified, or mid-onboarding). Opening Google's popup on top of that
 * session would replace it without the app's sign-out (no cleanup), and could
 * quietly continue as the wrong account. So "Continue with Google" first asks
 * to sign out. On confirmation, the ONE sign-out path (accountService.logOut:
 * device release, account-data cleanup, signOut, full page load) runs and
 * returns to the same page with ?notice=google-switch. There, nobody is signed
 * in, so the next "Continue with Google" tap opens Google directly, with the
 * account chooser (googleProvider prompt: select_account). The tap has to
 * come from the user on the fresh page: browsers only allow the popup from a
 * direct tap.
 */
export const GOOGLE_SWITCH_NOTICE = 'google-switch'
export const GOOGLE_SWITCH_NOTICE_TEXT = 'You’ve been signed out. Choose “Continue with Google” to pick the Google account you want to use.'

/**
 * State for the confirmation. `returnTo` is the page to come back to after the
 * reload (/login or /signup).
 */
export function useGoogleAccountSwitch(returnTo) {
  const [pendingEmail, setPendingEmail] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  // True (and opens the confirmation) when an account is signed in right now.
  const requiresSignOut = () => {
    const current = auth.currentUser
    if (!current) return false
    setError('')
    setPendingEmail(current.email || 'another account')
    return true
  }

  const confirm = async () => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await logOut({ to: returnTo, notice: GOOGLE_SWITCH_NOTICE })
      // The page is reloading; keep the busy state until it does.
    } catch (err) {
      logAuthErrorForDebug('GoogleSwitchConfirm.logOut', err)
      setError(`We couldn’t sign you out, so Google wasn’t opened. ${getAuthErrorMessage(err)}`)
      setPendingEmail(null)
      setBusy(false)
    }
  }

  const cancel = () => {
    if (busy) return
    setPendingEmail(null)
  }

  return { pendingEmail, busy, error, requiresSignOut, confirm, cancel }
}

export default function GoogleSwitchConfirm({ email, busy, onConfirm, onCancel }) {
  const ref = useRef(null)
  useEffect(() => {
    ref.current?.focus()
  }, [])
  return (
    <div
      ref={ref}
      tabIndex={-1}
      role="alertdialog"
      aria-labelledby="google-switch-title"
      aria-describedby="google-switch-desc"
      className="au-note au-note--info flex-col items-stretch outline-none"
    >
      <p id="google-switch-title" className="flex items-center gap-2 font-semibold">
        <Info className="w-4 h-4" aria-hidden="true" />
        Sign out to continue with Google
      </p>
      <p id="google-switch-desc">
        You’re signed in as <strong className="break-all">{email}</strong>. To continue with Google, you’ll be signed out
        first, then you can choose which Google account to use.
      </p>
      <div className="flex flex-col gap-2 mt-1">
        <Button variant="primary" icon={<LogOut className="w-4 h-4" aria-hidden="true" />} loading={busy} onClick={onConfirm}>
          Sign out and continue
        </Button>
        <Button variant="secondary" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  )
}
