import { useEffect, useRef } from 'react'

// A full-screen page on a phone. The browser draws an open dialog above
// everything else, so its close button can never end up behind the top bar.
export default function Sheet({ label, onClose, children }) {
  const dialog = useRef(null)
  useEffect(() => {
    const box = dialog.current
    box.showModal()
    return () => box.close()
  }, [])
  return <dialog ref={dialog} className="orvyn-sheet" aria-label={label} onCancel={event => { event.preventDefault(); onClose() }}>{children}</dialog>
}
