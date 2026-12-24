// Workspace upload engine shared by the composer's project picker and the
// workbench explorer. Small files travel in gzipped TAR batches
// (POST /api/pixel/workspace/upload-batch); large files and archives stream in
// 32 MB chunks (POST /api/pixel/workspace/upload) and archives auto-extract.
import { formatBytes } from './orvynWorkbench'

const CHUNK_SIZE = 32 * 1024 * 1024 // 32 MB chunks for huge files
const SMALL_FILE_MAX = 4 * 1024 * 1024 // Files <= 4 MB get bundled into gzipped TAR batches
const BATCH_MAX_BYTES = 24 * 1024 * 1024 // 24 MB uncompressed per TAR batch (~3-5 MB gzipped)
const BATCH_MAX_FILES = 400
const PARALLEL_LARGE = 3

const IGNORED_SEGMENTS = new Set([
  'node_modules', '.next', 'dist', 'build', 'out', '.turbo', '.cache',
  '__pycache__', '.venv', 'venv', '.git', '.svn', '.hg', '.DS_Store',
  'coverage', '.pytest_cache', '.mypy_cache', 'target', 'bin', 'obj',
])

function shouldSkipPath(relPath) {
  const parts = String(relPath || '').replace(/\\/g, '/').split('/')
  return parts.some(p => IGNORED_SEGMENTS.has(p))
}

/** How much of a folder is packages and build output, which its owner can make again. */
export const rebuildableBytes = files => files.reduce((sum, file) => sum + (shouldSkipPath(file.webkitRelativePath) ? file.size || 0 : 0), 0)

// Minimal POSIX ustar TAR builder (supports long paths via PAX/ustar prefix)
function buildTarHeader(name, size) {
  const enc = new TextEncoder()
  const header = new Uint8Array(512)
  const writeStr = (offset, str, maxLen) => {
    const bytes = enc.encode(str)
    header.set(bytes.subarray(0, maxLen), offset)
  }
  let fileName = name
  let prefix = ''
  if (enc.encode(name).length > 100) {
    const slash = name.lastIndexOf('/')
    if (slash > 0 && enc.encode(name.slice(slash + 1)).length <= 100 && enc.encode(name.slice(0, slash)).length <= 155) {
      prefix = name.slice(0, slash)
      fileName = name.slice(slash + 1)
    }
  }
  writeStr(0, fileName, 100)
  writeStr(100, '0000664\0', 8)
  writeStr(108, '0000000\0', 8)
  writeStr(116, '0000000\0', 8)
  writeStr(124, size.toString(8).padStart(11, '0') + '\0', 12)
  writeStr(136, Math.floor(Date.now() / 1000).toString(8).padStart(11, '0') + '\0', 12)
  header.fill(0x20, 148, 156) // checksum spaces
  header[156] = 0x30 // '0' regular file
  writeStr(257, 'ustar\0', 6)
  writeStr(263, '00', 2)
  if (prefix) writeStr(345, prefix, 155)
  let sum = 0
  for (let i = 0; i < 512; i++) sum += header[i]
  writeStr(148, sum.toString(8).padStart(6, '0') + '\0 ', 8)
  return header
}

async function packTarGz(entries) {
  const parts = []
  for (const {file, relPath} of entries) {
    // Skip paths > 255 bytes in ustar by falling back to single-file upload if needed
    const buf = new Uint8Array(await file.arrayBuffer())
    parts.push(buildTarHeader(relPath, buf.byteLength))
    parts.push(buf)
    const pad = (512 - (buf.byteLength % 512)) % 512
    if (pad) parts.push(new Uint8Array(pad))
  }
  parts.push(new Uint8Array(1024)) // EOF blocks
  const tarBlob = new Blob(parts)
  if (typeof globalThis.CompressionStream === 'function') {
    const compressed = tarBlob.stream().pipeThrough(new globalThis.CompressionStream('gzip'))
    return await new globalThis.Response(compressed).blob()
  }
  return tarBlob
}

export class UploadSkippedError extends Error {
  constructor(total) {
    super(`All ${total} files were in ignored build/dependency folders. Enable "Include node_modules" to upload them.`)
    this.name = 'UploadSkippedError'
  }
}

async function responseDetail(res, fallback) {
  let detail = fallback
  try { const payload = await res.json(); if (payload?.detail) detail = String(payload.detail) } catch { /* Non-JSON error body. */ }
  return detail
}

async function uploadSingleFile(file, relPath, signal, onBytes) {
  const fileSize = file.size || 0
  const totalChunks = Math.max(1, Math.ceil(fileSize / CHUNK_SIZE))
  let lastResp = null
  for (let idx = 0; idx < totalChunks; idx += 1) {
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError')
    const start = idx * CHUNK_SIZE
    const end = Math.min(fileSize, start + CHUNK_SIZE)
    const slice = fileSize === 0 ? new Blob([]) : file.slice(start, end)
    const isFinal = idx === totalChunks - 1
    const res = await fetch('/api/pixel/workspace/upload', {
      method: 'POST',
      signal,
      headers: {
        'Content-Type': 'application/octet-stream',
        'X-Upload-Path': encodeURIComponent(relPath),
        'X-Upload-Offset': String(start),
        'X-Upload-Final': isFinal ? '1' : '0',
        'X-Upload-Extract': '1',
      },
      body: slice,
    })
    if (!res.ok) throw new Error(await responseDetail(res, `Upload failed (HTTP ${res.status})`))
    lastResp = await res.json()
    onBytes(end - start)
  }
  return lastResp
}

