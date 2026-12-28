import { AlertCircle, FolderUp } from 'lucide-react'
import { cancelUpload, dismissUpload, useChatUpload } from '../lib/chatUpload'
import { formatBytes } from '../lib/workspaceUploader'
import { timeLeft } from '../lib/uploadProgress'
import RollingNumber from './motion/RollingNumber'

const count = value => Number(value || 0).toLocaleString('en-US')

/** A folder on its way to Orvyn, a question about it, or why it did not arrive. */
export default function UploadProgress() {
  const state = useChatUpload()
  if (!state) return null
  if (state.question) {
    const { label, totalBytes, extraBytes, answer } = state.question
    return <div className="composer-upload" role="group" aria-label="Before uploading">
      <FolderUp size={16} aria-hidden="true" />
      <p><strong>{formatBytes(extraBytes)} of {formatBytes(totalBytes)} in {label} are packages and build folders.</strong> <small>They can be made again from your code, so you rarely need to send them.</small></p>
      <div>
        <button type="button" onClick={dismissUpload}>Cancel</button>
        <button type="button" onClick={() => answer(true)}>Send everything</button>
        <button type="button" className="is-main" onClick={() => answer(false)}>Send only the code</button>
      </div>
    </div>
  }
  if (state.error) {
    return <div className="composer-upload" role="alert">
      <AlertCircle size={16} aria-hidden="true" />
      <p>{state.error}</p>
      <div><button type="button" aria-label="Dismiss" onClick={dismissUpload}>Close</button></div>
    </div>
  }
  const done = state.totalBytes ? Math.min(100, 100 * state.doneBytes / state.totalBytes) : 0
  const left = timeLeft(state)
  return <div className="composer-upload" role="status">
    <span className="composer-upload-fill" aria-hidden="true"><span style={{ width: `${done}%` }} /></span>
    <FolderUp size={16} aria-hidden="true" />
    <p><strong>{state.label}</strong> <small>{count(state.doneFiles)} of {count(state.totalFiles)} files · {formatBytes(state.doneBytes)} of {formatBytes(state.totalBytes)}{left && ` · ${left}`}{state.skipped > 0 && ` · ${count(state.skipped)} package and build files left out`}</small></p>
    <div><b aria-hidden="true"><RollingNumber value={`${Math.floor(done)}%`} /></b><button type="button" aria-label="Cancel upload" onClick={cancelUpload}>Cancel</button></div>
  </div>
}
