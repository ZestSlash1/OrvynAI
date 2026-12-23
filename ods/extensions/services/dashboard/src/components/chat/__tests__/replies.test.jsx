import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WORKBENCH_COMMAND_EVENT } from '../../../lib/orvynWorkbench'
import CodeBlock from '../CodeBlock'
import InlineCode, { FileLink } from '../InlineCode'
import { ProjectFilesContext } from '../projectFiles'
import QuestionRail from '../QuestionRail'

const block = (language, code) => <CodeBlock><code className={language ? `hljs language-${language}` : ''}>{code}</code></CodeBlock>
const files = ['src/server.js', 'src/tides/cache.js', 'README.md']

describe('code in a reply', () => {
  let copied
  beforeEach(() => { copied = vi.fn(async () => {}); vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { clipboard: { writeText: copied } })) })
  afterEach(() => { vi.unstubAllGlobals() })

  it('names its language and copies the code without the last line break', async () => {
    render(block('js', 'const a = 1\n'))
    expect(screen.getByText('JavaScript')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Copy code' }))
    expect(await screen.findByText('Copied')).toBeVisible()
    expect(copied).toHaveBeenCalledWith('const a = 1')
  })

  it('says what to do when copying is not allowed', async () => {
    copied.mockRejectedValue(new Error('no'))
    render(block('js', 'const a = 1'))
    fireEvent.click(screen.getByRole('button', { name: 'Copy code' }))
    expect(await screen.findByText('Select the code to copy it')).toBeVisible()
  })

  it('wraps long lines on request', () => {
    const { container } = render(block('', 'x'.repeat(400)))
    const wrap = screen.getByRole('button', { name: 'Wrap long lines' })
    fireEvent.click(wrap)
    expect(wrap).toHaveAttribute('aria-pressed', 'true')
    expect(container.querySelector('.chat-code')).toHaveAttribute('data-wrap', 'true')
  })

  it('offers a shell command to the terminal, only in a project, and without its prompt', () => {
    const seen = vi.fn()
    const listen = event => seen(event.detail)
    window.addEventListener(WORKBENCH_COMMAND_EVENT, listen)
    const { rerender } = render(block('bash', '$ npm test\n'))
    expect(screen.queryByRole('button', { name: 'Terminal' })).toBeNull()
    rerender(<ProjectFilesContext.Provider value={{ name: 'tide', files, open() {} }}>{block('bash', '$ npm test\n')}</ProjectFilesContext.Provider>)
    fireEvent.click(screen.getByRole('button', { name: 'Terminal' }))
    expect(seen).toHaveBeenCalledWith({ command: 'terminal-command', payload: 'npm test' })
    window.removeEventListener(WORKBENCH_COMMAND_EVENT, listen)
  })
})

describe('file names in a reply', () => {
  const open = vi.fn()
  const inProject = node => <ProjectFilesContext.Provider value={{ name: 'tide', files, open }}>{node}</ProjectFilesContext.Provider>

  it('open the file at the named line', () => {
    render(inProject(<InlineCode>src/tides/cache.js:12</InlineCode>))
    fireEvent.click(screen.getByRole('button', { name: 'src/tides/cache.js:12' }))
    expect(open).toHaveBeenCalledWith('src/tides/cache.js', { line: 12 })
  })
  it('stay plain text when there is no such file, or no project', () => {
    const { rerender } = render(inProject(<InlineCode>forecast()</InlineCode>))
    expect(screen.queryByRole('button')).toBeNull()
    rerender(<InlineCode>src/server.js</InlineCode>)
    expect(screen.queryByRole('button')).toBeNull()
  })
  it('work as links too, and leave other links alone', () => {
    const { rerender } = render(inProject(<FileLink href="src/server.js" fallback={<a href="src/server.js">no</a>}>the server</FileLink>))
    fireEvent.click(screen.getByRole('button', { name: 'the server' }))
    expect(open).toHaveBeenLastCalledWith('src/server.js', undefined)
    rerender(inProject(<FileLink href="%E0%A4%A" fallback={<a href="https://example.com">site</a>}>x</FileLink>))
    expect(screen.getByRole('link', { name: 'site' })).toBeVisible()
  })
})

describe('the list of questions', () => {
  const chat = count => Array.from({ length: count }, (_, i) => [{ role: 'user', content: `Question ${i}` }, { role: 'assistant', content: `Answer ${i}` }]).flat()
  function setup(messages) {
    const region = document.createElement('div')
    document.body.append(region)
    const onShow = vi.fn()
    const scroller = () => region
    return { onShow, ...render(<QuestionRail messages={messages} scroller={scroller} onShow={onShow} />) }
  }

  it('appears from the third question and leads to each of them', () => {
    const { onShow } = setup(chat(4))
    fireEvent.click(screen.getByRole('button', { name: 'Your 4 questions' }))
    const list = within(screen.getByRole('list'))
    fireEvent.click(list.getByRole('button', { name: 'Question 1' }))
    expect(onShow).toHaveBeenCalledWith(2)
    expect(screen.queryByRole('list')).toBeNull()
  })
  it('is not there in a short chat', () => {
    setup(chat(2))
    expect(screen.queryByRole('navigation', { name: 'Your questions' })).toBeNull()
  })
  it('leaves out answers given to a question from Orvyn', () => {
    const questions = [{ id: 'style', question: 'Which style?', options: ['Plain', 'Colourful'] }]
    setup([...chat(3), { role: 'assistant', content: '', questions, questionDraft: { style: 'Plain' } }, { role: 'user', content: 'Which style?\nPlain' }, { role: 'assistant', content: 'Fine' }])
    expect(screen.getByRole('button', { name: 'Your 3 questions' })).toBeVisible()
  })
  it('closes on Escape without passing it on', async () => {
    setup(chat(3))
    const marks = screen.getByRole('button', { name: 'Your 3 questions' })
    fireEvent.click(marks)
    const page = vi.fn()
    window.addEventListener('keydown', page)
    await act(async () => { fireEvent.keyDown(marks, { key: 'Escape' }) })
    window.removeEventListener('keydown', page)
    await waitFor(() => expect(screen.queryByRole('list')).toBeNull())
    expect(page).not.toHaveBeenCalled()
  })
})
