import { act, screen } from '@testing-library/react'
import { EditorView } from '@codemirror/view'
import { redo, undo } from '@codemirror/commands'
import '../components/workbench/highlight' // Loaded up front: no test ends while the colours are still loading.

// jsdom has no layout; the editor only asks for the size of an empty range.
globalThis.Range.prototype.getClientRects ??= () => []
globalThis.Range.prototype.getBoundingClientRect ??= () => new globalThis.DOMRect()

// The code editor for one file, as someone at the keyboard would use it.
export async function codeEditor(path) {
  const element = await screen.findByRole('textbox', { name: `Editing ${path}` })
  const view = EditorView.findFromDOM(element)
  return {
    element, view,
    get value() { return view.state.doc.toString() },
    get selection() { const { from, to } = view.state.selection.main; return [from, to] },
    get line() { return view.state.doc.lineAt(view.state.selection.main.from).text },
    focus() { act(() => element.focus()) },
    select(anchor, head = anchor) { act(() => { element.focus(); view.dispatch({ selection: { anchor, head } }) }) },
    type(text) { act(() => view.dispatch(view.state.replaceSelection(text), { userEvent: 'input.type' })) },
    replace(text) { act(() => view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } })) },
    undo() { act(() => { undo(view) }) },
    redo() { act(() => { redo(view) }) },
  }
}
