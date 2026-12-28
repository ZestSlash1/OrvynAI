import { useEffect, useRef, useState } from 'react'
import { Activity, ChevronRight } from 'lucide-react'
import DashboardTokens from './DashboardTokens'
import MetalMetricIcon from './MetalMetricIcon'
import RollingNumber from './motion/RollingNumber'
import SlideMark from './motion/SlideMark'

function StatusDot({ tone }) {
  const colors = {green:'bg-emerald-400',red:'bg-red-400',orange:'bg-theme-text-secondary',neutral:'bg-theme-text-muted/45'}
  return <span aria-hidden="true" className={`inline-block h-1.5 w-1.5 shrink-0 rounded-full ${colors[tone]}`} />
}

function tone(status) {
  if (status === 'healthy') return 'green'
  if (['unhealthy','down','error'].includes(status)) return 'red'
  if (['degraded','starting','restarting'].includes(status)) return 'orange'
  return 'neutral'
}
function healthRank(status) {
  if (['unhealthy','down','error'].includes(status)) return 0
  if (['degraded','starting','restarting'].includes(status)) return 1
  if (status === 'healthy') return 3
  return 2
}
function Meter({ value, label }) {
  const percent = Math.max(0, Math.min(100, value))
  return <div className="dashboard-metal-track" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}><span style={{width:`${percent}%`}}/></div>
}

export default function CompactDashboard({ metrics, services, health }) {
  const [tab, setTab] = useState('overview')
  const [{ page, pageSize }, setPagination] = useState({ page: 1, pageSize: 6 })
  const list = useRef(null)
  const deployed = services
    .filter(service => service.status !== 'not_deployed')
    .sort((a, b) => healthRank(a.status) - healthRank(b.status) || String(a.name || a.id || '').localeCompare(String(b.name || b.id || ''), undefined, { numeric: true, sensitivity: 'base' }))
  const notDeployed = services.filter(service => service.status === 'not_deployed')
  useEffect(() => {
    if (tab !== 'overview' || !list.current) return
    const panel = list.current.closest('.portal-panel-content')
    if (!panel) return
    const measure = () => {
      const listOffset = list.current.getBoundingClientRect().top - panel.getBoundingClientRect().top + panel.scrollTop
      const available = panel.clientHeight - listOffset - 48
      // Measure the actual collapsed rows; status pills no longer add height.
      const rowHeight = Math.max(36, ...Array.from(list.current.querySelectorAll('summary'), row => row.getBoundingClientRect().height)) + 1
      const nextSize = Math.max(1, Math.min(deployed.length || 1, Math.floor(available / rowHeight)))
      setPagination(prev => {
        if (prev.pageSize === nextSize) return prev
        const prevPages = Math.max(1, Math.ceil(deployed.length / prev.pageSize))
        const firstIndex = (Math.min(prev.page, prevPages) - 1) * prev.pageSize
        const nextPages = Math.max(1, Math.ceil(deployed.length / nextSize))
        return { page: Math.min(nextPages, Math.floor(firstIndex / nextSize) + 1), pageSize: nextSize }
      })
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(panel)
    observer.observe(list.current)
    window.addEventListener('resize', measure)
    return () => { observer.disconnect(); window.removeEventListener('resize', measure) }
  }, [tab, deployed.length])
  const pages = Math.max(1, Math.ceil(deployed.length / pageSize))
  const currentPage = Math.min(page, pages)
  const scoped = deployed.some(service => typeof service.required === 'boolean') ? deployed.filter(service => service.required) : deployed
  const online = scoped.filter(service => service.status === 'healthy').length
  const percent = scoped.length ? Math.round(online / scoped.length * 100) : null
  return <section className="compact-dashboard" aria-label="Dashboard readings">
    <nav className="dashboard-view-tabs" aria-label="Dashboard views">{['overview','tokens'].map(name => <button key={name} aria-pressed={tab === name} onClick={() => setTab(name)}>{name === 'overview' ? 'Overview' : 'Tokens'}</button>)}<SlideMark className="is-round" /></nav>
    {tab === 'tokens' ? <DashboardTokens /> : <>
    <div className="dashboard-health-strip"><span><StatusDot tone={percent === 100 ? 'green' : percent === 0 ? 'red' : percent === null ? 'neutral' : 'orange'}/>{health.text}</span>{percent !== null && <div><strong><RollingNumber value={`${percent}%`} /></strong><Meter value={percent} label="Services online"/></div>}</div>
    <header><h2>System Overview</h2><p>System metrics and model state</p></header>
    <dl className="dashboard-metric-list">{metrics.map(({icon:Icon,label,value,subvalue,percent:usage,alert}) => <div className={`dashboard-metric-row ${label === 'Model' ? 'is-model' : ''}`} key={label}>
      <dt><MetalMetricIcon icon={Icon}/><span>{label}<small>{subvalue}</small></span></dt>
      <dd><span title={String(value)}>{alert && <StatusDot tone="orange"/>}<RollingNumber value={value} /></span>{Number.isFinite(usage) && <Meter value={usage} label={`${label} utilization`}/>}</dd>
    </div>)}</dl>
    <header className="dashboard-services-heading"><div><h2>Services</h2><p>Current service health</p></div><span>{`${deployed.length} running · ${notDeployed.length} not deployed`}</span></header>
    <div ref={list} className="dashboard-service-list">{deployed.slice((currentPage - 1) * pageSize,currentPage * pageSize).map((service,index) => <details key={service.id || service.name || index}>
      <summary><Activity size={13}/><span className="dashboard-service-name">{service.name || service.id}</span><span className="dashboard-status-badge"><StatusDot tone={tone(service.status)}/>{(service.status || 'unknown').replaceAll('_',' ')}</span><ChevronRight className="dashboard-service-chevron" size={12}/></summary>
      <dl><div><dt>Status</dt><dd>{(service.status || 'unknown').replaceAll('_',' ')}</dd></div>{service.port && <div><dt>Port</dt><dd>{service.port}</dd></div>}{service.id && <div><dt>Service</dt><dd>{service.id}</dd></div>}</dl>
    </details>)}</div>
    {!services.length && <p className="dashboard-empty">No service telemetry available.</p>}
    {pages > 1 && <nav className="dashboard-pagination" aria-label="Service pages">{Array.from({length:pages},(_,index) => index + 1).map(number => <button key={number} aria-label={`Page ${number}`} aria-current={currentPage === number ? 'page' : undefined} onClick={() => setPagination(prev => ({ ...prev, page: number }))}>{number}</button>)}</nav>}
    {notDeployed.length > 0 && <details className="dashboard-not-deployed">
      <summary>Not deployed ({notDeployed.length})</summary>
      <ul>{notDeployed.map((service,index) => <li key={service.id || service.name || index}><StatusDot tone="neutral"/><span className="dashboard-service-name">{service.name || service.id}</span><span className="dashboard-status-badge">not deployed</span></li>)}</ul>
    </details>}
    </>}
  </section>
}
