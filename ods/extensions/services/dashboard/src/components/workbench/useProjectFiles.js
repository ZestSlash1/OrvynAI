import { useEffect, useState } from 'react'
import { currentProjectFiles, WORKBENCH_FILES_EVENT } from '../../lib/orvynWorkbench'

// Paths of every file in the open project, as the file list last read them.
export function useProjectFiles() {
  const [files, setFiles] = useState(() => currentProjectFiles().files)
  useEffect(() => {
    const update = event => setFiles(event.detail.files)
    window.addEventListener(WORKBENCH_FILES_EVENT, update)
    return () => window.removeEventListener(WORKBENCH_FILES_EVENT, update)
  }, [])
  return files
}
