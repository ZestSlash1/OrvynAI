// Light on the edge of whatever is active. Decorative only.
// The face sits between the glow and the content, so light spills outward and
// never washes over the text inside.
export default function RimLight({ shape = 'card', lit = false }) {
  return (
    <span className="rim" data-shape={shape} data-lit={lit ? '' : undefined} aria-hidden="true">
      <i className="rim-glow" />
      <i className="rim-face" />
      <i className="rim-edge" />
    </span>
  )
}
