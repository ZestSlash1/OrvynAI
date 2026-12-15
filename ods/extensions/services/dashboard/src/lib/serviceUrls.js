export function appendPath(url, path = '') {
  if (!url) return null
  if (!path || path === '/') return url
  return `${url.replace(/\/+$/, '')}/${String(path).replace(/^\/+/, '')}`
}

export function dashboardHost() {
  return typeof window !== 'undefined' ? window.location.hostname : 'localhost'
}

// True when this browser reached the dashboard through the ODS machine's own
// loopback name, so host-loopback-only apps such as OpenCode are reachable.
export function isLoopbackBrowser(hostname = dashboardHost()) {
  const host = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '')
  return host === 'localhost' || host.endsWith('.localhost') || host === '::1' || /^127(\.\d{1,3}){3}$/.test(host)
}

export function fallbackServiceUrl(port, path = '') {
  return port ? appendPath(`http://${dashboardHost()}:${port}`, path) : null
}

export function serviceUrl(service, path = '') {
  if (!service) return null
  if (service.public_url) return path ? appendPath(service.public_url, path) : service.public_url
  return fallbackServiceUrl(service.external_port ?? service.external_port_default ?? service.port, path || service.ui_path)
}

function isLocalOrTailscaleHost(hostname) {
  if (!hostname) return false
  const host = String(hostname).toLowerCase().replace(/^\[|\]$/g, '')
  if (isLoopbackBrowser(host) || /^.+\.ts\.net$/.test(host)) return true
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host)
  if (!match) return false
  const octets = match.slice(1).map(Number)
  if (octets.some(n => n > 255)) return false
  const [a, b] = octets
  return (
    a === 10
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168)
    || (a === 100 && b >= 64 && b <= 127)
  )
}

export function resolveAppLink(link, location = typeof window !== 'undefined' ? window.location : undefined) {
  if (!link) return null
  if (link.public_url) return link.public_url
  const protocol = String(location?.protocol || '').toLowerCase()
  const hostname = location?.hostname || dashboardHost()
  if (protocol === 'http:' || isLocalOrTailscaleHost(hostname)) {
    if (link.url) return link.url
    const port = link.external_port ?? link.external_port_default ?? link.port
    return port ? appendPath(`http://${hostname}:${port}`, link.ui_path) : null
  }
  return null
}
