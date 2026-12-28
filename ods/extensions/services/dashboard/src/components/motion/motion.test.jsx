import { act, fireEvent, render, screen } from '@testing-library/react'
import DotPile, { pileHeight } from './DotPile'
import RollingNumber, { reels } from './RollingNumber'
import SlideMark from './SlideMark'
import { caretPoint, followCaret, LONGEST_MEASURED } from '../../lib/caretLight'
import { sweepTheme } from '../../lib/themeSweep'

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

describe('RollingNumber', () => {
  test('is plain text at rest, and its text is the new number from the first moment', () => {
    vi.useFakeTimers()
    const view = render(<p><RollingNumber value="12%" /></p>)
    expect(view.container.innerHTML).toBe('<p>12%</p>')
    view.rerender(<p><RollingNumber value="15%" /></p>)
    expect(view.container).toHaveTextContent(/^15%$/)
    expect([...view.container.querySelectorAll('i')].map(digit => digit.dataset.moves)).toEqual([undefined, 'true', undefined])
    act(() => vi.advanceTimersByTime(1000))
    expect(view.container.innerHTML).toBe('<p>15%</p>')
  })
  test('does not roll again when the same number comes back after loading', () => {
    const view = render(<RollingNumber value="48.2M" />)
    view.rerender(<RollingNumber value="…" />)
    expect(view.container.innerHTML).toBe('…')
    view.rerender(<RollingNumber value="48.2M" />)
    expect(view.container.innerHTML).toBe('48.2M')
  })
  test('rolls down for less, across units', () => {
    const view = render(<RollingNumber value="1.1M" />)
    view.rerender(<RollingNumber value="980K" />)
    expect(view.container.querySelector('.roll')).toHaveAttribute('data-down')
    view.rerender(<RollingNumber value="1.2M" />)
    expect(view.container.querySelector('.roll')).not.toHaveAttribute('data-down')
  })
  test('leaves names alone, and missing values empty', () => {
    const view = render(<RollingNumber value="qwen4-35b" />)
    view.rerender(<RollingNumber value="qwen4-35b-a3b-custom" />)
    expect(view.container.innerHTML).toBe('qwen4-35b-a3b-custom')
    view.rerender(<RollingNumber value={null} />)
    expect(view.container.innerHTML).toBe('')
  })
  test('lines the digits up at the right', () => {
    expect(reels('99', '100').map(({ last }) => last)).toEqual(['', '9', '9'])
    expect(reels('0', '48.2M').map(({ last }) => last)).toEqual(['', '', '', '', ''])
  })
})

describe('SlideMark', () => {
  const Group = ({ chosen }) => <div>{['a', 'b'].map(id => <button key={id} aria-pressed={id === chosen}>{id}</button>)}<SlideMark /></div>
  test('goes behind the chosen one, and hands the marking back when none is shown', () => {
    const left = { a: 3, b: 60 }
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(50)
    vi.spyOn(HTMLElement.prototype, 'offsetLeft', 'get').mockImplementation(function () { return left[this.textContent] ?? 0 })
    const view = render(<Group chosen="a" />)
    const group = view.container.firstChild, mark = group.querySelector('.slide-mark')
    expect(group).toHaveAttribute('data-slide')
    expect(mark.style.translate).toBe('3px 0px')
    view.rerender(<Group chosen="b" />)
    expect(mark.style.translate).toBe('60px 0px')
    view.rerender(<Group chosen="" />)
    expect(group).not.toHaveAttribute('data-slide')
  })
  test('is not something a screen reader or the keyboard meets', () => {
    render(<Group chosen="a" />)
    expect(screen.getAllByRole('button')).toHaveLength(2)
    expect(document.querySelector('.slide-mark')).toHaveAttribute('aria-hidden', 'true')
  })
})

describe('the lamp under your words', () => {
  const frame = () => act(() => new Promise(resolve => setTimeout(resolve, 40)))
  function box(value) {
    document.body.innerHTML = '<div><span></span><textarea></textarea></div>'
    const field = document.querySelector('textarea')
    field.value = value
    return { field, light: document.querySelector('span') }
  }
  test('is lit only while you are in the field', async () => {
    const { field, light } = box('hello')
    const stop = followCaret(light)
    field.focus()
    await frame()
    expect(light).toHaveAttribute('data-on')
    field.blur()
    await frame()
    expect(light).not.toHaveAttribute('data-on')
    stop()
  })
  test('stays off for a very long text, and stops for good', async () => {
    const { field, light } = box('x'.repeat(LONGEST_MEASURED + 1))
    const stop = followCaret(light)
    field.focus()
    await frame()
    expect(light).not.toHaveAttribute('data-on')
    stop()
    field.value = 'short'
    fireEvent.input(field)
    await frame()
    expect(light).not.toHaveAttribute('data-on')
  })
  test('leaves nothing of what you wrote behind in the page', () => {
    const { field } = box('a secret')
    caretPoint(field)
    expect(document.body.textContent).toBe('')
  })
})

describe('DotPile', () => {
  test('is highest in the middle, and higher the louder it is', () => {
    expect(pileHeight(0, 1, 0)).toBeGreaterThan(pileHeight(0.8, 1, 0))
    expect(pileHeight(0, 1, 0)).toBeGreaterThan(pileHeight(0, 0.4, 0))
  })
  test('is harmless where nothing can be drawn', () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
    const view = render(<DotPile energy={1} burst={1} />)
    view.unmount()
  })
})

describe('sweepTheme', () => {
  test('changes at once where the browser cannot sweep', () => {
    const change = vi.fn()
    sweepTheme(change, { defaultView: window })
    expect(change).toHaveBeenCalledOnce()
  })
  test('changes inside the sweep, and cleans up even when it is cut short', async () => {
    const change = vi.fn()
    const root = document.documentElement
    const cut = Promise.reject(new Error('skipped'))
    const doc = { defaultView: window, documentElement: root, startViewTransition: update => { update(); return { finished: cut, ready: cut } } }
    sweepTheme(change, doc)
    expect(change).toHaveBeenCalledOnce()
    expect(root).toHaveAttribute('data-sweep')
    await cut.catch(() => {})
    await Promise.resolve()
    expect(root).not.toHaveAttribute('data-sweep')
  })
})
