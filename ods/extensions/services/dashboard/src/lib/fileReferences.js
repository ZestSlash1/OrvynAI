// Turns file names people and models write ("src/app.js:42", "./app.js",
// "tide-table/src/app.js#L42") into a file of the open project.

const REFERENCE = /^(?:file:\/\/|\.\/)?(\/?[\w@()[\]+~.-][\w@()[\]+~./ -]*?)(?:(?::|#L)(\d{1,6})(?:(?::|-L?)(\d{1,6}))?)?$/

export function parseFileReference(text) {
  const value = String(text ?? '').trim()
  if (value.length > 260 || !/[./]/.test(value)) return null
  const match = REFERENCE.exec(value)
  if (!match || match[1].endsWith('/')) return null
  return { path: match[1], line: match[2] ? Number(match[2]) : null }
}

const IN_TEXT = /(?:file:\/\/)?\/?(?:[\w@+~.-]+\/)*[\w@+~-][\w@+~.-]*\.[A-Za-z]\w{0,9}(?::\d{1,6}(?::\d{1,6})?)?/g

// Splits free text, such as command output, into plain strings and files.
export function linkFiles(text, files, project = '') {
  const parts = []
  let from = 0
  for (const match of text.matchAll(IN_TEXT)) {
    const file = resolveFileReference(match[0], files, project)
    if (!file) continue
    if (match.index > from) parts.push(text.slice(from, match.index))
    parts.push({ text: match[0], ...file })
    from = match.index + match[0].length
  }
  if (from < text.length) parts.push(text.slice(from))
  return parts
}

// `files` are the project's paths. A name that could mean several files is
// not guessed at; the owner would land in the wrong one.
export function resolveFileReference(text, files, project = '') {
  const reference = parseFileReference(text)
  if (!reference || !files?.length) return null
  const candidates = [reference.path]
  for (const prefix of [`uploads/${project}/`, `${project}/`]) {
    if (project && reference.path.startsWith(prefix)) candidates.push(reference.path.slice(prefix.length))
  }
  for (const path of candidates) if (files.includes(path)) return { path, line: reference.line }
  if (reference.path.startsWith('/')) {
    // An error message names the file from the machine's root: the project's
    // longest matching path is the file itself, not a shorter namesake.
    const [longest] = files.filter(file => reference.path.endsWith(`/${file}`)).sort((a, b) => b.length - a.length)
    return longest ? { path: longest, line: reference.line } : null
  }
  const endings = files.filter(file => file.endsWith(`/${reference.path}`))
  return endings.length === 1 ? { path: endings[0], line: reference.line } : null
}
