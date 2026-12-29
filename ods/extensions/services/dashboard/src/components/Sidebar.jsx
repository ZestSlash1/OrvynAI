import { NavLink, useLocation, useNavigate } from 'react-router-dom'
import { useEffect, useState } from 'react'
import { ArrowLeft, ChevronLeft, FolderGit2, Grid2X2, ImageUp, LifeBuoy, MessageSquare, Moon, Search, Sparkles, Settings, Sun, X } from 'lucide-react'
import { getSidebarExternalLinks, getSidebarNavItems } from '../plugins/registry'
import { usePortalIdentity } from '../contexts/PortalIdentityContext'
import { fallbackServiceUrl, resolveAppLink } from '../lib/serviceUrls'
import { openWithFreshSession, opensWithOdsSession } from '../lib/odsSession'
import PixelHandoffApproval from './PixelHandoffApproval'
import PixelMascot from './PixelMascot'
import ODSLogo from './ODSLogo'
import MetalMetricIcon from './MetalMetricIcon'
import PixelConversationNavigation from './PixelConversationNavigation'
import { useLocalProfile } from '../lib/localProfile'
import { ODS_HELP_DISCORD_URL } from '../lib/support'
import UserAvatar from './UserAvatar'
import { useNewTaskBlocked } from '../lib/portalTaskState'
import { useOptionalWorkbench } from './workbench/WorkbenchContext'
import SidebarTasks from './tasks/SidebarTasks'
import SlideMark from './motion/SlideMark'

function SidebarLink({ item: { path, label, icon: Icon }, onClick }) {
  return <NavLink to={path} end title={label} aria-label={label} onClick={event => onClick(event, path)} className={({ isActive }) => `pixel-nav-item ${isActive ? 'is-active' : ''}`}><Icon size={16} /><span>{label}</span></NavLink>
}

