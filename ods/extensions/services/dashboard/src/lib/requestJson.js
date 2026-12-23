// One request to Orvyn's own server. A refusal becomes an error with the server's own words.
export async function requestJson(url, body) {
  const res = await fetch(url, {
    credentials: 'same-origin',
    cache: 'no-store',
    ...(body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  })
  const answer = await res.json().catch(() => null)
  if (!res.ok) {
    const error = new Error(typeof answer?.detail === 'string' ? answer.detail : `This did not work (HTTP ${res.status}).`)
    error.status = res.status
    throw error
  }
  return answer || {}
}
