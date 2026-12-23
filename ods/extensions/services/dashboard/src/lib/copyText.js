// The Clipboard API exists only on secure pages. A dashboard opened by its
// address on the home network is not one, so fall back to a hidden field.
export async function copyText(text) {
  if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(text)
  const field = document.createElement('textarea')
  const before = document.activeElement
  field.value = text
  field.setAttribute('readonly', '')
  field.style.cssText = 'position:fixed;top:0;opacity:0'
  document.body.append(field)
  field.focus({ preventScroll: true })
  // select() alone does nothing on iPhones.
  field.setSelectionRange(0, text.length)
  const copied = document.execCommand('copy')
  field.remove()
  before?.focus?.({ preventScroll: true })
  if (!copied) throw new Error('The browser did not allow copying')
}
