import LatticeLoader from '../react-bits/LatticeLoader'

/** Waiting for a whole page or panel. Small buttons keep their own small spinner. */
export default function Working({ children, className = '' }) {
  return <LatticeLoader className={`working ${className}`.trim()} label={children} pattern="orbit" cellSize={5} gap={3} fontSize={13} glow showTimer={false}
    color="var(--light-now)" glowColor="var(--light-now-glow)" />
}
