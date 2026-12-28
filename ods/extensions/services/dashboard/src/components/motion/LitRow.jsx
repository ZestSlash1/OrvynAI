import SpotlightCard from '../react-bits/SpotlightCard'

// Every row answers with the same quiet light for now.
// A state that should look different, such as 'error', can get its own colour or strength here.
export function lightFor(_status) {
  return { spotlightColor: 'var(--light-now)', intensity: 0.09, borderGlow: 0.85 }
}

/** A row of a list whose dividing line lights up where you point, and where the keyboard is. The row itself stays still. */
export default function LitRow({ as = 'article', status, className = '', ...rest }) {
  // proximity 0: a row sleeps until the pointer is in it, so a page full of rows costs nothing.
  return <SpotlightCard as={as} className={`lit-row ${className}`.trim()} {...lightFor(status)}
    spotlightSize={230} softness={0.85} smoothing={0.2} proximity={0} flare={false} {...rest} />
}
