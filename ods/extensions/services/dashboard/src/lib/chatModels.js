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

const CHEAPEST_GPU = 'T4'
const LOW_HOURS = 2
const LOW_SHARE = 0.1

function duration(hours) {
  if (hours >= 10) return `${Math.round(hours)} h`
  const total = Math.round(hours * 60)
  if (total < 60) return `${total} min`
  return total % 60 ? `${Math.floor(total / 60)} h ${total % 60} min` : `${total / 60} h`
}

// What is left of the Colab units, and for how long that is enough on the GPU that runs now or would run next.
export function colabLeft(model) {
  if (!model?.usage) return null
  const { available, rate, total, rates = {} } = model.usage
  const on = model.state === 'ready' && rate > 0
  const gpu = on || rates[model.gpuChoice] ? (on ? model.gpu : model.gpuChoice) : CHEAPEST_GPU
  const hourly = on ? rate : rates[gpu]
  const hours = hourly > 0 ? available / hourly : null
  const share = total > 0 ? Math.min(1, Math.max(0, available / total)) : 0
  return {
    units: available >= 10 ? String(Math.floor(available)) : available.toFixed(1), total: Math.round(total), share, empty: Boolean(model.outOfUnits),
    low: share < LOW_SHARE || (hours != null && hours < LOW_HOURS),
    time: hours == null ? '' : on ? `About ${duration(hours)} left on this ${gpu}` : `Enough for about ${duration(hours)} on a ${gpu}`,
    hourly: on ? `${rate.toFixed(1)} an hour` : '',
  }
}

export const gpuName = id => id === 'any' ? 'Auto' : id
