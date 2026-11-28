import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { useAdminSession } from './useAdminSession.jsx'
import { callAdmin } from '../services/adminCallable.js'
import { getAdminCapabilities } from '../services/adminAuthService.js'
import { ADMIN_PUSH_EVENT, ADMIN_PUSH_TARGET_EVENT, registerAdminPush, takeTarget } from '../push/adminPushClient.js'

/**
 * Admin Control Center workspace state shared by the shell and pages:
 *  - which section is open (+ optional params, e.g. a pre-filled user
 *    search from the top bar or a user to open from an alert),
 *  - the dashboard snapshot (adminGetDashboard), loaded ONCE per unlock
 *    and refreshed on demand — so the top-bar alerts and the Overview
 *    page share one read instead of each issuing their own. No polling,
 *    no listeners: the dashboard is ~130 count aggregations, so it is
 *    only re-run when an admin asks for it.
 */
const AdminWorkspaceContext = createContext(null)

export function AdminWorkspaceProvider({ children, initialSection = 'overview' }) {
  const { sessionToken } = useAdminSession()
  const [section, setSection] = useState(initialSection)
  const [params, setParams] = useState({})
  const [dashboard, setDashboard] = useState(null)
  const [dashboardLoading, setDashboardLoading] = useState(true)
  const [dashboardError, setDashboardError] = useState('')
  const requestRef = useRef(0)
  // Re-checked on every unlock/resume (a stored session skips the lock screen).
  const [capabilities, setCapabilities] = useState(undefined) // undefined = checking, null = outdated/unreachable
  useEffect(() => {
    getAdminCapabilities().then(setCapabilities).catch(() => setCapabilities(null))
  }, [])

  const reloadDashboard = useCallback(() => {
    if (!sessionToken) return
    const id = ++requestRef.current
    setDashboardLoading(true)
    setDashboardError('')
    callAdmin('adminGetDashboard', { sessionToken })
      .then((data) => {
        if (requestRef.current === id) setDashboard(data || null)
      })
      .catch((err) => {
        if (requestRef.current === id) setDashboardError(err?.message || 'Could not load the dashboard.')
      })
      .finally(() => {
        if (requestRef.current === id) setDashboardLoading(false)
      })
  }, [sessionToken])

  useEffect(() => {
    reloadDashboard()
  }, [reloadDashboard])

  const navigate = useCallback((next, nextParams = {}) => {
    setSection(next)
    setParams(nextParams)
    if (typeof window !== 'undefined') window.scrollTo({ top: 0 })
  }, [])

  // Admin push (feature 1): register this enrolled device while unlocked;
  // open the item a tapped notification points to (held until unlock);
  // show a banner for pushes that arrive while the app is open.
  const [pushStatus, setPushStatus] = useState('checking')
  const [pushBanner, setPushBanner] = useState(null)
  useEffect(() => {
    if (!sessionToken) return undefined
    let cancelled = false
    registerAdminPush({ sessionToken }).then((s) => { if (!cancelled) setPushStatus(s) })
    return () => { cancelled = true }
  }, [sessionToken])
  useEffect(() => {
    const open = (target) => target && navigate(target.section, target.itemId ? { focusId: target.itemId } : {})
    open(takeTarget())
    const onTarget = () => open(takeTarget())
    const onPush = (e) => {
      setPushBanner(e.detail)
      reloadDashboard()
    }
    window.addEventListener(ADMIN_PUSH_TARGET_EVENT, onTarget)
    window.addEventListener(ADMIN_PUSH_EVENT, onPush)
    return () => {
      window.removeEventListener(ADMIN_PUSH_TARGET_EVENT, onTarget)
      window.removeEventListener(ADMIN_PUSH_EVENT, onPush)
    }
  }, [navigate, reloadDashboard])

  const value = useMemo(
    () => ({ section, params, navigate, dashboard, dashboardLoading, dashboardError, reloadDashboard, capabilities, pushStatus }),
    [section, params, navigate, dashboard, dashboardLoading, dashboardError, reloadDashboard, capabilities, pushStatus]
  )
  return (
    <AdminWorkspaceContext.Provider value={value}>
      {children}
      {pushBanner && (
        <div role="status" data-testid="admin-push-banner" className="fixed left-1/2 -translate-x-1/2 z-[100] w-[min(92vw,380px)] rounded-2xl bg-gray-900 text-white shadow-xl px-4 py-3 flex items-center gap-3" style={{ top: 'calc(var(--app-safe-top, env(safe-area-inset-top, 0px)) + 12px)' }}>
          <div className="min-w-0 flex-1">
            <p className="text-[13px] font-semibold truncate">{pushBanner.title}</p>
            {pushBanner.body && <p className="text-xs text-white/70 truncate">{pushBanner.body}</p>}
          </div>
          <button type="button" className="rounded-full bg-white text-gray-900 text-xs font-semibold px-3 py-1.5" onClick={() => { navigate(pushBanner.section, pushBanner.itemId ? { focusId: pushBanner.itemId } : {}); setPushBanner(null) }}>
            Open
          </button>
          <button type="button" aria-label="Dismiss" className="text-white/60 text-lg leading-none px-1" onClick={() => setPushBanner(null)}>×</button>
        </div>
      )}
    </AdminWorkspaceContext.Provider>
  )
}

export function useAdminWorkspace() {
  const ctx = useContext(AdminWorkspaceContext)
  if (!ctx) throw new Error('useAdminWorkspace must be used within an AdminWorkspaceProvider')
  return ctx
}

/** Same as useAdminWorkspace, but null outside the provider (pages that also render standalone). */
export function useOptionalAdminWorkspace() {
  return useContext(AdminWorkspaceContext)
}
