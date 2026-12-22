import '@testing-library/jest-dom'

// Provide a working localStorage for jsdom environments that lack one
if (typeof globalThis.localStorage === 'undefined' || typeof globalThis.localStorage.getItem !== 'function') {
  const store = {}
  globalThis.localStorage = {
    getItem: (key) => store[key] ?? null,
    setItem: (key, val) => { store[key] = String(val) },
    removeItem: (key) => { delete store[key] },
    clear: () => { Object.keys(store).forEach(k => delete store[k]) },
    get length() { return Object.keys(store).length },
    key: (i) => Object.keys(store)[i] ?? null,
  }
}

// jsdom starts its animation-frame timer with whatever setInterval is current.
// framer-motion keeps the original requestAnimationFrame, so a frame requested
// while a test uses fake timers left jsdom waiting on a dead timer, and no later
// test in that file got a frame. Always drive frames with the real timers.
const {setTimeout: startTimer, clearTimeout: stopTimer} = globalThis
const frames = new Set()
globalThis.requestAnimationFrame = callback => {
  const handle = Number(startTimer(() => {
    frames.delete(handle)
    callback(globalThis.performance.now())
  }, 1000 / 60))
  frames.add(handle)
  return handle
}
globalThis.cancelAnimationFrame = handle => {
  frames.delete(handle)
  stopTimer(handle)
}
// No frame may run after the test environment is gone.
globalThis.afterAll(() => {
  frames.forEach(stopTimer)
  frames.clear()
})
