import {render,cleanup} from '@testing-library/react'
import {afterEach,it,expect} from 'vitest'
import {Cpu} from 'lucide-react'
import MetalMetricIcon from './MetalMetricIcon'
afterEach(cleanup)
it('keeps the icon paths and takes the colour of the text around it', () => {
  const {container} = render(<MetalMetricIcon icon={Cpu} size={20} className="extra"/>)
  const icon = container.querySelector('svg')
  expect(icon.querySelector('path')).not.toBeNull()
  expect(icon).toHaveAttribute('stroke','currentColor')
  expect(icon).toHaveAttribute('width','20')
  expect(icon).toHaveAttribute('aria-hidden','true')
  expect(icon).toHaveClass('dashboard-metal-icon','extra')
})
it('never animates, so an idle page has nothing to repaint', () => {
  const {container} = render(<MetalMetricIcon icon={Cpu}/>)
  expect(container.querySelector('animateTransform, linearGradient')).toBeNull()
})
