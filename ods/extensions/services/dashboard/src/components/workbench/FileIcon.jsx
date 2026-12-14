import { FileArchive, FileCode2, FileCog, FileImage, FileJson, FileTerminal, FileText, FileType } from 'lucide-react'
import { fileExtension } from '../../lib/orvynWorkbench'

const CODE = new Set(['js', 'jsx', 'mjs', 'cjs', 'ts', 'tsx', 'py', 'swift', 'go', 'rs', 'java', 'kt', 'c', 'h', 'cc', 'cpp', 'hpp', 'cs', 'php', 'rb', 'lua', 'dart', 'vue', 'html', 'htm', 'css', 'scss', 'less', 'sql'])
const IMAGE = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'ico', 'avif', 'bmp'])
const ARCHIVE = new Set(['zip', 'gz', 'tgz', 'tar', 'xz', 'bz2', '7z', 'rar'])
const CONFIG = new Set(['yml', 'yaml', 'toml', 'ini', 'cfg', 'conf', 'env', 'lock'])
const SHELL = new Set(['sh', 'bash', 'zsh', 'ps1', 'bat'])
const FONT = new Set(['woff', 'woff2', 'ttf', 'otf'])

// Tinted per family so a glance at the tree tells file kinds apart.
export default function FileIcon({ path, size = 15 }) {
  const ext = fileExtension(path)
  const name = (String(path).split('/').pop() || '').toLowerCase()
  let Icon = FileText
  let tone = 'text'
  if (ext === 'json' || ext === 'jsonc') { Icon = FileJson; tone = 'json' }
  else if (CODE.has(ext)) { Icon = FileCode2; tone = ext.startsWith('ts') ? 'ts' : ['css', 'scss', 'less'].includes(ext) ? 'style' : ext === 'py' ? 'py' : ext === 'swift' ? 'swift' : 'code' }
  else if (IMAGE.has(ext)) { Icon = FileImage; tone = 'image' }
  else if (ARCHIVE.has(ext)) { Icon = FileArchive; tone = 'archive' }
  else if (CONFIG.has(ext) || name.startsWith('.env') || name === 'dockerfile') { Icon = FileCog; tone = 'config' }
  else if (SHELL.has(ext) || name === 'makefile') { Icon = FileTerminal; tone = 'shell' }
  else if (FONT.has(ext)) { Icon = FileType; tone = 'font' }
  return <Icon size={size} className="orvyn-file-icon" data-tone={tone} aria-hidden="true" />
}
