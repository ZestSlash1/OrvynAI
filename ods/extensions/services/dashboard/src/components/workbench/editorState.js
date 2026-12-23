// The state of one open file: text, selection, folds and undo history. It lives
// on the file's own record (`place`), so it outlives the view that shows it.
import { Annotation, Compartment, EditorSelection, EditorState, StateEffect, StateField, Transaction } from '@codemirror/state'
import { Decoration, drawSelection, EditorView, highlightActiveLine, highlightActiveLineGutter, keymap, lineNumbers } from '@codemirror/view'
import { defaultKeymap, history, historyKeymap, indentWithTab, isolateHistory } from '@codemirror/commands'
import { bracketMatching, foldGutter, foldKeymap, HighlightStyle, indentOnInput, indentUnit, LanguageDescription, syntaxHighlighting } from '@codemirror/language'
import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete'
import { languages } from '@codemirror/language-data'
import { tags as t } from '@lezer/highlight'
import { changesBetween, indentOf } from '../../lib/editorChanges'

// Marks a change that came from outside: Orvyn, the disk or Format.
const outside = Annotation.define()

// Decorations set from outside, which then move along with the text.
function decorations(draw) {
  const set = StateEffect.define()
  const field = StateField.define({
    create: () => Decoration.none,
    update(value, transaction) {
      const next = transaction.effects.find(effect => effect.is(set))
      return next ? draw(transaction.state, next.value) : value.map(transaction.changes)
    },
    provide: self => EditorView.decorations.from(self),
  })
  return { set, field }
}
const flash = decorations((state, value) => Decoration.set((value?.lines || []).filter(line => line <= state.doc.lines)
  // Two names for one animation, so lighting the same lines again restarts it.
  .map(line => Decoration.line({ class: `orvyn-code-flash is-${value.turn}` }).range(state.doc.line(line).from)), true))
const matches = decorations((state, value) => Decoration.set((value?.starts || []).filter(start => start + value.length <= state.doc.length)
  .map((start, index) => Decoration.mark({ tagName: 'mark', class: 'orvyn-code-match', attributes: index === value.current ? { 'data-current': '' } : {} }).range(start, start + value.length))))

const color = name => `var(--orvyn-syn-${name})`
const colors = HighlightStyle.define([
  { tag: [t.keyword, t.bool, t.null, t.self, t.operatorKeyword, t.modifier], color: color('keyword') },
  { tag: [t.typeName, t.className, t.namespace, t.tagName, t.standard(t.name)], color: color('type') },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.definition(t.function(t.variableName)), t.labelName], color: color('function') },
  { tag: t.heading, color: color('function'), fontWeight: '600' },
  { tag: [t.string, t.regexp, t.escape, t.special(t.string), t.url, t.link, t.inserted], color: color('string') },
  { tag: [t.number, t.unit, t.atom, t.color], color: color('number') },
  { tag: [t.comment, t.meta, t.quote, t.processingInstruction], color: color('comment'), fontStyle: 'italic' },
  { tag: t.deleted, color: 'var(--orvyn-diff-remove-fg)' },
  { tag: t.strong, fontWeight: '700' },
  { tag: t.emphasis, fontStyle: 'italic' },
])

export function describe(state) {
  const { from, to } = state.selection.main
  const line = state.doc.lineAt(from)
  // A selection of whole lines stops just before the next one.
  const last = to > from && state.doc.lineAt(to).from === to ? to - 1 : to
  return { line: line.number, column: from - line.from + 1, endLine: state.doc.lineAt(last).number, selection: state.sliceDoc(from, to) }
}

function extensions(place, { label, readOnly, value }) {
  place.language = new Compartment()
  return [
    lineNumbers(), foldGutter({ openText: '⌄', closedText: '›' }), highlightActiveLineGutter(), highlightActiveLine(),
    history(), drawSelection(), EditorState.allowMultipleSelections.of(true), EditorState.tabSize.of(2), indentUnit.of(indentOf(value)),
    indentOnInput(), bracketMatching(), closeBrackets(), syntaxHighlighting(colors), place.language.of([]),
    flash.field, matches.field, EditorState.readOnly.of(readOnly),
    EditorView.contentAttributes.of({ 'aria-label': label, spellcheck: 'false', autocapitalize: 'off', autocorrect: 'off' }),
    // Escape, then Tab, leaves the editor.
    keymap.of([{ key: 'Mod-s', run: () => { place.on.save?.(); return true } }, ...closeBracketsKeymap, ...defaultKeymap, ...historyKeymap, ...foldKeymap, indentWithTab]),
    EditorView.updateListener.of(update => {
      if (update.docChanged || update.selectionSet) {
        Object.assign(place, { start: update.state.selection.main.from, end: update.state.selection.main.to })
        place.on.caret?.(describe(update.state))
      }
      if (update.docChanged && !update.transactions.some(transaction => transaction.annotation(outside))) place.on.change?.(update.state.doc.toString())
    }),
  ]
}

const within = (place, length) => EditorSelection.single(Math.min(place.start, length), Math.min(place.end, length))

// Brings the file up to a text that was changed elsewhere, keeping your line
// and your undo history. Only Format can be undone: Orvyn's work cannot be
// taken back by accident.
const catchUp = (state, place, value) => ({
  changes: changesBetween(state.doc.toString(), value),
  selection: within(place, value.length),
  annotations: [outside.of(true), Transaction.addToHistory.of(place.undoable === value), isolateHistory.of('full')],
})
export function showText(view, place, value) {
  const change = view.state.update(catchUp(view.state, place, value))
  // The lines on screen stay there. At the very top you see what is new.
  const inView = view.scrollDOM.scrollTop > 0 ? view.scrollSnapshot().map(change.changes) : null
  view.dispatch(change)
  if (inView) view.dispatch({ effects: inView })
}

export function openState(place, options) {
  if (!place.state) return EditorState.create({ doc: options.value, selection: within(place, options.value.length), extensions: extensions(place, options) })
  if (place.state.doc.toString() === options.value) return place.state
  const transaction = place.state.update(catchUp(place.state, place, options.value))
  place.scroll = place.scroll.map(transaction.changes)
  return transaction.state
}

export const showFlash = (view, value) => view.dispatch({ effects: flash.set.of(value) })
export function showMatches(view, value) {
  const at = value?.starts[value.current]
  view.dispatch({ effects: [matches.set.of(value), ...(at === undefined ? [] : [EditorView.scrollIntoView(EditorSelection.range(at, at + value.length), { yMargin: 60, xMargin: 40 })])] })
}

// Each language is fetched the first time a file needs it.
export async function loadLanguage(view, place, path, language) {
  const found = LanguageDescription.matchFilename(languages, path.split('/').pop()) || (language && LanguageDescription.matchLanguageName(languages, language))
  if (!found || place.languageName === found.name) return
  const support = await found.load()
  place.languageName = found.name
  // The file may have been closed, or opened in another view, meanwhile.
  if (place.view === view) view.dispatch({ effects: place.language.reconfigure(support) })
  else if (place.state) place.state = place.state.update({ effects: place.language.reconfigure(support) }).state
}
