import { useEffect, useRef } from 'react'
import { prefersReducedMotion } from '../../lib/orvynMotion'

const STEP = 5 // from one dot to the next
const FRAME_MS = 45
const FLIGHT_MS = 720

/** How high the pile stands at `x`, from 0 to 1. `x` runs from -1 to 1, with the top in the middle. */
export function pileHeight(x, energy, time) {
  const hill = Math.exp(-((x * 2.5) ** 2))
  const stir = 0.72 + 0.2 * Math.sin(x * 7 + time / 260) + 0.14 * Math.sin(x * 15 - time / 170)
  return Math.max(0, Math.min(1, hill * energy * stir))
}

/** A pile of dots that stirs with your voice. With each new `burst`, some of them fly up to become words. */
export default function DotPile({ energy = 0.4, burst = 0 }) {
  const canvas = useRef(null)
  const want = useRef(energy)
  const sparks = useRef([])
  want.current = energy

  useEffect(() => {
    if (!burst) return
    const start = globalThis.performance.now()
    sparks.current = Array.from({ length: 54 }, (_, at) => ({ start: start + at * 7, from: (Math.random() - 0.5) * 0.34, to: Math.random(), bend: Math.random() }))
  }, [burst])

  useEffect(() => {
    const element = canvas.current
    const pen = element.getContext?.('2d')
    if (!pen) return undefined
    const still = prefersReducedMotion()
    const ink = globalThis.getComputedStyle(element).color
    let frame = 0, last = 0, now = 0.12

    function draw(time) {
      const { clientWidth: width, clientHeight: height } = element
      const scale = Math.min(2, globalThis.devicePixelRatio || 1)
      if (element.width !== Math.round(width * scale)) { element.width = Math.round(width * scale); element.height = Math.round(height * scale) }
      pen.setTransform(scale, 0, 0, scale, 0, 0)
      pen.clearRect(0, 0, width, height)
      pen.fillStyle = ink
      now += (want.current - now) * 0.16
      const columns = Math.floor(width / STEP)
      const top = height * 0.74
      for (let column = 0; column <= columns; column++) {
        const x = column / columns * 2 - 1
        const rows = Math.round(pileHeight(x, now, time) * top / STEP)
        for (let row = 0; row <= rows; row++) {
          // The same dot twinkles in its own time; the edge of the pile is fainter.
          const twinkle = Math.abs(Math.sin(column * 12.9898 + row * 78.233 + Math.floor(time / 130) * (1 + column % 3)))
          pen.globalAlpha = (row === 0 ? 0.28 : 0.2 + 0.8 * twinkle) * (1 - Math.abs(x) * 0.55)
          const size = twinkle > 0.62 ? 2.5 : 1.6
          pen.fillRect(column * STEP, height - 3 - row * STEP, size, size)
        }
      }
      sparks.current = sparks.current.filter(spark => time < spark.start + FLIGHT_MS)
      for (const spark of sparks.current) {
        const part = (time - spark.start) / FLIGHT_MS
        if (part < 0) continue
        const eased = 1 - (1 - part) ** 3
        const fromX = width * (0.5 + spark.from), toX = 14 + spark.to * width * 0.5
        pen.globalAlpha = Math.sin(part * Math.PI) ** 0.6
        pen.fillRect(fromX + (toX - fromX) * eased, height * 0.55 + (20 - height * 0.55) * eased - Math.sin(part * Math.PI) * spark.bend * 16, 2, 2)
      }
      pen.globalAlpha = 1
    }
    if (still) { now = want.current; draw(0); return undefined }
    const tick = time => {
      if (time - last >= FRAME_MS) { last = time; draw(time) }
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [])
  return <canvas ref={canvas} className="dot-pile" aria-hidden="true" />
}
