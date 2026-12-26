import { useId } from 'react'
import { motion } from 'framer-motion'

const SPRING = { type: 'spring', stiffness: 420, damping: 36 }

/** Tabs with a short line of light under the one that is open. The arrow keys move between them. */
export default function Tabs({ label, tabs, value, onChange, panelId, idOf, className = '' }) {
  const line = useId()
  const onKeyDown = event => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key]
    if (!step) return
    event.preventDefault()
    const next = tabs[(tabs.findIndex(tab => tab.id === value) + step + tabs.length) % tabs.length]
    onChange(next.id)
    event.currentTarget.querySelector(`[data-tab="${next.id}"]`)?.focus()
  }
  return <div className={`light-tabs ${className}`} role="tablist" aria-label={label} onKeyDown={onKeyDown}>
    {tabs.map(tab => <button key={tab.id} type="button" role="tab" id={idOf?.(tab.id)} data-tab={tab.id} aria-selected={tab.id === value} aria-controls={panelId} tabIndex={tab.id === value ? 0 : -1} onClick={() => onChange(tab.id)}>
      {tab.label}{' '}{Boolean(tab.count) && <span className="light-tab-count tabular-nums" title={tab.countTitle}>{tab.count}</span>}
      {tab.id === value && <motion.span layoutId={line} className="light-tab-line" transition={SPRING} aria-hidden="true" />}
    </button>)}
  </div>
}
