import { describe, expect, test, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import MorphingComposer from '../MorphingComposer'
import TaskForm from '../../tasks/TaskForm'
import ProjectsHub from '../../workbench/ProjectsHub'
import { attachComposerGlow } from '../../../hooks/useComposerGlow'

vi.mock('../../workbench/WorkbenchContext', () => ({ useWorkbench: () => ({ setMode: vi.fn(), setMobilePane: vi.fn(), bindContext: vi.fn() }) }))
vi.mock('../../../lib/machinesApi', async () => ({ ...await vi.importActual('../../../lib/machinesApi'), listMachines: vi.fn(async () => []), listMachineProjects: vi.fn(async () => []) }))

// The stylesheet (styles/orvyn-composer.css) reads these marks from the box itself.
function expectAwakeWhileTyping(field) {
  const box = field.closest('.orvyn-composer-card')
  expect(box.querySelector(':scope > .rim')).toBeTruthy()
  expect(box.querySelector(':scope > .caret-light')).toBeTruthy()
  expect(box.hasAttribute('data-typing')).toBe(false)
  fireEvent.input(field, { target: { value: 'a' } })
  expect(box.hasAttribute('data-typing')).toBe(true)
  fireEvent.pointerEnter(box)
  expect(box.hasAttribute('data-hover')).toBe(true)
}

describe('every box you write in answers with its light', () => {
  test('the chat', () => {
    render(<MorphingComposer composerRef={node => { if (node) attachComposerGlow(node) }}><textarea aria-label="Message" /></MorphingComposer>)
    expectAwakeWhileTyping(screen.getByLabelText('Message'))
  })

  test('a new task', () => {
    render(<TaskForm models={[]} label="Task" submitLabel="Start" placeholder="What should be done?" draft="test" onSubmit={vi.fn()} onModel={vi.fn()} />)
    expectAwakeWhileTyping(screen.getByLabelText('Task'))
  })

  test('the projects page', async () => {
    render(<ProjectsHub />)
    expectAwakeWhileTyping(await screen.findByLabelText('Ask about a project, or begin something new'))
  })
})
