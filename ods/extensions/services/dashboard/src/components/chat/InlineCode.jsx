import { useFileLink } from './projectFiles'

const plain = children => Array.isArray(children) ? children.join('') : typeof children === 'string' ? children : ''

// Code inside a sentence. In a project chat, a file name opens that file.
export default function InlineCode({ children }) {
  const file = useFileLink(plain(children))
  if (!file) return <code className="chat-inline-code">{children}</code>
  return <button type="button" className="chat-inline-code chat-file-link" title={`Open ${file.path}${file.line ? ` at line ${file.line}` : ''}`} onClick={file.open}>{children}</button>
}

// A Markdown link to a file of the project, which models often write.
export function FileLink({ href, children, fallback }) {
  let path = ''
  try { path = decodeURIComponent(href || '') } catch { /* Not a file name. */ }
  const file = useFileLink(path)
  return file ? <button type="button" className="chat-file-link" title={`Open ${file.path}`} onClick={file.open}>{children}</button> : fallback
}
