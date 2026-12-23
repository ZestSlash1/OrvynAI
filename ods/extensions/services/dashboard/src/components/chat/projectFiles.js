import { createContext, useContext } from 'react'
import { resolveFileReference } from '../../lib/fileReferences'

// The open project's files, for turning file names in replies into links.
// Null in an ordinary chat.
export const ProjectFilesContext = createContext(null)

export function useFileLink(text) {
  const project = useContext(ProjectFilesContext)
  const file = project ? resolveFileReference(text, project.files, project.name) : null
  return file ? { ...file, open: () => project.open(file.path, file.line ? { line: file.line } : undefined) } : null
}
