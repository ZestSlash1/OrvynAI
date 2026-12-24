import { useEffect, useId, useRef, useState } from 'react'
import { Check, ChevronDown, Loader2 } from 'lucide-react'
import { describeModel, gpuName, isChanging } from '../lib/chatModels'
import ColabUsage from './ColabUsage'
import { modelDisplayName } from './PortalModelSelector'
import './portal-model-selector.css'
import './chat-model-menu.css'

function moveFocus(event) {
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
  event.preventDefault()
  const options = [...event.currentTarget.querySelectorAll('[role=menuitemradio]:not(:disabled)')]
  const index = options.indexOf(document.activeElement)
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? options.length - 1
    : (index + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length
  options[next]?.focus()
}

function ModelRow({ model, chosen, answering, busy, onChoose, onStop }) {
  const starting = model.state === 'starting'
  const onColab = model.place === 'colab'
  return <div className="chat-model-row">
    <button type="button" role="menuitemradio" aria-checked={chosen} className="portal-model-option"
      disabled={busy || model.state === 'stopping' || (onColab && model.missing?.length > 0)} onClick={() => onChoose(model)}>
      <span>
        <strong>{model.name}</strong>
        <small>{describeModel(model)}</small>
        {starting && onColab && <span className="chat-model-progress" data-waiting={model.percent == null || undefined} aria-hidden="true">
          <span style={{ width: `${model.percent ?? 30}%` }} />
        </span>}
      </span>
      {answering ? <Check size={15} aria-label="Answering now" /> : isChanging(model) ? <Loader2 size={15} className="portal-model-loading" aria-hidden="true" /> : null}
    </button>
    {onColab && (starting || model.state === 'ready') && <button type="button" className="chat-model-stop" disabled={busy} onClick={onStop}>{starting ? 'Cancel' : 'Turn off'}</button>}
  </div>
}

const GPU_KEY = 'orvyn.colab-gpu.v1'

function storedGpu() {
  try { return globalThis.localStorage?.getItem(GPU_KEY) || 'any' } catch { return 'any' }
}

function storeGpu(gpu) {
  try { globalThis.localStorage?.setItem(GPU_KEY, gpu) } catch { /* Private browsing: the choice lasts until the page closes. */ }
}

// Which GPU to ask Google for. It can still change while Google has none of the kind asked for.
function GpuChoice({ model, value, disabled, onChange }) {
  const note = model.gpus.find(gpu => gpu.id === value)?.note
  return <div className="chat-model-gpus">
    <div role="radiogroup" aria-label="Colab GPU">
      <span aria-hidden="true">GPU</span>
      {model.gpus.map(gpu => <button key={gpu.id} type="button" role="radio" aria-checked={gpu.id === value} title={gpu.note || 'The usual choice'} disabled={disabled} onClick={() => onChange(gpu.id)}>{gpuName(gpu.id)}</button>)}
    </div>
    {note && <small>{note}.</small>}
  </div>
}

function Note({ view }) {
  const name = id => view.models.find(model => model.id === id)?.name
  const colab = view.models.find(model => model.place === 'colab')
  if (!view.active && !view.models.some(isChanging)) return <p role="status" className="portal-model-notice">No model is running. Choose one to start it.</p>
  if (view.active && view.active !== view.chosen) return <p role="status" className="portal-model-notice">{name(view.active)} keeps answering until {name(view.chosen)} is ready.</p>
  if (colab?.state === 'off' && !colab.error) {
    return <p className="portal-model-notice">{colab.notice && `${colab.notice} `}{colab.name} takes a few minutes to start. It uses Colab units while it is on, and turns itself off after {colab.idleMinutes} idle minutes.</p>
  }
  return null
}

/** Choose who answers: the model on your own machine, or one on Google Colab. */
export default function ChatModelMenu({ view, error, busy, choose, stop, refresh, activeModel }) {
  const [open, setOpen] = useState(false)
  const id = useId(), root = useRef(null), trigger = useRef(null), list = useRef(null)
  const answering = view.models.find(model => model.id === (activeModel || view.active))
  const label = answering?.name || (activeModel ? modelDisplayName(activeModel, true) : 'No model running')
  const waiting = view.models.find(model => model.state === 'starting')
  const failed = view.models.filter(model => model.error && !isChanging(model))
  const colab = view.models.find(model => model.place === 'colab')
  const [gpu, setGpu] = useState(storedGpu)

  useEffect(() => {
    if (!open) return undefined
    list.current?.querySelector('[aria-checked=true]:not(:disabled), [role=menuitemradio]:not(:disabled)')?.focus()
    const outside = event => { if (!root.current?.contains(event.target)) setOpen(false) }
    const escape = event => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      setOpen(false)
      trigger.current?.focus()
    }
    window.addEventListener('pointerdown', outside)
    window.addEventListener('keydown', escape)
    return () => { window.removeEventListener('pointerdown', outside); window.removeEventListener('keydown', escape) }
  }, [open])

  const toggle = () => {
    if (!open) void refresh()
    setOpen(!open)
  }
  const pick = model => {
    if (model.id === view.chosen && model.state !== 'off' && model.state !== 'offline') { setOpen(false); return }
    void choose(model.id, model.place === 'colab' ? gpu : undefined)
  }
  const pickGpu = next => {
    setGpu(next)
    storeGpu(next)
    if (colab.waitingForGpu) void choose(colab.id, next)
  }

  return <div ref={root} className="portal-model-selector">
    <button ref={trigger} type="button" className="portal-model-trigger" aria-label={`Choose model: ${label}`} aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? id : undefined}
      title={waiting ? `${waiting.name}: ${describeModel(waiting)}` : label} onClick={toggle}>
      {waiting && <Loader2 size={12} className="portal-model-loading" aria-hidden="true" />}
      <span>{label}</span>
      {waiting?.percent != null && <span className="portal-model-unavailable tabular-nums">{waiting.percent}%</span>}
      <ChevronDown size={12} aria-hidden="true" />
    </button>
    {open && <section id={id} role="dialog" aria-label="Choose model" className="portal-model-menu">
      <header><strong>Who answers</strong></header>
      <ColabUsage models={view.models} />
      <div ref={list} role="menu" aria-label="Chat models" onKeyDown={moveFocus}>
        {view.models.map(model => <ModelRow key={model.id} model={model} chosen={model.id === view.chosen} answering={model.id === view.active} busy={busy} onChoose={pick} onStop={() => void stop()} />)}
      </div>
      {colab && !colab.missing?.length && (colab.state === 'off' || colab.waitingForGpu) && <GpuChoice model={colab} value={colab.waitingForGpu ? colab.gpuChoice : gpu} disabled={busy} onChange={pickGpu} />}
      <Note view={view} />
      {failed.map(model => <p key={model.id} role="alert" className="portal-model-notice">{model.error}</p>)}
      {error && <p role="alert" className="portal-model-notice">{error}</p>}
    </section>}
  </div>
}
