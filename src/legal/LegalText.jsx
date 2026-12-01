import { Link } from 'react-router-dom'
import { CONTACT_EMAIL, OPERATOR_NAME, PENDING, UNVERIFIED } from './legalMeta.js'

const TOKEN = /\{\{(TBC|UNVERIFIED):([a-z_]+)\}\}|\{\{(OWNER|EMAIL)\}\}|\[\[([^|\]]+)\|([^\]]+)\]\]/g

/**
 * Splits document text into typed parts: plain text, the operator, the
 * contact email, internal links, and visible markers for pending ("To be
 * confirmed") and unverified facts. Exported for tests and for counting
 * what is still open.
 */
export function parseLegalText(text) {
  const parts = []
  let last = 0
  for (const m of text.matchAll(TOKEN)) {
    if (m.index > last) parts.push({ type: 'text', value: text.slice(last, m.index) })
    if (m[1] === 'TBC') parts.push({ type: 'pending', key: m[2], label: PENDING[m[2]] || m[2] })
    else if (m[1] === 'UNVERIFIED') parts.push({ type: 'unverified', key: m[2], label: UNVERIFIED[m[2]] || m[2] })
    else if (m[3] === 'OWNER') parts.push({ type: 'owner', value: OPERATOR_NAME })
    else if (m[3] === 'EMAIL') parts.push({ type: 'email', value: CONTACT_EMAIL })
    else parts.push({ type: 'link', to: m[4], label: m[5] })
    last = m.index + m[0].length
  }
  if (last < text.length) parts.push({ type: 'text', value: text.slice(last) })
  return parts
}

/** Every pending / unverified key used in a document's sections. */
export function openMarkers(sections, extraPending = []) {
  const pending = new Set(extraPending)
  const unverified = new Set()
  for (const s of sections) {
    for (const block of s.blocks) {
      for (const line of Array.isArray(block) ? block : [block]) {
        for (const p of parseLegalText(line)) {
          if (p.type === 'pending') pending.add(p.key)
          if (p.type === 'unverified') unverified.add(p.key)
        }
      }
    }
  }
  return { pending: [...pending], unverified: [...unverified] }
}

/** Renders one paragraph / list item of legal text with its markers. */
export default function LegalText({ text }) {
  return parseLegalText(text).map((p, i) => {
    switch (p.type) {
      case 'pending':
        return (
          <mark key={i} className="lg-marker lg-marker--pending" data-pending={p.key}>
            To be confirmed: {p.label}
          </mark>
        )
      case 'unverified':
        return (
          <mark key={i} className="lg-marker lg-marker--unverified" data-unverified={p.key}>
            Not yet verified: {p.label}
          </mark>
        )
      case 'owner':
        return <strong key={i} className="au-strong">{p.value}</strong>
      case 'email':
        return (
          <a key={i} href={`mailto:${p.value}`} className="au-link break-all">
            {p.value}
          </a>
        )
      case 'link':
        return (
          <Link key={i} to={p.to} className="au-link">
            {p.label}
          </Link>
        )
      default:
        return <span key={i}>{p.value}</span>
    }
  })
}
