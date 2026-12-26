import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'

/** Text that a model wrote, with its lists and headings. */
export default function TaskText({ children }) {
  return <div className="task-text">
    <ReactMarkdown remarkPlugins={[remarkGfm]} skipHtml components={{ a: ({ children: label, href }) => <a href={href} target="_blank" rel="noopener noreferrer">{label}</a> }}>{children}</ReactMarkdown>
  </div>
}
