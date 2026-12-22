import { expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import ODSLogo from './ODSLogo'
import mark from '../assets/ods-mark.png'

it('loads the mark as a bundled asset, never the year-cached public path', () => {
  expect(mark).toMatch(/\/assets\/ods-mark/)
  expect(mark).not.toBe('/ods-mark.png')
})

it('draws the Orvyn wordmark inline, with a decorative glyph and no image to load', () => {
  const {container} = render(<ODSLogo />)
  expect(screen.getByLabelText('Orvyn')).toHaveTextContent('Orvyn')
  expect(container.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
  expect(container.querySelector('img, canvas')).toBeNull()
})
