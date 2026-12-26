import { useEffect, useRef } from 'react'

// A full-screen page on a phone, or a drawer. The browser draws an open dialog above
// everything else, so its close button can never end up behind the top bar.
// Beside a drawer there is a backdrop: a press on it lands on the dialog itself.
export default function Sheet({ label, onClose, children }) {
  const dialog = useRef(null)
  useEffect(() => {
    const box = dialog.current
    box.showModal()
    return () => box.close()
  }, [])
  return <dialog ref={dialog} className="orvyn-sheet" aria-label={label} onCancel={event => { event.preventDefault(); onClose() }}
    onPointerDown={event => {
      if (event.target !== dialog.current) return
      const { left, right, top, bottom } = dialog.current.getBoundingClientRect()
      if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) onClose()
    }}>{children}</dialog>
}
