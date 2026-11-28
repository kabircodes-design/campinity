import { Component } from 'react'
import { reportError } from '../diagnostics/crashReporting.js'

/**
 * Top-level safety net. Before this, any render error unmounted the whole
 * tree and left a blank screen (seen on the Galaxy A15 when the Firestore SDK
 * threw). Now the user gets a calm recovery screen with a Reload button, and
 * — only if crash reporting has been activated — a scrubbed report is sent.
 * No error text or user data is shown or stored here.
 */
export default class AppErrorBoundary extends Component {
  constructor(props) {
    super(props)
    this.state = { failed: false }
  }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidCatch(error) {
    reportError(error, { kind: 'react' })
  }

  render() {
    if (!this.state.failed) return this.props.children
    return (
      <div role="alert" data-testid="app-error-boundary" className="min-h-screen flex items-center justify-center bg-white dark:bg-[#0b0d12] px-6 text-center">
        <div className="max-w-sm">
          <p className="text-lg font-bold text-gray-900 dark:text-gray-50">Something went wrong</p>
          <p className="mt-2 text-sm text-gray-500 dark:text-gray-400">Campinity hit an unexpected problem. Reloading usually fixes it — nothing you were signed in to is lost.</p>
          <button
            type="button"
            onClick={() => (this.props.onReload ? this.props.onReload() : window.location.reload())}
            className="mt-5 rounded-full bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white active:scale-[0.98]"
          >
            Reload Campinity
          </button>
        </div>
      </div>
    )
  }
}
