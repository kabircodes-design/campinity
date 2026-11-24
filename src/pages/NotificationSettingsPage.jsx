import { useEffect, useRef, useState } from 'react'
import { AtSign, Award, BellRing, ChevronRight, Eye, Heart, Megaphone, MessageCircle, MessageSquareText, Moon, PackageSearch, Phone, ShoppingBag, UserPlus, Users, Vibrate, Volume2 } from 'lucide-react'
import Loader from '../auth/components/Loader.jsx'
import { auth } from '../firebase/firebase.js'
import SettingsPageShell, { Notice } from '../components/settings/SettingsPageShell.jsx'
import { IconTile, RowGroup, Switch, Toast } from '../components/ui/Premium.jsx'
import {
  getNotificationPreferences,
  updateNotificationPreferences,
  NOTIFICATION_PREFERENCE_DEFAULTS
} from '../firebase/notificationService.js'
import { getFullScreenCallStatus, openFullScreenCallSettings } from '../native/callNotifications.js'

const GROUPS = [
  {
    label: 'Social',
    options: [
      { key: 'likes', label: 'Likes', description: 'Likes on your posts, comments and stories', icon: Heart, tone: 'rose' },
      { key: 'comments', label: 'Comments', description: 'Comments, replies and story replies', icon: MessageCircle, tone: 'blue' },
      { key: 'mentions', label: 'Mentions', description: 'When someone @mentions you', icon: AtSign, tone: 'blue' },
      { key: 'follows', label: 'Follows', description: 'New followers and follow-backs', icon: UserPlus, tone: 'violet' }
    ]
  },
  {
    label: 'Messages & calls',
    options: [
      { key: 'messages', label: 'Messages', description: 'Direct and group messages, requests, shares', icon: MessageSquareText, tone: 'emerald' },
      { key: 'calls', label: 'Calls', description: 'Incoming voice and video calls, missed calls', icon: Phone, tone: 'emerald' }
    ]
  },
  {
    label: 'Campus',
    options: [
      { key: 'communities', label: 'Communities', description: 'Join approvals, roles and announcements', icon: Users, tone: 'amber' },
      { key: 'marketplace', label: 'Marketplace', description: 'Enquiries about your listings', icon: ShoppingBag, tone: 'blue' },
      { key: 'lostFound', label: 'Lost & Found', description: 'Responses to your Lost & Found posts', icon: PackageSearch, tone: 'amber' },
      { key: 'achievements', label: 'Achievements', description: 'Badges, levels, streaks and verified achievements', icon: Award, tone: 'violet' },
      { key: 'campus', label: 'Campinity updates', description: 'Verification results and official announcements', icon: Megaphone, tone: 'blue' }
    ]
  }
]

const DELIVERY = [
  { key: 'messagePreviews', label: 'Show message previews', description: 'Show message text in notifications', icon: Eye, tone: 'blue' },
  { key: 'sound', label: 'Sound', description: 'Play a sound for new notifications', icon: Volume2, tone: 'emerald' },
  { key: 'vibrate', label: 'Vibration', description: 'Vibrate for new notifications', icon: Vibrate, tone: 'violet' }
]

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/

/**
 * Real preferences: the server notification engine reads them before
 * every feed entry and push, so switching a category off stops both.
 */
