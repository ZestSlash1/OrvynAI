import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { installPressFeedback, playExit, PANEL_EXIT, pressScale, pressTarget, rippleTone, spawnRipple } from './orvynMotion'

function setMotion(reduce) {
  window.matchMedia = vi.fn(query => ({ matches: reduce && query.includes('reduce'), media: query, addEventListener() {}, removeEventListener() {} }))
}

function rect(element, box) {
  element.getBoundingClientRect = () => ({ left: box.x, top: box.y, width: box.w, height: box.h, right: box.x + box.w, bottom: box.y + box.h })
}

describe('pressTarget', () => {
  afterEach(() => { document.body.innerHTML = '' })

  test('finds the clickable control from an inner icon', () => {
    document.body.innerHTML = '<button id="b"><svg><path id="p"/></svg></button>'
    expect(pressTarget(document.getElementById('p'))).toBe(document.getElementById('b'))
  })

  test('ignores text fields, resize handles and disabled controls', () => {
    document.body.innerHTML = '<textarea id="t"></textarea><div role="separator" id="s"></div><button disabled id="d">x</button><a role="button" aria-disabled="true" id="a">y</a>'
    for (const id of ['t', 's', 'd', 'a']) expect(pressTarget(document.getElementById(id))).toBeNull()
  })

  test('presses workbench tree rows, layout radios and checkable menu items', () => {
    document.body.innerHTML = '<div role="treeitem" id="t"><span id="tn">a.ts</span></div><div role="radio" id="r"></div><div role="menuitemradio" id="m"></div>'
    expect(pressTarget(document.getElementById('tn'))).toBe(document.getElementById('t'))
    for (const id of ['r', 'm']) expect(pressTarget(document.getElementById(id))).toBe(document.getElementById(id))
  })

  test('ignores plain content', () => {
    document.body.innerHTML = '<p id="p">text</p>'
    expect(pressTarget(document.getElementById('p'))).toBeNull()
  })
})

describe('pressScale', () => {
  test('small controls shrink most, large surfaces barely move', () => {
    expect(pressScale(32, 32)).toBe(0.95)
    expect(pressScale(500, 40)).toBeCloseTo(0.99)
    expect(pressScale(0, 0)).toBe(0.95)
  })
})

describe('rippleTone', () => {
  test('light backgrounds get a dark ripple', () => {
    expect(rippleTone('rgb(230, 232, 235)')).toBe('dark')
    expect(rippleTone('rgb(20, 21, 22)')).toBe('light')
  })
  test('transparent or unknown backgrounds get a light ripple', () => {
    expect(rippleTone('rgba(255, 255, 255, 0.1)')).toBe('light')
    expect(rippleTone('transparent')).toBe('light')
  })
})

describe('spawnRipple', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => { vi.useRealTimers(); document.body.innerHTML = '' })

  test('draws a ripple over the control without touching its children, then removes it', () => {
    document.body.innerHTML = '<button id="b">Send</button>'
    const button = document.getElementById('b')
    rect(button, { x: 10, y: 20, w: 100, h: 40 })
    const layer = spawnRipple(button, 30, 30)
    expect(button.children).toHaveLength(0)
    expect(layer.parentElement).toBe(document.body)
    expect(layer.style.left).toBe('10px')
    expect(layer.style.width).toBe('100px')
    expect(layer.getAttribute('aria-hidden')).toBe('true')
    vi.advanceTimersByTime(700)
    expect(layer.isConnected).toBe(false)
  })

  test('renders inside an open dialog so the top layer does not hide it', () => {
    document.body.innerHTML = '<dialog open><button id="b">OK</button></dialog>'
    const button = document.getElementById('b')
    rect(button, { x: 0, y: 0, w: 40, h: 40 })
    expect(spawnRipple(button, 5, 5).parentElement.tagName).toBe('DIALOG')
  })

  test('skips controls with no size', () => {
    document.body.innerHTML = '<button id="b">x</button>'
    const button = document.getElementById('b')
    rect(button, { x: 0, y: 0, w: 0, h: 0 })
    expect(spawnRipple(button, 0, 0)).toBeNull()
  })
})

