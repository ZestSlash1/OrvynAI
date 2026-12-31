import { afterEach, expect, it } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import ODSLogo from './ODSLogo'
import mark from '../assets/orvyn-mark.svg'

afterEach(() => { cleanup() })

it('renders the OrvynAI wordmark with its accessible name', () => {
  const {container} = render(<ODSLogo />)
  expect(container.firstChild).toHaveAttribute('aria-label', 'OrvynAI')
  expect(container.firstChild.textContent).toBe('OrvynAI')
  expect(container.querySelector('svg.orvyn-mark')).toHaveAttribute('aria-hidden', 'true')
})

it('bundles the OrvynAI mark as an asset', () => {
  expect(mark).toMatch(/orvyn-mark|^data:image\/svg\+xml/)
})
