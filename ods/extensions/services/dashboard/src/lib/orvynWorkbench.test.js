import {
  changedPaths, diffStats, filterTree, flattenTree, formatBytes, formatDocument, languageForPath,
  lineDiff, parentFolders, storedWorkbenchMode, storeWorkbenchMode, versionMap, DIFF_LINE_LIMIT,
} from './orvynWorkbench'
import { planUpload } from './workspaceUploader'

const tree = [
  { name: 'src', path: 'src', type: 'dir', children: [
    { name: 'lib', path: 'src/lib', type: 'dir', children: [
      { name: 'api.ts', path: 'src/lib/api.ts', type: 'file', version: '1-10' },
    ] },
    { name: 'App.tsx', path: 'src/App.tsx', type: 'file', version: '2-20' },
  ] },
  { name: 'README.md', path: 'README.md', type: 'file', version: '3-30' },
]

beforeEach(() => localStorage.clear())

test('maps file names to highlight languages, including extensionless names', () => {
  expect(languageForPath('src/App.tsx')).toBe('typescript')
  expect(languageForPath('ios/app.swift')).toBe('swift')
  expect(languageForPath('Dockerfile.dev')).toBe('dockerfile')
  expect(languageForPath('.env.local')).toBe('bash')
  expect(languageForPath('notes.unknownext')).toBe('')
})

test('flattens a project tree and detects new and changed files between snapshots', () => {
  expect(flattenTree(tree).map(node => node.path)).toEqual(['src/lib/api.ts', 'src/App.tsx', 'README.md'])
  const before = versionMap(tree)
  const after = new Map(before)
  after.set('src/App.tsx', '9-21')
  after.set('src/lib/format.ts', '9-5')
  expect(changedPaths(before, after)).toEqual(['src/App.tsx', 'src/lib/format.ts'])
  expect(changedPaths(before, new Map(before))).toEqual([])
})

test('lists the folders that must open to reveal a file', () => {
  expect(parentFolders('src/lib/api.ts')).toEqual(['src', 'src/lib'])
  expect(parentFolders('README.md')).toEqual([])
})

test('filters the tree by path and keeps the folders leading to a match', () => {
  expect(filterTree(tree, '')).toBe(tree)
  const result = filterTree(tree, 'api')
  expect(result).toHaveLength(1)
  expect(result[0].children.map(node => node.path)).toEqual(['src/lib'])
  expect(result[0].children[0].children.map(node => node.path)).toEqual(['src/lib/api.ts'])
})

test('formats JSON and trims trailing whitespace without touching other content', () => {
  expect(formatDocument('{"a":1,"b":[2]}', 'package.json')).toBe('{\n  "a": 1,\n  "b": [\n    2\n  ]\n}\n')
  expect(formatDocument('const a = 1;  \n\tif (a) {}\t\n\n\n', 'x.js')).toBe('const a = 1;\n\tif (a) {}\n')
  expect(() => formatDocument('{broken', 'x.json')).toThrow(SyntaxError)
})

test('diffs lines with stable numbering on both sides', () => {
  const rows = lineDiff('a\nb\nc\nd', 'a\nB\nc\nd\ne')
  expect(rows.map(row => `${row.type}:${row.text}`)).toEqual(['same:a', 'add:B', 'remove:b', 'same:c', 'same:d', 'add:e'])
  expect(rows.find(row => row.text === 'c')).toMatchObject({ left: 3, right: 3 })
  expect(diffStats(rows)).toEqual({ added: 2, removed: 1 })
  expect(diffStats(lineDiff('same', 'same'))).toEqual({ added: 0, removed: 0 })
})

test('refuses to diff documents above the browser line limit', () => {
  const big = Array.from({ length: DIFF_LINE_LIMIT + 1 }, (_, index) => `line ${index}`).join('\n')
  expect(lineDiff(big, 'x')).toBeNull()
})

test('formats byte sizes compactly', () => {
  expect(formatBytes(0)).toBe('0 B')
  expect(formatBytes(512)).toBe('512 B')
  expect(formatBytes(1536)).toBe('1.5 KB')
  expect(formatBytes(5 * 1024 * 1024)).toBe('5.0 MB')
})

test('restores chat-only but never code-only, so the chat is always beside the code on load', () => {
  expect(storedWorkbenchMode()).toBe('split')
  storeWorkbenchMode('chat')
  expect(storedWorkbenchMode()).toBe('chat')
  storeWorkbenchMode('code')
  expect(storedWorkbenchMode()).toBe('split')
  localStorage.setItem('orvyn.workbench-mode.v1', 'sideways')
  expect(storedWorkbenchMode()).toBe('split')
})

function fakeFile(name, size, webkitRelativePath = '') {
  return { name, size, webkitRelativePath }
}

test('plans a folder upload: skips dependencies, packs small files and streams large ones', () => {
  const files = [
    fakeFile('index.ts', 100, 'app/src/index.ts'),
    fakeFile('react.js', 100, 'app/node_modules/react/react.js'),
    fakeFile('video.mp4', 8 * 1024 * 1024, 'app/media/video.mp4'),
  ]
  const plan = planUpload(files, { isFolder: true, activeProject: '', includeDeps: false })
  expect(plan.skipped).toBe(1)
  expect(plan.rootFolder).toBe('app')
  expect(plan.smallEntries.map(entry => entry.relPath)).toEqual(['app/src/index.ts'])
  expect(plan.largeEntries.map(entry => entry.relPath)).toEqual(['app/media/video.mp4'])
  expect(planUpload(files, { isFolder: true, activeProject: '', includeDeps: true }).skipped).toBe(0)
})

test('plans loose files into the active project but leaves archives at the root', () => {
  const plan = planUpload([fakeFile('notes.md', 10), fakeFile('site.zip', 10)], { isFolder: false, activeProject: 'demo', includeDeps: false })
  expect(plan.smallEntries.map(entry => entry.relPath)).toEqual(['demo/notes.md'])
  expect(plan.largeEntries.map(entry => entry.relPath)).toEqual(['site.zip'])
  expect(plan.rootFolder).toBeNull()
})
