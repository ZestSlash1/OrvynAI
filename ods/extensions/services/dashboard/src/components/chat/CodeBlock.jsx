import { useContext, useEffect, useRef, useState } from 'react'
import { Check, Copy, Terminal, WrapText } from 'lucide-react'
import { copyText } from '../../lib/copyText'
import { runWorkbenchCommand } from '../../lib/orvynWorkbench'
import { ProjectFilesContext } from './projectFiles'

const NAMES = {
  js: 'JavaScript', javascript: 'JavaScript', jsx: 'JSX', ts: 'TypeScript', typescript: 'TypeScript', tsx: 'TSX', json: 'JSON',
  css: 'CSS', scss: 'SCSS', html: 'HTML', xml: 'XML', md: 'Markdown', markdown: 'Markdown', py: 'Python', python: 'Python',
  sh: 'Shell', bash: 'Shell', shell: 'Shell', zsh: 'Shell', console: 'Shell', powershell: 'PowerShell', ps1: 'PowerShell',
  yml: 'YAML', yaml: 'YAML', toml: 'TOML', ini: 'INI', sql: 'SQL', go: 'Go', rust: 'Rust', rs: 'Rust', java: 'Java', kotlin: 'Kotlin',
  c: 'C', cpp: 'C++', csharp: 'C#', cs: 'C#', php: 'PHP', ruby: 'Ruby', rb: 'Ruby', swift: 'Swift', diff: 'Diff', dockerfile: 'Dockerfile', text: 'Text', plaintext: 'Text',
}
const SHELL = new Set(['sh', 'bash', 'shell', 'zsh', 'console'])

// Code in a reply: its language, and what you usually want to do with it.
export default function CodeBlock({ children }) {
  const { className = '', children: code } = children?.props || {}
  const language = /language-([\w+#.-]+)/.exec(className)?.[1]?.toLowerCase() || ''
  const project = useContext(ProjectFilesContext)
  const body = useRef(null)
  const [copied, setCopied] = useState('')
  const [wrap, setWrap] = useState(false)

  useEffect(() => {
    if (!copied) return undefined
    const timer = setTimeout(() => setCopied(''), 2000)
    return () => clearTimeout(timer)
  }, [copied])

  const text = () => body.current.textContent.replace(/\n$/, '')
  const copy = () => copyText(text()).then(() => setCopied('Copied'), () => setCopied('Select the code to copy it'))
  // A shell example may show the prompt; the terminal has its own.
  const command = SHELL.has(language) && project && typeof code !== 'undefined'
  const runInTerminal = () => runWorkbenchCommand('terminal-command', text().replace(/^\s*[$>]\s+/, ''))

  return <figure className="chat-code" data-wrap={wrap || undefined}>
    <figcaption>
      <span>{NAMES[language] || language}</span>
      <span className="chat-code-status" role="status">{copied}</span>
      {command && <button type="button" title="Put this command in the terminal" onClick={runInTerminal}><Terminal size={13} aria-hidden="true" /><span>Terminal</span></button>}
      <button type="button" aria-pressed={wrap} aria-label="Wrap long lines" title="Wrap long lines" onClick={() => setWrap(value => !value)}><WrapText size={14} aria-hidden="true" /></button>
      <button type="button" aria-label="Copy code" title="Copy code" onClick={copy}>{copied === 'Copied' ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}</button>
    </figcaption>
    <pre ref={body} className="chat-code-body" tabIndex={0} role="region" aria-label={`${NAMES[language] || language || 'Code'} example`}><code className={className}>{code}</code></pre>
  </figure>
}
