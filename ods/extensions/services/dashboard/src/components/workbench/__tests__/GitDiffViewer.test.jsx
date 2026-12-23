import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within, renderHook, act } from '@testing-library/react'
import * as machinesApi from '../../../lib/machinesApi'
import { mergeDiffFiles } from '../../../lib/diffFiles'
import GitDiffViewer from '../GitDiffViewer'
import { useGitChanges } from '../useGitChanges'

const APP = {
  path: 'src/app.py', status: 'M', additions: 2, deletions: 2,
  patch: ['diff --git a/src/app.py b/src/app.py', '--- a/src/app.py', '+++ b/src/app.py', '@@ -1,3 +1,3 @@ def main():',
    " print('one')", '-timeout = 34', '-old()', '+timeout = 40', '+brand_new_call(value)'].join('\n'),
}
const README = { path: 'README.md', status: 'U', additions: 1, deletions: 0, patch: '--- /dev/null\n+++ b/README.md\n@@ -0,0 +1,1 @@\n+# Hello\n' }
const codeLine = text => screen.getAllByText((_, node) => node.tagName === 'CODE' && node.textContent === text)[0]
const section = path => screen.getByRole('button', { name: new RegExp(`${path.split('/').pop()}.*\\+`) }).closest('li')

describe('GitDiffViewer', () => {
  afterEach(() => { vi.restoreAllMocks() })

  it('shows every changed file on one page, with counts and both versions of a line', () => {
    render(<GitDiffViewer files={[APP, README]} />)
    const list = screen.getByRole('list', { name: 'Changed files' })
    expect(within(list).getAllByRole('listitem')).toHaveLength(2)
    expect(within(section('app.py')).getByText('+2')).toBeVisible()
    expect(within(section('app.py')).getByText('−2')).toBeVisible()
    expect(codeLine("print('one')")).toBeVisible()
    expect(codeLine('timeout = 34')).toBeVisible()
    expect(codeLine('timeout = 40')).toBeVisible()
    expect(codeLine('# Hello')).toBeVisible()
    expect(screen.getAllByText('Line 1')).toHaveLength(2)
  })

  it('marks only the part of a line that changed', () => {
    render(<GitDiffViewer files={[APP]} />)
    expect(codeLine('timeout = 34').querySelector('mark')).toHaveTextContent('34')
    expect(codeLine('timeout = 40').querySelector('mark')).toHaveTextContent('40')
    expect(codeLine('brand_new_call(value)').querySelector('mark')).toBeNull()
  })

  it('folds a file and keeps it folded when the changes are read again', () => {
    const { rerender } = render(<GitDiffViewer files={[APP, README]} />)
    const toggle = within(section('app.py')).getByRole('button', { name: /app\.py.*\+2/ })
    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    rerender(<GitDiffViewer files={[{ ...APP, additions: 3 }, README]} />)
    expect(within(section('app.py')).getByRole('button', { name: /app\.py.*\+3/ })).toHaveAttribute('aria-expanded', 'false')
    expect(codeLine('# Hello')).toBeVisible()
  })

  it('starts very long files folded so the page stays quick', () => {
    const long = { ...README, path: 'yarn.lock', additions: 9000 }
    render(<GitDiffViewer files={[long, APP, README]} />)
    const expanded = (path, name) => within(section(path)).getByRole('button', { name }).getAttribute('aria-expanded')
    expect(expanded('yarn.lock', /yarn\.lock.*\+9000/)).toBe('false')
    // A long file does not fold the short ones after it.
    expect(expanded('app.py', /app\.py.*\+2/)).toBe('true')
    expect(expanded('README.md', /README\.md.*\+1/)).toBe('true')
  })

  it('opens the file at the clicked line and asks about a change', () => {
    const onOpenFile = vi.fn(), onAsk = vi.fn(), onReview = vi.fn()
    render(<GitDiffViewer files={[APP]} onOpenFile={onOpenFile} onAsk={onAsk} onReview={onReview} />)
    fireEvent.click(screen.getByRole('button', { name: '3' }))
    expect(onOpenFile).toHaveBeenLastCalledWith('src/app.py', { line: 3 })
    fireEvent.click(screen.getByRole('button', { name: 'Open src/app.py' }))
    expect(onOpenFile).toHaveBeenLastCalledWith('src/app.py', { line: 2 })
    fireEvent.click(screen.getByRole('button', { name: 'Ask Orvyn about src/app.py' }))
    expect(onAsk).toHaveBeenCalledWith(APP)
    fireEvent.click(screen.getByRole('button', { name: 'Ask Orvyn to review' }))
    expect(onReview).toHaveBeenCalledWith([APP])
  })

  it('cannot open a deleted file, and says so by leaving the action out', () => {
    render(<GitDiffViewer files={[{ ...APP, status: 'D' }]} onOpenFile={() => {}} />)
    expect(screen.queryByRole('button', { name: 'Open src/app.py' })).toBeNull()
    expect(screen.queryByRole('button', { name: '3' })).toBeNull()
  })

  it('explains an empty, a non-git and a failed state', () => {
    const { rerender } = render(<GitDiffViewer files={[]} />)
    expect(screen.getByText('No uncommitted changes')).toBeVisible()
    rerender(<GitDiffViewer files={[]} isGit={false} />)
    expect(screen.getByText('Not a git repository')).toBeVisible()
    const onRefresh = vi.fn()
    rerender(<GitDiffViewer files={[]} error="The machine did not answer." onRefresh={onRefresh} />)
    expect(screen.getByText('The machine did not answer.')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(onRefresh).toHaveBeenCalled()
  })

  it('shows edits Orvyn is making before git has reported them', () => {
    render(<GitDiffViewer files={mergeDiffFiles([], [{ file: 'src/streamed.js', kind: 'edit', before: 'const a = 1;', after: 'const a = 2;' }])} />)
    expect(section('streamed.js')).toBeTruthy()
    expect(codeLine('const a = 2;')).toBeVisible()
    expect(codeLine('const a = 1;')).toBeVisible()
  })
})

describe('useGitChanges', () => {
  afterEach(() => { vi.restoreAllMocks() })

  it('reads again on every tick and keeps the same list when nothing changed', async () => {
    const read = vi.spyOn(machinesApi, 'getMachineGitDiff').mockImplementation(async () => ({ is_git: true, files: [{ ...APP }] }))
    const { result, rerender } = renderHook(({ pulse }) => useGitChanges('workshop', 'tide', pulse), { initialProps: { pulse: 0 } })
    await waitFor(() => expect(result.current.files).toHaveLength(1))
    const before = result.current.files
    rerender({ pulse: 1 })
    await waitFor(() => expect(read).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.files).toBe(before)
    read.mockResolvedValue({ is_git: true, files: [] })
    act(() => result.current.refresh())
    await waitFor(() => expect(result.current.files).toEqual([]))
  })

  it('keeps the last list when the machine cannot be reached, and says why', async () => {
    const read = vi.spyOn(machinesApi, 'getMachineGitDiff').mockResolvedValue({ is_git: true, files: [APP] })
    const { result } = renderHook(() => useGitChanges('workshop', 'tide'))
    await waitFor(() => expect(result.current.files).toHaveLength(1))
    read.mockRejectedValue(new Error('The machine did not answer.'))
    act(() => result.current.refresh())
    await waitFor(() => expect(result.current.error).toBe('The machine did not answer.'))
    expect(result.current.files).toHaveLength(1)
  })

  it('asks nothing without a project', () => {
    const read = vi.spyOn(machinesApi, 'getMachineGitDiff')
    renderHook(() => useGitChanges(null, null))
    expect(read).not.toHaveBeenCalled()
  })
})
