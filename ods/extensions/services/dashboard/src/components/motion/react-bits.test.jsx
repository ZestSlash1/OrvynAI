import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import LitRow, { lightFor } from './LitRow'
import ScrollEdge from './ScrollEdge'
import Working from './Working'

describe('LitRow', () => {
  it('keeps the element, its name and its contents', () => {
    render(<LitRow className="model-entry" aria-label="Qwen"><p>Ready</p></LitRow>)
    const row = screen.getByRole('article', { name: 'Qwen' })
    expect(row).toHaveClass('lit-row', 'model-entry')
    expect(row).toContainElement(screen.getByText('Ready'))
  })

  it('stays a working button, and a disabled one stays disabled', () => {
    const onClick = vi.fn()
    const { rerender } = render(<LitRow as="button" onClick={onClick}>Voice</LitRow>)
    fireEvent.click(screen.getByRole('button', { name: 'Voice' }))
    expect(onClick).toHaveBeenCalledTimes(1)
    rerender(<LitRow as="button" disabled onClick={onClick}>Voice</LitRow>)
    expect(screen.getByRole('button', { name: 'Voice' })).toBeDisabled()
  })

  it('has a light for every state a row can be in', () => {
    for (const status of [undefined, 'enabled', 'stopped', 'error', 'unhealthy', 'not_installed', 'in_progress']) {
      const { spotlightColor, intensity, borderGlow } = lightFor(status)
      expect(spotlightColor).toEqual(expect.any(String))
      expect(intensity).toBeGreaterThanOrEqual(0)
      expect(intensity).toBeLessThanOrEqual(0.2) // the words on the row stay easy to read
      expect(borderGlow).toBeLessThanOrEqual(1)
    }
  })
})

describe('ScrollEdge', () => {
  const page = (scrollTop, at) => {
    cleanup()
    const { container } = render(<div><div className="page" /><ScrollEdge of=".page" at={at} /></div>)
    const box = container.querySelector('.page')
    Object.defineProperties(box, { scrollHeight: { value: 900 }, clientHeight: { value: 300 } })
    box.scrollTop = scrollTop
    act(() => { box.dispatchEvent(new Event('scroll')) })
    return container.querySelector('.scroll-edge')
  }

  it('shows while there is more below, and nothing at the end', () => {
    expect(page(0, 'bottom').style.getPropertyValue('--gradual-blur-reveal')).toBe('1.000')
    expect(page(600, 'bottom').style.getPropertyValue('--gradual-blur-reveal')).toBe('0.000')
  })

  it('shows at the top only after scrolling, and is not read out', () => {
    expect(page(0, 'top').style.getPropertyValue('--gradual-blur-reveal')).toBe('0.000')
    const edge = page(200, 'top')
    expect(edge.style.getPropertyValue('--gradual-blur-reveal')).toBe('1.000')
    expect(edge).toHaveAttribute('aria-hidden', 'true')
  })
})

it('Working says what is being waited for', () => {
  render(<Working>Opening your library…</Working>)
  expect(screen.getByRole('status')).toHaveTextContent('Opening your library…, in progress')
})
