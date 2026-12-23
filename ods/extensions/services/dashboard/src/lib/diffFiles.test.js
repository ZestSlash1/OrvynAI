import { describe, expect, it } from 'vitest'
import { mergeDiffFiles, parsePatchLines } from './diffFiles'

describe('changed files', () => {
  it('numbers old and new lines', () => {
    const rows = parsePatchLines('diff --git a/a.js b/a.js\nindex 1..2 100644\n--- a/a.js\n+++ b/a.js\n@@ -3,3 +3,3 @@ function a() {\n one\n-two\n+2\n three\n')
    expect(rows).toEqual([
      { type: 'hunk', text: '@@ -3,3 +3,3 @@ function a() {', oldLine: null, newLine: null },
      { type: 'context', text: 'one', oldLine: 3, newLine: 3 }, { type: 'remove', text: 'two', oldLine: 4, newLine: null },
      { type: 'add', text: '2', oldLine: null, newLine: 4 }, { type: 'context', text: 'three', oldLine: 5, newLine: 5 },
    ])
  })
  it('keeps removed SQL comments, which look like a file header', () => {
    const rows = parsePatchLines('--- a/q.sql\n+++ b/q.sql\n@@ -1,3 +1,2 @@\n--- old note\n select 1;\n-++ odd\n')
    expect(rows.slice(1).map(row => [row.type, row.text, row.oldLine])).toEqual([['remove', '-- old note', 1], ['context', 'select 1;', 2], ['remove', '++ odd', 3]])
  })
  it('prefers the git diff and fills in edits git has not reported yet', () => {
    const git = [{ path: 'a.js', status: 'M', additions: 1, deletions: 0, patch: '@@ -1,1 +1,2 @@\n a\n+b' }]
    const live = [{ file: 'a.js', kind: 'edit', before: 'x', after: 'y' }, { file: 'new.js', kind: 'write', before: '', after: 'hello' }]
    const files = mergeDiffFiles(git, live)
    expect(files.map(file => [file.path, file.status, file.source])).toEqual([['a.js', 'M', 'git'], ['new.js', 'A', 'stream']])
  })
})
