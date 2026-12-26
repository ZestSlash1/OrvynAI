import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { COMFORT_KEY, cleanComfort, setComfort } from '../../../lib/comfort'
import ComfortMenu, { ComfortControls } from '../ComfortControls'

const page = document.documentElement
const usual = cleanComfort({})

describe('reading comfort', () => {
  beforeEach(() => { act(() => setComfort(usual)); localStorage.clear() })

  it('applies a choice at once and remembers it', () => {
    render(<ComfortControls />)
    fireEvent.click(within(screen.getByRole('radiogroup', { name: 'Text size' })).getByRole('radio', { name: 'Large' }))
    expect(page).toHaveAttribute('data-comfort-text', 'large')
    expect(JSON.parse(localStorage.getItem(COMFORT_KEY))).toEqual({ ...usual, text: 'large' })
  })

  it('lights the whole page in the colour you choose', () => {
    render(<ComfortControls />)
    expect(page).toHaveAttribute('data-comfort-colour', 'aurora')
    fireEvent.click(within(screen.getByRole('radiogroup', { name: 'Your light' })).getByRole('radio', { name: 'Ember' }))
    expect(page).toHaveAttribute('data-comfort-colour', 'ember')
  })

  it('keeps every place that shows the choices the same', () => {
    render(<><ComfortControls /><section aria-label="other"><ComfortControls /></section></>)
    fireEvent.click(screen.getAllByRole('radio', { name: 'Soft' })[0])
    screen.getAllByRole('radio', { name: 'Soft' }).slice(1).forEach(choice => expect(choice).toBeChecked())
    expect(page).toHaveAttribute('data-comfort-light', 'soft')
  })

  it('takes over a change made in another tab', () => {
    render(<ComfortControls />)
    localStorage.setItem(COMFORT_KEY, JSON.stringify({ width: 'wide' }))
    act(() => { window.dispatchEvent(new StorageEvent('storage', { key: COMFORT_KEY })) })
    expect(screen.getByRole('radio', { name: 'Wide' })).toBeChecked()
  })

  it('ignores anything it does not know', () => {
    expect(cleanComfort({ text: 'huge', width: 'wide', extra: 1 })).toEqual({ ...usual, width: 'wide' })
    expect(cleanComfort(null)).toEqual(usual)
  })

  it('closes on Escape, returns to its button, and does not stop a running task', () => {
    const behind = vi.fn()
    window.addEventListener('keydown', event => { if (!event.defaultPrevented) behind() })
    render(<ComfortMenu />)
    const button = screen.getByRole('button', { name: 'Make it yours' })
    fireEvent.click(button)
    expect(screen.getByRole('group', { name: 'Make it yours' })).toBeVisible()
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(screen.queryByRole('group', { name: 'Make it yours' })).toBeNull()
    expect(button).toHaveFocus()
    expect(behind).not.toHaveBeenCalled()
  })
})
