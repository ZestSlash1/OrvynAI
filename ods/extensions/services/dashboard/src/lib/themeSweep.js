import { flushSync } from 'react-dom'
import { prefersReducedMotion } from './orvynMotion'

/** Changes between dark and light as day falls across a room. Where the browser cannot, it changes at once. */
export function sweepTheme(change, doc = document) {
  if (typeof doc.startViewTransition !== 'function' || prefersReducedMotion(doc.defaultView)) { change(); return }
  const root = doc.documentElement
  root.setAttribute('data-sweep', '')
  const sweep = doc.startViewTransition(() => flushSync(change))
  const done = () => root.removeAttribute('data-sweep')
  sweep.finished.then(done, done) // a sweep that is cut short has still changed the theme
  sweep.ready.catch(() => {}) // the same cut, reported a second time
}
