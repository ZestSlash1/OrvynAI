import { colabLeft } from '../lib/chatModels'
import RollingNumber from './motion/RollingNumber'
import './colab-usage.css'

/** How much of your Colab units is left, how long that lasts, and who works after that. */
export default function ColabUsage({ models }) {
  const left = colabLeft(models.find(model => model.place === 'colab'))
  if (!left) return null
  const home = models.find(model => model.place === 'home')?.name
  return <div className="colab-usage" data-level={left.empty ? 'empty' : left.low ? 'low' : 'good'}>
    <p><b>Colab units</b><span className="tabular-nums"><RollingNumber value={left.units} /> left{left.hourly && `, ${left.hourly}`}</span></p>
    <div className="colab-usage-bar" role="meter" aria-label="Colab units left" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(left.share * 100)}
      aria-valuetext={`${left.units} units left. ${left.time}`} title={`A full bar is ${left.total} units`}><span style={{ width: `${left.share * 100}%` }} /></div>
    <small>{left.empty ? 'Used up.' : left.time && `${left.time}.`}{home && (left.empty ? ` ${home} at home does the work now.` : ` Then ${home} at home takes over.`)}</small>
  </div>
}
