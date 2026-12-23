// A title whose letters arrive as cyan light and cool to the text colour.
// Screen readers get the plain text once; the letters are decoration.
export default function IgniteText({ children }) {
  let index = 0
  return (
    <span className="ignite">
      <span className="sr-only">{children}</span>
      <span aria-hidden="true">
        {String(children).split(/(\s+)/).map((part, at) => /^\s+$/.test(part) ? ' ' : (
          <span key={at} className="ignite-word">
            {[...part].map((letter, k) => <span key={k} className="ignite-letter" style={{ '--i': index++ }}>{letter}</span>)}
          </span>
        ))}
      </span>
    </span>
  )
}
