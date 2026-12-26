import { useSyncExternalStore } from 'react'

// How the owner likes to read. Kept in this browser and applied to the whole
// page as attributes on <html>; the values live in styles/orvyn-comfort.css.
export const COMFORT_KEY = 'orvyn.comfort.v1'
export const COMFORT_OPTIONS = {
  colour: { label: 'Your light', usual: 'aurora', choices: [['aurora', 'Aurora'], ['ember', 'Ember'], ['lagoon', 'Lagoon'], ['orchid', 'Orchid'], ['moon', 'Moon']] },
  text: { label: 'Text size', usual: 'medium', choices: [['small', 'Small'], ['medium', 'Medium'], ['large', 'Large'], ['larger', 'Larger']] },
  width: { label: 'Line width', usual: 'medium', choices: [['narrow', 'Narrow'], ['medium', 'Medium'], ['wide', 'Wide']] },
  light: { label: 'How bright', usual: 'full', choices: [['full', 'Full'], ['soft', 'Soft'], ['off', 'Off']] },
  replies: { label: 'While a reply is written', usual: 'still', choices: [['still', 'Hold still'], ['follow', 'Follow along']] },
}
const names = Object.keys(COMFORT_OPTIONS)
const usual = Object.fromEntries(names.map(name => [name, COMFORT_OPTIONS[name].usual]))

export function cleanComfort(value) {
  return Object.fromEntries(names.map(name => {
    const known = COMFORT_OPTIONS[name].choices.some(([id]) => id === value?.[name])
    return [name, known ? value[name] : usual[name]]
  }))
}

function read() {
  try { return cleanComfort(JSON.parse(localStorage.getItem(COMFORT_KEY) || '{}')) } catch { return usual }
}

let current = read()
const listeners = new Set()

function apply() {
  for (const name of names) document.documentElement.dataset[`comfort${name[0].toUpperCase()}${name.slice(1)}`] = current[name]
}
apply()

export function setComfort(change) {
  current = cleanComfort({ ...current, ...change })
  apply()
  try { localStorage.setItem(COMFORT_KEY, JSON.stringify(current)) } catch { /* Kept for this visit only. */ }
  listeners.forEach(listener => listener())
}

function subscribe(listener) {
  const onStorage = event => { if (event.key === COMFORT_KEY) { current = read(); apply(); listener() } }
  listeners.add(listener)
  window.addEventListener('storage', onStorage)
  return () => { listeners.delete(listener); window.removeEventListener('storage', onStorage) }
}
const snapshot = () => current

export const useComfort = () => useSyncExternalStore(subscribe, snapshot, snapshot)