export default function NotificationSettingsPage() {
  const currentUid = auth.currentUser?.uid
  const [prefs, setPrefs] = useState(NOTIFICATION_PREFERENCE_DEFAULTS)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [busyKey, setBusyKey] = useState(null)
  const [toast, setToast] = useState({ message: '', tone: 'neutral' })
  const toastTimer = useRef(null)
  // Android 14+: full-screen incoming-call alerts need the user's permission.
  const [fullScreenAllowed, setFullScreenAllowed] = useState(true)
  useEffect(() => {
    const check = () => getFullScreenCallStatus().then((r) => setFullScreenAllowed(r?.allowed !== false)).catch(() => {})
    check()
    const onVisible = () => document.visibilityState === 'visible' && check()
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [])

  const flash = (message, tone = 'neutral') => {
    setToast({ message, tone })
    window.clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => setToast({ message: '', tone: 'neutral' }), tone === 'error' ? 2600 : 1600)
  }
  useEffect(() => () => window.clearTimeout(toastTimer.current), [])

  useEffect(() => {
    if (!currentUid) {
      setError('Not signed in.')
      setLoading(false)
      return
    }
    getNotificationPreferences(currentUid)
      .then((p) => setPrefs({ ...NOTIFICATION_PREFERENCE_DEFAULTS, ...p }))
      .catch((err) => setError(err?.message || 'Could not load your notification settings.'))
      .finally(() => setLoading(false))
  }, [currentUid])

  const save = async (key, next) => {
    if (!currentUid || busyKey) return
    setBusyKey(key)
    const previous = prefs
    setPrefs(next)
    try {
      await updateNotificationPreferences(currentUid, next)
      flash('Saved')
    } catch (err) {
      setPrefs(previous)
      flash(err?.message || "Couldn't update this setting.", 'error')
    } finally {
      setBusyKey(null)
    }
  }

  const handleToggle = (key) => save(key, { ...prefs, [key]: !(prefs[key] !== false) })
  const quiet = { ...NOTIFICATION_PREFERENCE_DEFAULTS.quietHours, ...(prefs.quietHours || {}) }
  const setQuiet = (patch) => save('quietHours', { ...prefs, quietHours: { ...quiet, ...patch } })

  const all = GROUPS.flatMap((g) => g.options)
  const enabledCount = all.filter((o) => prefs[o.key] !== false).length

  const row = (option, checked, onChange) => (
    <div key={option.key} className="flex items-center gap-3 pl-4 pr-2 py-2 min-h-[64px]">
      <IconTile icon={option.icon} tone={option.tone} />
      <div className="flex-1 min-w-0">
        <p className="text-[14.5px] font-semibold text-gray-900 dark:text-gray-50">{option.label}</p>
        <p className="text-[12.5px] text-gray-500 dark:text-gray-400 leading-snug">{option.description}</p>
      </div>
      <Switch checked={checked} label={option.label} disabled={busyKey === option.key} onChange={onChange} />
    </div>
  )

  return (
    <SettingsPageShell title="Notifications" description="Choose what Campinity notifies you about. Changes save instantly.">
      {loading ? (
        <div className="py-16 flex justify-center" role="status" aria-label="Loading notification settings">
          <Loader size="md" tone="dark" />
        </div>
      ) : error ? (
        <Notice tone="error">{error}</Notice>
      ) : (
        <div className="px-4 pt-2 pb-8 space-y-5">
          <div className="flex items-center gap-3 rounded-2xl bg-blue-50/70 dark:bg-blue-500/10 px-4 py-3">
            <IconTile icon={BellRing} />
            <p className="text-[13px] text-gray-700 dark:text-gray-200">
              <span className="font-semibold tabular-nums">{enabledCount}</span> of {all.length} notification types are on
            </p>
          </div>
          {GROUPS.map((group) => (
            <RowGroup key={group.label} label={group.label}>
              {group.options.map((option) => row(option, prefs[option.key] !== false, () => handleToggle(option.key)))}
            </RowGroup>
          ))}

          <RowGroup label="Delivery">
            {DELIVERY.map((option) => row(option, prefs[option.key] !== false, () => handleToggle(option.key)))}
          </RowGroup>

          <RowGroup label="Quiet hours">
            {row(
              { key: 'quietHours', label: 'Quiet hours', description: 'Notifications arrive silently during these hours', icon: Moon, tone: 'violet' },
              quiet.enabled === true,
              () => setQuiet({ enabled: !quiet.enabled })
            )}
            {quiet.enabled && (
              <>
                <div className="flex items-center gap-3 px-4 py-3">
                  <label className="flex-1 text-[13.5px] text-gray-700 dark:text-gray-200">
                    From
                    <input
                      type="time"
                      aria-label="Quiet hours start"
                      value={quiet.start}
                      onChange={(e) => TIME_RE.test(e.target.value) && setQuiet({ start: e.target.value })}
                      className="ml-2 rounded-xl border border-gray-200 dark:border-white/15 bg-white dark:bg-white/5 px-2.5 py-1.5 text-[14px] tabular-nums"
                    />
                  </label>
                  <label className="flex-1 text-[13.5px] text-gray-700 dark:text-gray-200 text-right">
                    To
                    <input
                      type="time"
                      aria-label="Quiet hours end"
                      value={quiet.end}
                      onChange={(e) => TIME_RE.test(e.target.value) && setQuiet({ end: e.target.value })}
                      className="ml-2 rounded-xl border border-gray-200 dark:border-white/15 bg-white dark:bg-white/5 px-2.5 py-1.5 text-[14px] tabular-nums"
                    />
                  </label>
                </div>
                {row(
                  { key: 'quietCalls', label: 'Let calls ring', description: 'Incoming calls still ring during quiet hours', icon: Phone, tone: 'emerald' },
                  quiet.allowCalls !== false,
                  () => setQuiet({ allowCalls: quiet.allowCalls === false })
                )}
              </>
            )}
          </RowGroup>
          {!fullScreenAllowed && prefs.calls !== false && (
            <button
              type="button"
              onClick={() => openFullScreenCallSettings()}
              className="w-full flex items-center gap-3 rounded-2xl bg-amber-50 dark:bg-amber-500/10 px-4 py-3 text-left"
            >
              <IconTile icon={Phone} tone="amber" />
              <div className="flex-1 min-w-0">
                <p className="text-[14px] font-semibold text-gray-900 dark:text-gray-50">Show incoming calls full screen</p>
                <p className="text-[12.5px] text-gray-600 dark:text-gray-300 leading-snug">Android needs your permission. Without it, calls ring as a notification at the top of the screen.</p>
              </div>
              <ChevronRight className="w-4 h-4 text-gray-400 flex-shrink-0" />
            </button>
          )}
          <p className="px-1 text-[12px] text-gray-400 dark:text-gray-500 leading-relaxed">
            Notifications from people you’ve blocked never reach you. On Android you can also fine-tune sound and vibration per type in the system’s notification settings for Campinity.
          </p>
        </div>
      )}
      <Toast message={toast.message} tone={toast.tone} />
    </SettingsPageShell>
  )
}
