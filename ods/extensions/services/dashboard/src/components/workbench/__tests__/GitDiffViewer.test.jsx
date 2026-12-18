import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import * as machinesApi from '../../../lib/machinesApi'
import GitDiffViewer from '../GitDiffViewer'

describe('GitDiffViewer', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('renders changed files, additions/deletions counts, and unified hunk lines', async () => {
    vi.spyOn(machinesApi, 'getMachineGitDiff').mockResolvedValue({
      is_git: true,
      files: [
        {
          path: 'src/app.py',
          status: 'M',
          additions: 2,
          deletions: 1,
          patch: [
            'diff --git a/src/app.py b/src/app.py',
            '--- a/src/app.py',
            '+++ b/src/app.py',
            '@@ -1,2 +1,3 @@',
            " print('one')",
            "-print('old')",
            "+print('new')",
            "+print('extra')",
          ].join('\n'),
        },
        {
          path: 'README.md',
          status: 'U',
          additions: 1,
          deletions: 0,
          patch: '--- /dev/null\n+++ b/README.md\n@@ -0,0 +1,1 @@\n+# Hello\n',
        },
      ],
    })

    render(<GitDiffViewer machineId="homelab-2" projectId="aether" />)

    await waitFor(() => {
      expect(screen.getByRole('list', { name: /Changed files/i })).toBeTruthy()
    })
    const fileList = screen.getByRole('list', { name: /Changed files/i })
    expect(within(fileList).getByText('src/app.py')).toBeTruthy()
    expect(within(fileList).getByText('README.md')).toBeTruthy()
    expect(within(fileList).getByText('+2')).toBeTruthy()
    expect(within(fileList).getByText('âˆ’1')).toBeTruthy()
    expect(screen.getByText("print('new')")).toBeTruthy()
    expect(screen.getByText("print('old')")).toBeTruthy()

    fireEvent.click(within(fileList).getByRole('button', { name: /README\.md/i }))
    expect(screen.getByText('# Hello')).toBeTruthy()
  })

  it('merges streamed display.change patches when git diff has not picked them up', async () => {
    vi.spyOn(machinesApi, 'getMachineGitDiff').mockResolvedValue({
      is_git: true,
      files: [],
    })

    render(
      <GitDiffViewer
        machineId="homelab-2"
        projectId="aether"
        streamedChanges={[
          {
            file: 'src/streamed.js',
            kind: 'edit',
            before: 'const a = 1;',
            after: 'const a = 2;',
          },
        ]}
      />
    )

    await waitFor(() => {
      expect(screen.getByRole('list', { name: /Changed files/i })).toBeTruthy()
    })
    const fileList = screen.getByRole('list', { name: /Changed files/i })
    expect(within(fileList).getByText('src/streamed.js')).toBeTruthy()
    expect(screen.getByText('const a = 2;')).toBeTruthy()
    expect(screen.getByText('const a = 1;')).toBeTruthy()
  })

  it('renders empty state when repository has no changes', async () => {
    vi.spyOn(machinesApi, 'getMachineGitDiff').mockResolvedValue({
      is_git: true,
      files: [],
    })

    render(<GitDiffViewer machineId="zebi-sg-01" projectId="clean-repo" />)

    await waitFor(() => {
      expect(screen.getByText(/No uncommitted changes/i)).toBeTruthy()
    })
  })

  it('renders non-git state when project is not a git repository', async () => {
    vi.spyOn(machinesApi, 'getMachineGitDiff').mockResolvedValue({
      is_git: false,
      files: [],
    })

    render(<GitDiffViewer machineId="uploads" projectId="my-files" />)

    await waitFor(() => {
      expect(screen.getByText(/Not a git repository/i)).toBeTruthy()
    })
  })
})
