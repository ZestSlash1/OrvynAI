import { useMemo } from 'react'
import { languageForPath } from '../../../lib/orvynWorkbench'
import { useHighlighter } from '../../workbench/useHighlighter'

/** A whole file or a piece of code to read, with line numbers. */
export default function CodeText({ text, path = '', language = '', reading = false }) {
  const highlight = useHighlighter()
  const shown = text.replace(/\n$/, '')
  const html = useMemo(() => highlight?.(shown, language || languageForPath(path)), [highlight, shown, language, path])
  const numbers = useMemo(() => shown.split('\n').map((_, index) => index + 1).join('\n'), [shown])
  return <div className="code-text" data-reading={reading || undefined}>
    <pre className="code-text-numbers" aria-hidden="true">{numbers}</pre>
    {html === undefined ? <pre><code>{shown}</code></pre> : <pre><code dangerouslySetInnerHTML={{ __html: html }} /></pre>}
  </div>
}
