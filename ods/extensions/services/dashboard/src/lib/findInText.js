// Every place `query` appears in `text`, ignoring capitals.
const MAX_MATCHES = 5000

export function findInText(text, query) {
  if (!query) return []
  const haystack = text.toLowerCase()
  const needle = query.toLowerCase()
  const starts = []
  for (let at = haystack.indexOf(needle); at !== -1 && starts.length < MAX_MATCHES; at = haystack.indexOf(needle, at + needle.length)) starts.push(at)
  return starts
}
