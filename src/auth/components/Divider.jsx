export default function Divider({ label = 'or' }) {
  return (
    <div className="au-divider" role="separator">
      <span aria-hidden="true" />
      <span className="au-divider__label">{label}</span>
      <span aria-hidden="true" />
    </div>
  )
}
