import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { Code2, Columns2, Command, MessageSquare, PanelLeft } from 'lucide-react'
import { OPEN_PIXEL_SEARCH } from '../PixelCommandSearch'
import UserAvatar from '../UserAvatar'
import { useLocalProfile } from '../../lib/localProfile'
import { runWorkbenchCommand } from '../../lib/orvynWorkbench'
import { OPENCODE_IDE_URL } from './WorkbenchExplorer'
import { useWorkbench } from './WorkbenchContext'

export function OrvynMark({ size = 18 }) {
  return <svg className="orvyn-mark" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
    <rect x="1" y="1" width="22" height="22" rx="6.5" fill="var(--orvyn-action-primary-bg)" />
    <path d="M12 6.2a5.8 5.8 0 1 1 0 11.6 5.8 5.8 0 0 1 0-11.6Zm0 3.1a2.7 2.7 0 1 0 0 5.4 2.7 2.7 0 0 0 0-5.4Z" fill="var(--orvyn-action-primary-fg)" />
  </svg>
}

const MODES = [
  { id: 'split', label: 'Split', icon: Columns2, key: 'Alt+1' },
  { id: 'chat', label: 'Focus Chat', icon: MessageSquare, key: 'Alt+2' },
  { id: 'code', label: 'Focus Code', icon: Code2, key: 'Alt+3' },
]

function useMenus({ navigate, workspace, editor, mode, setMode, openHub, onToggleSidebar }) {
  const tab = editor.activeTab
  const dirty = Boolean(tab && tab.saved != null && tab.content !== tab.saved)
  const go = path => () => navigate(path)
  return [
    { id: 'file', label: 'File', items: [
      { label: 'New Project…', run: () => runWorkbenchCommand('new-project') },
      { label: 'Add Folder…', run: () => runWorkbenchCommand('upload-folder') },
      { label: 'Upload Files / Zip…', run: () => runWorkbenchCommand('upload-files') },
      { label: 'Open File by Name…', hint: 'Ctrl+P', disabled: !workspace.project, run: () => runWorkbenchCommand('quick-open') },
      { separator: true },
      { label: 'Save', hint: 'Ctrl+S', disabled: !dirty, run: () => runWorkbenchCommand('save') },
      { label: 'Close Tab', disabled: !tab, run: () => runWorkbenchCommand('close-tab') },
      { separator: true },
      { label: 'Download Project .zip', disabled: !workspace.project, href: workspace.project ? `/api/pixel/workspace/download?project=${encodeURIComponent(workspace.project)}` : undefined },
    ] },
    { id: 'edit', label: 'Edit', items: [
      { label: 'Command Palette', hint: 'Ctrl+K', run: () => window.dispatchEvent(new Event(OPEN_PIXEL_SEARCH)) },
      { label: 'Find in Project', run: () => runWorkbenchCommand('search') },
      { label: 'Review Unsaved Changes', disabled: !dirty, run: () => editor.setView(tab.path, 'diff') },
    ] },
    { id: 'view', label: 'View', items: [
      ...MODES.map(item => ({ label: item.label, hint: item.key, checked: mode === item.id, run: () => setMode(item.id) })),
      { separator: true },
      { label: 'Projects Hub', run: openHub },
      { label: 'Changes', hint: 'Alt+4', run: () => runWorkbenchCommand('changes') },
      { label: 'Toggle Explorer', run: () => runWorkbenchCommand('toggle-explorer') },
      { label: 'Toggle Navigation Sidebar', run: onToggleSidebar },
    ] },
    { id: 'project', label: 'Project', items: [
      ...workspace.projects.slice(0, 12).map(item => ({ label: item.name, checked: item.name === workspace.project, run: () => workspace.selectProject(item.name) })),
      ...(workspace.projects.length ? [{ separator: true }] : []),
      { label: 'Refresh File Tree', disabled: !workspace.project, run: () => runWorkbenchCommand('refresh-tree') },
      { label: 'Open in OpenCode IDE', href: OPENCODE_IDE_URL, external: true },
    ] },
    { id: 'models', label: 'Models', items: [
      { label: 'Model Library', run: go('/models') },
      { label: 'Usage', run: go('/usage') },
      { label: 'GPU Monitor', run: go('/gpu') },
      { label: 'System Dashboard', run: go('/dashboard') },
    ] },
    { id: 'terminal', label: 'Terminal', items: [
      { label: 'Show Terminal', hint: 'Ctrl+`', run: () => runWorkbenchCommand('terminal') },
      { label: 'Open OpenCode Terminal', href: OPENCODE_IDE_URL, external: true },
      { label: 'Ask Orvyn to Run a Command…', run: () => { runWorkbenchCommand('mode', mode === 'code' ? 'split' : mode); window.dispatchEvent(new CustomEvent('orvyn:composer-insert', { detail: { text: `In \`uploads/${workspace.project || '<project>'}\`, run \`\` and show me the output.` } })) } },
    ] },
    { id: 'settings', label: 'Settings', items: [
      { label: 'Settings', run: go('/settings') },
      { label: 'Profile', run: go('/settings?section=profile') },
      { label: 'Orvyn Agent Settings', run: go('/pixel/settings') },
      { label: 'Extensions', run: go('/extensions') },
    ] },
  ]
}

