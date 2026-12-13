import './ods-logo.css'

export default function ODSLogo() {
  return (
    <div
      className="inline-flex items-center gap-2.5 select-none py-1"
      aria-label="Orvyn"
    >
      <svg
        width="26"
        height="26"
        viewBox="0 0 64 64"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
      >
        <circle cx="32" cy="32" r="22" stroke="url(#orvynGrad)" strokeWidth="5.5" />
        <path d="M22 32L32 18L42 32L32 46Z" fill="url(#orvynGrad)" fillOpacity="0.92" />
        <defs>
          <linearGradient id="orvynGrad" x1="10" y1="10" x2="54" y2="54" gradientUnits="userSpaceOnUse">
            <stop stopColor="#fafafa" />
            <stop offset="1" stopColor="#71717a" />
          </linearGradient>
        </defs>
      </svg>
      <span
        style={{
          fontSize: '18px',
          fontWeight: 700,
          letterSpacing: '0.22em',
          background: 'linear-gradient(135deg, #fafafa 0%, #a1a1aa 100%)',
          WebkitBackgroundClip: 'text',
          WebkitTextFillColor: 'transparent',
          lineHeight: 1,
        }}
      >
        ORVYN
      </span>
    </div>
  )
}
