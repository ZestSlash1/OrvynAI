// The chat models Orvyn can use: one on your own machine, one on Google Colab.

import { requestJson } from './requestJson'

const URL = '/api/chat-models'

async function request(path = '', body) {
  const answer = await requestJson(`${URL}${path}`, body)
  return { active: answer.active ?? null, chosen: answer.chosen ?? null, models: Array.isArray(answer.models) ? answer.models : [] }
}

export const readChatModels = () => request()
export const chooseChatModel = (model, gpu) => request('/use', { model, ...(gpu && { gpu }) })
export const stopColabModel = () => request('/colab/stop', {})

export const isChanging = model => model.state === 'starting' || model.state === 'stopping'

function minutes(seconds) {
  const total = Math.floor(seconds / 60)
  if (total < 1) return 'less than a minute'
  if (total < 60) return `${total} min`
  return `${Math.floor(total / 60)} h ${total % 60} min`
}

// The line under a model's name: where it runs, and what it is doing there.
export function describeModel(model) {
  if (model.place === 'home') {
    return `Your home machine · ${{ ready: 'Ready', starting: 'Loading, which takes a minute or two' }[model.state] || 'Not running'}`
  }
  const colab = `Google Colab ${model.gpu}`
  if (model.state === 'starting') return `${colab} · ${model.step || 'Starting'}${model.percent == null ? '' : `, ${model.percent}%`}`
  if (model.state === 'ready') return `${colab} · On for ${minutes(model.elapsed)}`
  if (model.state === 'stopping') return `${colab} · Turning off`
  return `Google Colab · ${model.missing?.length ? 'Sign in once in Studio first' : 'Off'}`
}

export function describeUnits(usage) {
  if (!usage) return ''
  const left = `${Math.floor(usage.available)} Colab units`
  return usage.rate > 0 ? `${left}, ${usage.rate.toFixed(1)} an hour` : left
}
