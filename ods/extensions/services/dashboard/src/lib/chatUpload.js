// The upload you started from the chat. It belongs to the page and not to the
// message box, because the box makes way while Orvyn replies: the upload goes on
// then, and so do its progress and the way to stop it.
import { useSyncExternalStore } from 'react'
import { rebuildableBytes, uploadWorkspaceFiles, UploadSkippedError } from './workspaceUploader'

// Packages and build folders are worth a question from this size on: they can make an upload take hours.
const ASK_FROM_BYTES = 200 * 1024 * 1024

let state = null // { question } or { error } or the progress
let controller = null
const listeners = new Set()
const subscribe = listener => { listeners.add(listener); return () => listeners.delete(listener) }

function show(next) {
  state = next
  listeners.forEach(listener => listener())
}

export const useChatUpload = () => useSyncExternalStore(subscribe, () => state)
export const isUploading = upload => Boolean(upload && !upload.error && !upload.question)
export const cancelUpload = () => controller?.abort()
export const dismissUpload = () => show(null)
export const reportUploadError = error => show({ error })

/** Uploads what was chosen. Asks first when most of it is worth leaving out. */
export function chooseUpload(fileList, options) {
  const files = Array.from(fileList || [])
  if (!files.length) return
  const extraBytes = options.isFolder && options.includeDeps ? rebuildableBytes(files) : 0
  if (extraBytes < ASK_FROM_BYTES) { void upload(files, options); return }
  const totalBytes = files.reduce((sum, file) => sum + (file.size || 0), 0)
  show({ question: { extraBytes, totalBytes, label: files[0].webkitRelativePath.split('/')[0], answer: includeDeps => void upload(files, { ...options, includeDeps }) } })
}

// Leaving the page ends an upload, so the browser asks first.
const askBeforeLeaving = event => event.preventDefault()

async function upload(files, { onDone, ...options }) {
  const startedAt = Date.now()
  controller = new AbortController()
  window.addEventListener('beforeunload', askBeforeLeaving)
  try {
    const result = await uploadWorkspaceFiles(files, { ...options, signal: controller.signal, onProgress: progress => show({ ...progress, startedAt }) })
    show(null)
    onDone(result)
  } catch (error) {
    if (error?.name === 'AbortError') show(null)
    else reportUploadError(error instanceof UploadSkippedError ? error.message : `${state?.label ? `${state.label}: ` : ''}${error?.message || 'The upload failed.'}`)
  } finally {
    window.removeEventListener('beforeunload', askBeforeLeaving)
    controller = null
  }
}
