export default function Divider({ label = 'or' }) {
  return (
    <div className="au-divider" role="separator">
      <span>{label}</span>
    </div>
  )
}
