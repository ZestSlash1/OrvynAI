import './ods-logo.css'

// OrvynAI wordmark: acid-lime rounded-square glyph + bold white name.
export default function ODSLogo() {
  return (
    <div className="orvyn-wordmark select-none py-1" aria-label="OrvynAI">
      <svg className="orvyn-mark" width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">
        <rect x="1" y="1" width="22" height="22" rx="6.5" fill="#C4F82A" />
        <path d="M12 6.2a5.8 5.8 0 1 1 0 11.6 5.8 5.8 0 0 1 0-11.6Zm0 3.1a2.7 2.7 0 1 0 0 5.4 2.7 2.7 0 0 0 0-5.4Z" fill="#0D0E10" />
      </svg>
      <span>Orvyn<span className="orvyn-wordmark-ai">AI</span></span>
    </div>
  )
}