// `files` is the project file tree, supplied by the app shell so the sidebar stays usable on its own.
export default function Sidebar({ status, collapsed, onToggle, mobileOpen = false, onMobileClose = null, files = null, colorMode: propColorMode = null, onToggleColorMode = null }) {
  const profile = useLocalProfile()
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const workbench = useOptionalWorkbench()
  const railCollapsed = Boolean(collapsed) && !mobileOpen
  const pixelMode = pathname.startsWith('/pixel')
  const [query, setQuery] = useState('')
  const [searchOpen, setSearchOpen] = useState(false)
  const [localColorMode, setLocalColorMode] = useState(() => {
    try {
      return document.documentElement.getAttribute('data-theme') || localStorage.getItem('orvyn-color-mode') || 'obsidian'
    } catch {
      return 'obsidian'
    }
  })
  const colorMode = propColorMode || localColorMode
  const { displayName } = usePortalIdentity()
  const agentBusy = Boolean(useNewTaskBlocked())

  useEffect(() => {
    if (railCollapsed) { setSearchOpen(false); setQuery('') }
  }, [railCollapsed])

  const [apiLinks, setApiLinks] = useState([])
  useEffect(() => {
    let active = true
    fetch('/api/external-links').then(r => r.ok ? r.json() : []).then(value => {
      if (active && Array.isArray(value)) setApiLinks(value)
    }).catch(() => {})
    return () => { active = false }
  }, [])

  const applications = getSidebarExternalLinks({ status, getExternalUrl: fallbackServiceUrl, apiLinks })
    .filter(link => link.healthy || link.alwaysVisible || link.visible)
  const links = pixelMode ? [
    { path: '/pixel', label: displayName, icon: Sparkles },
    { path: '/pixel/settings', label: 'Settings', icon: Settings },
  ] : getSidebarNavItems({ status }).map(item => item.id === 'pixel' ? { ...item, label: displayName } : item)
  const matches = item => item.label.toLowerCase().includes(query.toLowerCase())

  // A panel beside the projects is the page you are on, so only one entry is lit.
  const projectsShown = pathname === '/' && Boolean(workbench) && (workbench.mobile
    ? workbench.mobilePane === 'code' && workbench.codeView !== 'files'
    : workbench.codePane === 'hub')
  const projectsItem = { className: `pixel-nav-item ${projectsShown ? 'is-active' : ''}`, 'aria-current': projectsShown ? 'page' : undefined }

  function closeSearch() { setSearchOpen(false); setQuery('') }
  function navigatePanel(event, path) {
    closeSearch()
    onMobileClose?.()
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    if (path !== '/' && path !== '/pixel' && pathname === path) {
      event.preventDefault()
      navigate('/')
    }
  }
  function openProjects() {
    workbench?.openHub()
    if (pathname !== '/' && pathname !== '/pixel') navigate('/')
    onMobileClose?.()
  }
  function toggleSearch() {
    if (searchOpen) { closeSearch(); return }
    setSearchOpen(true)
  }
  function handleThemeToggle() {
    if (typeof onToggleColorMode === 'function') {
      onToggleColorMode()
      return
    }
    const next = colorMode === 'alabaster' ? 'obsidian' : 'alabaster'
    setLocalColorMode(next)
    try {
      document.documentElement.setAttribute('data-theme', next)
      localStorage.setItem('orvyn-color-mode', next)
    } catch {
      // Ignore storage failures.
    }
  }

  return (
    <aside
      className={`pixel-sidebar ${railCollapsed ? 'is-collapsed' : ''} ${searchOpen ? 'has-search' : ''} ${mobileOpen ? 'is-mobile-open' : ''}`}
      data-collapsed={railCollapsed ? 'true' : undefined}
      aria-label={pixelMode ? `${displayName} navigation` : 'ODS navigation'}
      data-agent-busy={agentBusy ? 'true' : undefined}
    >
      <div className={`pixel-brand ${pixelMode ? '' : 'ods-brand'}`}>
        <NavLink to={pixelMode ? '/pixel' : '/'} aria-label={pixelMode ? `${displayName} home` : 'ODS home'}>
          <div hidden={pixelMode}><ODSLogo active={!pixelMode} /></div>
          {pixelMode && <><PixelMascot brand /><span>{displayName}</span></>}
        </NavLink>
        <button className="pixel-metal-control sidebar-desktop-toggle" onClick={onToggle} aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} title={collapsed ? 'Expand sidebar (Ctrl+B)' : 'Collapse sidebar (Ctrl+B)'}><MetalMetricIcon icon={ChevronLeft} size={16} /></button>
        {onMobileClose && <button type="button" className="pixel-metal-control sidebar-mobile-close" onClick={onMobileClose} aria-label="Close menu"><X size={18} /></button>}
      </div>
      <nav className="pixel-nav">
        {pixelMode && <NavLink to="/" className="pixel-nav-item" title="Back to ODS"><ArrowLeft size={16} /><span>Back to ODS</span></NavLink>}
        {!railCollapsed && <button className="pixel-nav-item" title="Search navigation" aria-label="Search" onClick={toggleSearch} aria-expanded={searchOpen}><Search size={16} /><span>Search</span></button>}
        {!railCollapsed && searchOpen && <input autoFocus aria-label="Search navigation" placeholder="Find a page…" value={query} onChange={event => setQuery(event.target.value)} onKeyDown={event => { if (event.key === 'Escape') { closeSearch(); event.currentTarget.previousElementSibling?.focus() } }} className="pixel-nav-search" />}
        {!railCollapsed && workbench && <button type="button" {...projectsItem} title="Projects and tasks" aria-label="Projects" onClick={openProjects}><FolderGit2 size={16} /><span>Projects</span></button>}
        {railCollapsed && (
          <div className="orvyn-rail-actions">
            <button
              type="button"
              className="pixel-nav-item"
              title="Chats"
              aria-label="Chats"
              onClick={() => {
                onToggle?.()
                workbench?.setMode('chat')
                if (pathname !== '/' && pathname !== '/pixel') navigate('/')
              }}
            >
              <MessageSquare size={16} />
              <span>Chats</span>
            </button>
            <button
              type="button"
              {...projectsItem}
              title="Projects"
              aria-label="Projects"
              onClick={openProjects}
            >
              <FolderGit2 size={16} />
              <span>Projects</span>
            </button>
            <button
              type="button"
              className="pixel-nav-item"
              title={colorMode === 'alabaster' ? 'Switch to Obsidian' : 'Switch to Alabaster'}
              aria-label="Toggle theme"
              onClick={handleThemeToggle}
            >
              {colorMode === 'alabaster' ? <Moon size={16} /> : <Sun size={16} />}
              <span>Theme</span>
            </button>
          </div>
        )}
        {links.filter(matches).map(item => <SidebarLink key={item.path} item={item} onClick={navigatePanel} />)}
        {!railCollapsed && matches({ label: 'Image tools' }) && <a className="pixel-nav-item" href="/image-tools/" target="_blank" rel="noopener noreferrer" title="Upscale or generate images (Upscayl / Kandinsky)" aria-label="Image tools" onClick={() => { closeSearch(); onMobileClose?.() }}><ImageUp size={16} /><span>Image tools</span></a>}
        {!pixelMode && applications.length > 0 && (
          <details className="pixel-applications" open={query ? true : undefined}>
            <summary className="pixel-nav-item" aria-label="Applications" title="Applications"><Grid2X2 size={16} /><span>Applications</span><svg className="rail-chevron" viewBox="0 0 16 16" aria-hidden="true"><path d="m5 6 3 3 3-3" /></svg></summary>
            {applications.filter(matches).map(({ key, label, icon: Icon, healthy, url, internalPath, stateLabel }) => {
              if (internalPath) {
                return <NavLink key={key} to={internalPath} onClick={closeSearch} className={({ isActive }) => `pixel-nav-item ${isActive ? 'is-active' : ''}`} title={stateLabel ? `${label} · ${stateLabel}` : label} aria-label={label}><Icon size={16} /><span>{label}</span>{stateLabel && <small>{stateLabel}</small>}</NavLink>
              }
              const rawLink = apiLinks.find(item => item.id === key)
              const resolvedUrl = resolveAppLink({ public_url: rawLink?.public_url, url }, typeof window !== 'undefined' ? window.location : undefined)
              const disabled = !healthy || !resolvedUrl
              const title = !resolvedUrl ? 'Not exposed on this domain' : (healthy ? label : `${label} · Offline`)
              return <a key={key} className="pixel-nav-item" title={title} aria-label={label} aria-disabled={disabled} href={!disabled ? resolvedUrl : undefined} target={!disabled ? '_blank' : undefined} rel="noopener noreferrer" onClick={!disabled && opensWithOdsSession(key) ? openWithFreshSession : undefined}><Icon size={16} /><span>{label}</span>{!healthy && <small>Offline</small>}</a>
            })}
          </details>
        )}
        {!railCollapsed && workbench && <SidebarTasks onOpen={openProjects} />}
        {!railCollapsed && files}
        <PixelConversationNavigation collapsed={railCollapsed} />
        {pixelMode && !railCollapsed && <div className="pixel-sidebar-sections"><PixelHandoffApproval label="Approvals" /></div>}
        {!railCollapsed && <a className="pixel-nav-item pixel-help" href={ODS_HELP_DISCORD_URL} target="_blank" rel="noopener noreferrer" title="Get help on Discord" aria-label="Get help on Discord"><LifeBuoy size={16} /><span>Get help</span></a>}
        <SlideMark className="is-page" of=".pixel-nav-item.is-active" />
      </nav>
      <footer className="pixel-sidebar-footer">
        <div className="orvyn-footer-row">
          <NavLink to="/settings?section=profile" className="sidebar-profile-link" aria-label="Edit your profile" title="Edit your profile">
            <UserAvatar profile={profile} />
            <div className="sidebar-profile-copy">
              <strong>{profile.name || 'Your profile'}</strong>
              <small>{status?.version ? `Orvyn ${status.version}` : 'Local workspace'}</small>
            </div>
            <MetalMetricIcon icon={Settings} size={14} />
          </NavLink>
          {!railCollapsed && (
            <button
              type="button"
              className="orvyn-theme-toggle-btn"
              title={colorMode === 'alabaster' ? 'Switch to Obsidian' : 'Switch to Alabaster'}
              aria-label="Toggle theme"
              onClick={handleThemeToggle}
            >
              {colorMode === 'alabaster' ? <Moon size={14} /> : <Sun size={14} />}
            </button>
          )}
        </div>
      </footer>
    </aside>
  )
}