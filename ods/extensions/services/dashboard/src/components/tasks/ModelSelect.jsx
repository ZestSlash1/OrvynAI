// Where each model runs, so that the choice also tells what it takes.
function modelOption(model) {
  if (model.place === 'home') return `${model.name} · ${model.state === 'ready' ? 'your home machine' : 'your home machine, not running'}`
  return `${model.name} · Google Colab${model.state === 'ready' ? ', on' : ', starts when needed'}`
}

export const knownModel = (models, id) => models.some(item => item.id === id) ? id : models[0]?.id || ''

export default function ModelSelect({ models, value, onChange }) {
  return <select aria-label="Model" value={value} onChange={event => onChange(event.target.value)}>
    {models.map(item => <option key={item.id} value={item.id}>{modelOption(item)}</option>)}
  </select>
}