// Plan which files go where. Pure: same inputs give the same plan.
export function planUpload(rawFiles, { isFolder, activeProject, includeDeps }) {
  let skipped = 0
  const files = isFolder && !includeDeps
    ? rawFiles.filter(f => {
        const skip = shouldSkipPath(f.webkitRelativePath || f.name)
        if (skip) skipped += 1
        return !skip
      })
    : rawFiles
  const enc = new TextEncoder()
  const smallEntries = []
  const largeEntries = []
  for (const file of files) {
    let relPath = (isFolder && file.webkitRelativePath) ? file.webkitRelativePath : file.name
    const lower = file.name.toLowerCase()
    const isArchive = ['.zip', '.tar.gz', '.tgz', '.tar.bz2', '.tar.xz', '.tar'].some(s => lower.endsWith(s))
    if (!isFolder && activeProject && !isArchive) relPath = `${activeProject}/${file.name}`
    const slash = relPath.lastIndexOf('/')
    const ustarSafe = enc.encode(relPath).length <= 100 || (slash > 0 && enc.encode(relPath.slice(slash + 1)).length <= 100 && enc.encode(relPath.slice(0, slash)).length <= 155)
    if (!isArchive && (file.size || 0) <= SMALL_FILE_MAX && ustarSafe) smallEntries.push({ file, relPath })
    else largeEntries.push({ file, relPath })
  }
  const rootFolder = isFolder && files.length ? (files[0].webkitRelativePath || files[0].name).split('/')[0] : null
  return { files, skipped, smallEntries, largeEntries, rootFolder }
}

// Upload a FileList. onProgress receives {doneFiles, totalFiles, doneBytes, totalBytes, skipped, label}.
// Resolves to a summary including the project that should become active.
export async function uploadWorkspaceFiles(fileList, { isFolder, activeProject = '', includeDeps = false, signal, onProgress = () => {} }) {
  const rawFiles = Array.from(fileList || [])
  if (!rawFiles.length) return null
  const plan = planUpload(rawFiles, { isFolder, activeProject, includeDeps })
  if (!plan.files.length) throw new UploadSkippedError(rawFiles.length)
  const { files, skipped, smallEntries, largeEntries, rootFolder } = plan
  const totalBytes = files.reduce((sum, f) => sum + (f.size || 0), 0)
  const progress = {
    doneFiles: 0, totalFiles: files.length, doneBytes: 0, totalBytes, skipped,
    label: rootFolder || (files.length === 1 ? files[0].name : `${files.length} files`),
  }
  const report = () => onProgress({ ...progress })
  report()

  let idx = 0
  while (idx < smallEntries.length) {
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError')
    const batch = []
    let batchBytes = 0
    while (idx < smallEntries.length && batch.length < BATCH_MAX_FILES && (batchBytes === 0 || batchBytes + (smallEntries[idx].file.size || 0) <= BATCH_MAX_BYTES)) {
      batch.push(smallEntries[idx])
      batchBytes += (smallEntries[idx].file.size || 0)
      idx += 1
    }
    const tarGz = await packTarGz(batch)
    const res = await fetch('/api/pixel/workspace/upload-batch', {
      method: 'POST', signal, headers: { 'Content-Type': 'application/gzip' }, body: tarGz,
    })
    if (!res.ok) throw new Error(await responseDetail(res, `Batch upload failed (HTTP ${res.status})`))
    progress.doneFiles += batch.length
    progress.doneBytes += batchBytes
    report()
  }

  const extractedDirs = []
  let extractedFileTotal = 0
  let cursor = 0
  const largeWorker = async () => {
    while (cursor < largeEntries.length) {
      if (signal.aborted) throw new DOMException('Aborted', 'AbortError')
      const { file, relPath } = largeEntries[cursor++]
      const resp = await uploadSingleFile(file, relPath, signal, delta => { progress.doneBytes += delta; report() })
      if (resp?.extracted && resp?.extracted_dir) {
        extractedDirs.push(resp.extracted_dir)
        extractedFileTotal += Number(resp.extracted_files || 0)
      }
      progress.doneFiles += 1
      report()
    }
  }
  if (largeEntries.length > 0) {
    await Promise.all(Array.from({ length: Math.min(PARALLEL_LARGE, largeEntries.length) }, () => largeWorker()))
  }

  let selectedName = activeProject
  if (rootFolder) selectedName = rootFolder
  else if (extractedDirs.length > 0) selectedName = extractedDirs[0].replace(/^uploads\//, '').split('/')[0]

  const skipNote = skipped > 0 ? ` (skipped ${skipped} deps/build files)` : ''
  let composerNote = ''
  if (rootFolder) {
    composerNote = `I added the project folder \`uploads/${rootFolder}\` (${progress.doneFiles} files, ${formatBytes(totalBytes)}${skipNote}). Inspect the codebase and let me know when you're ready.`
  } else if (extractedDirs.length > 0) {
    composerNote = `I uploaded and extracted \`${extractedDirs[0]}\` (${extractedFileTotal} files, ${formatBytes(totalBytes)}). Inspect the codebase and let me know when you're ready.`
  }
  return { selectedName, composerNote, doneFiles: progress.doneFiles, totalBytes, skipped }
}

export { formatBytes }
