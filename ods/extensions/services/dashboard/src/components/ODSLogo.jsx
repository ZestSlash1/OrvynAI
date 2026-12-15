import './ods-logo.css'

// Orvyn wordmark: Orvyn Orb spectrum-ring glyph + bold white name.
export default function ODSLogo() {
  return (
    <div className="orvyn-wordmark select-none py-1" aria-label="Orvyn">
      <svg className="orvyn-mark" width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">
        <defs>
          <linearGradient id="orvyn-wordmark-ring" x1="3" y1="3" x2="21" y2="21" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#ffb703" />
            <stop offset="22%" stopColor="#ff5a1f" />
            <stop offset="44%" stopColor="#e11d48" />
            <stop offset="66%" stopColor="#2563eb" />
            <stop offset="84%" stopColor="#06b6d4" />
            <stop offset="100%" stopColor="#10b981" />
          </linearGradient>
        </defs>
        <rect x="1" y="1" width="22" height="22" rx="7" fill="#0d0e11" stroke="rgba(255,255,255,0.08)" strokeWidth="0.75" />
        <circle cx="12" cy="12" r="6.8" fill="#090a0d" stroke="url(#orvyn-wordmark-ring)" strokeWidth="2.4" />
        <circle cx="9.8" cy="9.8" r="1.15" fill="#ffffff" fillOpacity="0.25" />
      </svg>
      <span>Orvyn</span>
    </div>
  )
}
