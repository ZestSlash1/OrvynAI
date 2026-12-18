import { describe, it, expect, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { ThemeProvider, useTheme } from '../ThemeContext'

function ThemeProbe() {
  const { colorMode, setColorMode, toggleColorMode } = useTheme()
  return (
    <div>
      <button onClick={toggleColorMode} data-testid="mode-btn">
        {colorMode}
      </button>
      <button onClick={() => setColorMode('alabaster')} data-testid="set-alabaster">
        alabaster
      </button>
      <button onClick={() => setColorMode('obsidian')} data-testid="set-obsidian">
        obsidian
      </button>
      <button onClick={() => setColorMode('invalid')} data-testid="set-invalid">
        invalid
      </button>
    </div>
  )
}

describe('ThemeContext dual polarity', () => {
  beforeEach(() => {
    localStorage.clear()
    document.documentElement.removeAttribute('data-theme')
  })

  it('defaults to obsidian and toggles cleanly to alabaster', () => {
    render(
      <ThemeProvider>
        <ThemeProbe />
      </ThemeProvider>
    )
    const btn = screen.getByTestId('mode-btn')
    expect(btn.textContent).toBe('obsidian')
    expect(document.documentElement.getAttribute('data-theme')).toBe('obsidian')

    fireEvent.click(btn)
    expect(btn.textContent).toBe('alabaster')
    expect(document.documentElement.getAttribute('data-theme')).toBe('alabaster')
    expect(localStorage.getItem('orvyn-color-mode')).toBe('alabaster')

    fireEvent.click(btn)
    expect(btn.textContent).toBe('obsidian')
    expect(document.documentElement.getAttribute('data-theme')).toBe('obsidian')
    expect(localStorage.getItem('orvyn-color-mode')).toBe('obsidian')
  })

  it('restores alabaster from localStorage and ignores invalid setColorMode values', () => {
    localStorage.setItem('orvyn-color-mode', 'alabaster')
    render(
      <ThemeProvider>
        <ThemeProbe />
      </ThemeProvider>
    )
    const btn = screen.getByTestId('mode-btn')
    expect(btn.textContent).toBe('alabaster')
    expect(document.documentElement.getAttribute('data-theme')).toBe('alabaster')

    fireEvent.click(screen.getByTestId('set-invalid'))
    expect(btn.textContent).toBe('alabaster')
    expect(localStorage.getItem('orvyn-color-mode')).toBe('alabaster')

    fireEvent.click(screen.getByTestId('set-obsidian'))
    expect(btn.textContent).toBe('obsidian')
    expect(document.documentElement.getAttribute('data-theme')).toBe('obsidian')
    expect(localStorage.getItem('orvyn-color-mode')).toBe('obsidian')

    fireEvent.click(screen.getByTestId('set-alabaster'))
    expect(btn.textContent).toBe('alabaster')
    expect(document.documentElement.getAttribute('data-theme')).toBe('alabaster')
    expect(localStorage.getItem('orvyn-color-mode')).toBe('alabaster')
  })
})