function MenuBar({ menus }) {
  const [open, setOpen] = useState('')
  const ref = useRef(null)
  useEffect(() => {
    if (!open) return undefined
    const onDoc = event => { if (!ref.current?.contains(event.target)) setOpen('') }
    const onKey = event => { if (event.key === 'Escape') setOpen('') }
    document.addEventListener('mousedown', onDoc)
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('mousedown', onDoc); document.removeEventListener('keydown', onKey) }
  }, [open])
  function onMenuKey(event) {
    const items = [...event.currentTarget.querySelectorAll('[role^="menuitem"]:not([aria-disabled="true"])')]
    const index = items.indexOf(document.activeElement)
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      items[(index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus()
    }
  }
  return <nav ref={ref} className="orvyn-menubar" aria-label="Workbench menu">
    {menus.map(menu => <div key={menu.id} className="orvyn-menu">
      <button type="button" className={`orvyn-menu-trigger ${open === menu.id ? 'is-open' : ''}`} aria-haspopup="menu" aria-expanded={open === menu.id}
        onClick={() => setOpen(value => value === menu.id ? '' : menu.id)} onMouseEnter={() => { if (open) setOpen(menu.id) }}>{menu.label}</button>
      <AnimatePresence>
        {open === menu.id && <motion.div role="menu" aria-label={menu.label} className="orvyn-popover orvyn-menu-list" onKeyDown={onMenuKey}
          initial={{ opacity: 0, y: -4, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -2, scale: 0.98 }}
          transition={{ type: 'spring', stiffness: 600, damping: 36 }}>
          {menu.items.map((item, index) => item.separator ? <hr key={`sep-${index}`} /> : item.href
            ? <a key={item.label} role="menuitem" href={item.disabled ? undefined : item.href} aria-disabled={item.disabled || undefined}
                target={item.external ? '_blank' : undefined} rel={item.external ? 'noopener noreferrer' : undefined} onClick={() => setOpen('')}>
                <span className="orvyn-menu-check" aria-hidden="true" />{item.label}{item.external && <small>↗</small>}</a>
            : <button key={item.label} type="button" role={item.checked != null ? 'menuitemradio' : 'menuitem'} aria-checked={item.checked ?? undefined}
                aria-disabled={item.disabled || undefined} onClick={() => { if (item.disabled) return; setOpen(''); item.run?.() }}>
                <span className="orvyn-menu-check" aria-hidden="true">{item.checked ? '•' : ''}</span>{item.label}{item.hint && <kbd>{item.hint}</kbd>}</button>)}
        </motion.div>}
      </AnimatePresence>
    </div>)}
  </nav>
}

export function ModeSwitch({ mode, setMode, compact = false }) {
  return <div className="orvyn-mode-switch" role="radiogroup" aria-label="Workbench layout">
    {MODES.map(item => <button key={item.id} type="button" role="radio" aria-checked={mode === item.id} title={`${item.label} · ${item.key}`} aria-label={item.label} onClick={() => setMode(item.id)}>
      {mode === item.id && <motion.span layoutId={compact ? 'mode-pill-compact' : 'mode-pill'} className="orvyn-mode-pill" transition={{ type: 'spring', stiffness: 420, damping: 32 }} aria-hidden="true" />}
      <item.icon size={14} /><span className="orvyn-mode-label">{item.label.replace('Focus ', '')}</span>
    </button>)}
  </div>
}

const IS_MAC = /mac|iphone|ipad/i.test(globalThis.navigator?.platform || '')
const STATUS_COPY = { available: 'Connected', loading: 'Connecting', switching: 'Switching model', unavailable: 'Offline', held: 'Held', unloaded: 'Model paused', recovery: 'Needs recovery' }

export default function WorkbenchTopBar({ onToggleSidebar }) {
  const navigate = useNavigate()
  const profile = useLocalProfile()
  const { workspace, editor, mode, setMode, openHub, runtime, activeProjectId } = useWorkbench()
  const isProjectBound = Boolean(activeProjectId && activeProjectId !== '__unassigned__')
  const menus = useMenus({ navigate, workspace, editor, mode, setMode, openHub, onToggleSidebar })
  const model = runtime.model ? String(runtime.model).split('/').pop() : ''
  const tone = runtime.status === 'available' ? 'ok' : ['loading', 'switching'].includes(runtime.status) ? 'busy' : 'down'
  return <header className="orvyn-topbar" aria-label="Orvyn workbench">
    <div className="orvyn-brand-group">
      <button type="button" className="orvyn-sidebar-toggle" aria-label="Toggle sidebar" title="Toggle sidebar (Ctrl+B)" onClick={onToggleSidebar}><PanelLeft size={15} /></button>
      <button type="button" className="orvyn-brand" aria-label="Orvyn home" onClick={() => navigate('/')}>
        <OrvynMark /><span>Orvyn</span>
      </button>
    </div>
    {isProjectBound ? <MenuBar menus={menus} /> : <div aria-hidden="true" />}
    <button type="button" className="orvyn-command-pill" aria-label="Open command palette" onClick={() => window.dispatchEvent(new Event(OPEN_PIXEL_SEARCH))}>
      <Command size={13} aria-hidden="true" />
      <span>Search files, chats & commands</span>
      <kbd>{IS_MAC ? '⌘K' : 'Ctrl K'}</kbd>
    </button>
    <div className="orvyn-topbar-right">
      {isProjectBound && (
        <>
          <ModeSwitch mode={mode} setMode={setMode} />
          <span className="orvyn-status-pill" data-tone={tone} title={STATUS_COPY[runtime.status] || runtime.status} aria-live="polite">
            <span className="orvyn-status-dot" aria-hidden="true" />
            <span className="orvyn-status-model">{model || STATUS_COPY[runtime.status] || 'Orvyn'}</span>
            {runtime.context && <span className="orvyn-status-context tabular-nums">· {runtime.context}</span>}
            <span className="sr-only">{STATUS_COPY[runtime.status] || runtime.status}</span>
          </span>
        </>
      )}
      <button type="button" className="orvyn-avatar-btn" aria-label="Edit your profile" onClick={() => navigate('/settings?section=profile')}><UserAvatar profile={profile} /></button>
    </div>
  </header>
}