describe('installPressFeedback', () => {
  let uninstall
  beforeEach(() => { vi.useFakeTimers(); setMotion(false) })
  afterEach(() => { uninstall?.(); vi.useRealTimers(); document.body.innerHTML = ''; delete window.matchMedia })

  function pointerDown(target) {
    const event = new MouseEvent('pointerdown', { bubbles: true, clientX: 5, clientY: 5, button: 0 })
    target.dispatchEvent(event)
  }

  test('a press scales the control and leaves a ripple; release springs back', () => {
    document.body.innerHTML = '<button id="b">Go</button>'
    const button = document.getElementById('b')
    rect(button, { x: 0, y: 0, w: 40, h: 40 })
    const cancel = vi.fn()
    button.animate = vi.fn(() => ({ cancel }))
    uninstall = installPressFeedback(document)
    pointerDown(button)
    expect(button.animate).toHaveBeenCalledWith([{ scale: '1' }, { scale: '0.95' }], expect.objectContaining({ fill: 'forwards' }))
    expect(document.querySelector('.orvyn-ripple-layer')).not.toBeNull()
    document.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }))
    expect(cancel).toHaveBeenCalled()
    expect(button.animate).toHaveBeenCalledTimes(2)
  })

  test('reduced motion turns press feedback off', () => {
    setMotion(true)
    document.body.innerHTML = '<button id="b">Go</button>'
    const button = document.getElementById('b')
    rect(button, { x: 0, y: 0, w: 40, h: 40 })
    button.animate = vi.fn()
    uninstall = installPressFeedback(document)
    pointerDown(button)
    expect(button.animate).not.toHaveBeenCalled()
    expect(document.querySelector('.orvyn-ripple-layer')).toBeNull()
  })

  test('keyboard activation gets the same feedback from the control centre', () => {
    document.body.innerHTML = '<button id="b">Go</button>'
    const button = document.getElementById('b')
    rect(button, { x: 0, y: 0, w: 40, h: 40 })
    button.animate = vi.fn(() => ({ cancel() {} }))
    uninstall = installPressFeedback(document)
    button.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    expect(button.animate).toHaveBeenCalledTimes(1)
    const wave = document.querySelector('.orvyn-ripple-wave')
    // Centred: the wave's middle sits on the button's middle (20, 20).
    expect(parseFloat(wave.style.left) + parseFloat(wave.style.width) / 2).toBeCloseTo(20)
    expect(parseFloat(wave.style.top) + parseFloat(wave.style.height) / 2).toBeCloseTo(20)
  })

  test('uninstall stops listening', () => {
    document.body.innerHTML = '<button id="b">Go</button>'
    const button = document.getElementById('b')
    rect(button, { x: 0, y: 0, w: 40, h: 40 })
    button.animate = vi.fn(() => ({ cancel() {} }))
    installPressFeedback(document)()
    pointerDown(button)
    expect(button.animate).not.toHaveBeenCalled()
  })
})

describe('playExit', () => {
  afterEach(() => { delete window.matchMedia })

  test('returns null where elements cannot animate, so callers close at once', () => {
    expect(playExit(document.createElement('aside'), PANEL_EXIT)).toBeNull()
    expect(playExit(null, PANEL_EXIT)).toBeNull()
  })

  test('returns null under reduced motion', () => {
    setMotion(true)
    const panel = document.createElement('aside')
    panel.animate = vi.fn()
    expect(playExit(panel, PANEL_EXIT)).toBeNull()
    expect(panel.animate).not.toHaveBeenCalled()
  })

  test('plays the exit and holds its final frame until the route removes the panel', () => {
    setMotion(false)
    const panel = document.createElement('aside')
    const animation = {}
    panel.animate = vi.fn(() => animation)
    expect(playExit(panel, PANEL_EXIT)).toBe(animation)
    expect(panel.animate).toHaveBeenCalledWith(PANEL_EXIT.keyframes, expect.objectContaining({ fill: 'forwards', duration: 240 }))
  })
})
