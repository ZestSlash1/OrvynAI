import { useEffect, useState } from 'react'
import { useMascotPreferences } from '../lib/portalMascotPreferences'
import './orvyn-orb.css'

export default function PixelMascot({
  state = 'idle',
  settled = false,
  brand = false,
  interactive = false,
  name = 'Orvyn',
  className = '',
  preview = false,
  activityKey = '',
}) {
  const preferences = useMascotPreferences()
  const visible = preview || preferences.enabled
  const [sleeping, setSleeping] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [playCount, setPlayCount] = useState(0)

  useEffect(() => {
    if (!visible || preview || !interactive || state !== 'idle' || !preferences.sleepAfterSeconds) {
      setSleeping(false)
      return
    }
    setSleeping(false)
    const deadline = Date.now() + preferences.sleepAfterSeconds * 1000
    const timer = setTimeout(() => setSleeping(true), preferences.sleepAfterSeconds * 1000)
    const checkDeadline = () => {
      if (!document.hidden && Date.now() >= deadline) setSleeping(true)
    }
    document.addEventListener('visibilitychange', checkDeadline)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', checkDeadline)
    }
  }, [interactive, state, visible, preview, preferences.sleepAfterSeconds, activityKey, playCount])

  useEffect(() => {
    if (!playing) return
    const t = setTimeout(() => setPlaying(false), 480)
    return () => clearTimeout(t)
  }, [playing])

  if (!visible) return null

  const effectiveState = sleeping && state === 'idle' ? 'sleeping' : state
  const orb = (
    <span
      data-pixel-name={name}
      data-pixel-brand={brand ? '' : undefined}
      data-pixel-interactive={interactive ? '' : undefined}
      data-state={effectiveState}
      data-settled={settled ? 'true' : undefined}
      title={`${name} · ${effectiveState}`}
      className={`pixel-character orvyn-orb ${playing ? 'is-playing' : ''} ${className}`}
      aria-hidden="true"
    >
      <span className="orvyn-orb-bloom" />
      <span className="orvyn-orb-ring-a" />
      <span className="orvyn-orb-ring-b" />
      <span className="orvyn-orb-core">
        <span className="orvyn-orb-eyes">
          <span className="orvyn-orb-eye" />
          <span className="orvyn-orb-eye" />
        </span>
      </span>
    </span>
  )

  return interactive ? (
    <button
      type="button"
      className="pixel-pet-button"
      aria-label={`Play with ${name}`}
      title={sleeping ? `${name} is resting` : `${name}`}
      onClick={() => {
        setSleeping(false)
        setPlaying(true)
        setPlayCount(v => v + 1)
      }}
    >
      {orb}
    </button>
  ) : (
    orb
  )
}
