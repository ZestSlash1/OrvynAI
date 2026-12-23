// Flat line icon in the text colour around it. The old version animated a
// metallic gradient on every icon, which repainted the page continuously.
export default function MetalMetricIcon({ icon: Icon, size = 17, className = '' }) {
  return <Icon size={size} strokeWidth={1.75} aria-hidden="true" className={`dashboard-metal-icon ${className}`} />
}
