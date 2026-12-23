// Files opened lately in each project, newest first, kept in this browser.
const KEY = 'orvyn.recent-files.v1'
const PER_PROJECT = 12
const PROJECTS = 20

function read() {
  try { return Object.entries(JSON.parse(localStorage.getItem(KEY) || '{}')).filter(([, paths]) => Array.isArray(paths)) } catch { return [] }
}

export const recentFiles = project => read().find(([name]) => name === project)?.[1].filter(path => typeof path === 'string') || []

export function rememberFile(project, path) {
  const others = read().filter(([name]) => name !== project)
  const paths = [path, ...recentFiles(project).filter(item => item !== path)].slice(0, PER_PROJECT)
  try { localStorage.setItem(KEY, JSON.stringify(Object.fromEntries([[project, paths], ...others].slice(0, PROJECTS)))) } catch { /* Only a convenience. */ }
}
