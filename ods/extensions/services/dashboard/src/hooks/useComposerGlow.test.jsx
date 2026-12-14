import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { fireEvent, render } from '@testing-library/react'
import { attachComposerGlow, composerGlowState, TYPING_HOLD_MS, useComposerGlow } from './useComposerGlow'

describe('composerGlowState', () => {
  test('over-limit wins, then working, then availability', () => {
    expect(composerGlowState({ over: true, working: true, available: true })).toBe('error')
    expect(composerGlowState({ over: false, working: true, available: false })).toBe('working')
    expect(composerGlowState({ over: false, working: false, available: true })).toBe('ready')
    expect(composerGlowState({ over: false, working: false, available: false })).toBe('offline')
  })
})

describe('attachComposerGlow', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => { vi.useRealTimers(); document.body.innerHTML = '' })

  function composer() {
    document.body.innerHTML = '<div id="c"><textarea></textarea></div>'
    const root = document.getElementById('c')
    root.getBoundingClientRect = () => ({ left: 100, top: 50, width: 400, height: 120 })
    return root
  }

  test('typing marks the composer until keys stop arriving', () => {
    const root = composer()
    attachComposerGlow(root)
    fireEvent.input(root.querySelector('textarea'))
    expect(root.hasAttribute('data-typing')).toBe(true)
    vi.advanceTimersByTime(TYPING_HOLD_MS - 10)
    fireEvent.input(root.querySelector('textarea'))
    vi.advanceTimersByTime(TYPING_HOLD_MS - 10)
    expect(root.hasAttribute('data-typing')).toBe(true)
    vi.advanceTimersByTime(20)
    expect(root.hasAttribute('data-typing')).toBe(false)
  })

  test('the pointer position feeds the rim highlight', () => {
    const root = composer()
    attachComposerGlow(root)
    fireEvent.pointerEnter(root, { clientX: 150, clientY: 60 })
    expect(root.hasAttribute('data-hover')).toBe(true)
    fireEvent.pointerMove(root, { clientX: 340.4, clientY: 170 })
    expect(root.style.getPropertyValue('--glow-x')).toBe('240px')
    expect(root.style.getPropertyValue('--glow-y')).toBe('120px')
    fireEvent.pointerLeave(root)
    expect(root.hasAttribute('data-hover')).toBe(false)
  })

  test('detaching clears state and stops listening', () => {
    const root = composer()
    const detach = attachComposerGlow(root)
    fireEvent.input(root.querySelector('textarea'))
    detach()
    expect(root.hasAttribute('data-typing')).toBe(false)
    fireEvent.input(root.querySelector('textarea'))
    expect(root.hasAttribute('data-typing')).toBe(false)
  })
})

describe('useComposerGlow', () => {
  function Composer({ show }) {
    const ref = useComposerGlow()
    return show ? <div data-testid="composer" ref={ref}><textarea aria-label="draft"/></div> : null
  }

  test('follows the composer node across mounts', () => {
    const { rerender, getByTestId, getByLabelText } = render(<Composer show={false}/>)
    rerender(<Composer show/>)
    fireEvent.input(getByLabelText('draft'))
    expect(getByTestId('composer').hasAttribute('data-typing')).toBe(true)
  })
})
