/**
 * A full page load — never an in-app (router) navigation. Used at every
 * account boundary (sign-out, signing in a different account, a direct
 * account switch detected in a running page) so that no component,
 * listener, in-flight request or in-memory cache from the previous account
 * can survive into the next one. (Phase 3, account isolation.)
 */
export function hardNavigate(url) {
  window.location.replace(url)
}
