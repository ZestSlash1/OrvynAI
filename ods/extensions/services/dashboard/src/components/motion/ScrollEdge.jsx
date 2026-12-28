import GradualBlur from '../react-bits/GradualBlur'

/** Where a scrolling page goes on past its edge, it goes softly out of focus. At the very end there is nothing left to hide, so nothing shows. */
export default function ScrollEdge({ of, at = 'bottom' }) {
  return <GradualBlur className="scroll-edge" container={of} position={at} height="30px" strength={0.3} layers={3} curve="bezier" autoHide zIndex={2} />
}
