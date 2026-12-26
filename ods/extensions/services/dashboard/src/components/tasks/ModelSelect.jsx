import { describeModel } from '../../lib/chatModels'
import PanelSelect from '../PanelSelect'

export const knownModel = (models, id) => models.some(item => item.id === id) ? id : models[0]?.id || ''

/** Who does the work. Each choice also says where it runs, because that tells what it takes. */
export default function ModelSelect({ models, value, onChange }) {
  return <PanelSelect label="Model" className="task-pick is-model" value={value} onChange={onChange} options={models.map(model => ({ value: model.id, label: model.name, note: describeModel(model) }))} />
}
