// Tells the story of a project task: what you asked, what Orvyn said, and the work in between in a few words.
// Nothing here draws anything.

const EDITS = new Set(['edit', 'multiedit', 'write', 'patch', 'apply_patch'])
const SEARCHES = new Set(['grep', 'glob'])
const PROJECT = new Set(['', '.', '/work'])
const SHOWN_RUNS = 3 // more commands than this in a row become one line

const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`
const times = count => ['', 'once', 'twice'][count] || `${count} times`
const capital = text => text.charAt(0).toUpperCase() + text.slice(1)

// What kind of step this is: something asked, said or thought, or a look, an edit, a command, a check.
export function stepType(step) {
  if (step.kind !== 'tool') return step.kind
  if (step.tool === 'bash') return 'run'
  if (step.tool === 'todowrite') return 'todo'
  return EDITS.has(step.tool) ? 'edit' : 'look'
}

// The turns of a conversation. Each begins with something you asked. Steps keep their place in the whole.
export function turnsOf(steps) {
  const turns = []
  steps.forEach((step, index) => {
    const placed = { ...step, index }
    if (step.kind === 'ask') turns.push({ index, ask: placed, steps: [] })
    else {
      if (!turns.length) turns.push({ index, ask: null, steps: [] })
      turns.at(-1).steps.push(placed)
    }
  })
  return turns
}

// The files that these steps changed, each once, with the last step that did.
export function editedFiles(steps) {
  const files = new Map()
  for (const step of steps) {
    if (stepType(step) !== 'edit' || !step.ok || !step.target) continue
    const file = files.get(step.target) || { path: step.target, additions: 0, deletions: 0, counted: false, isNew: false, patches: [] }
    file.additions += step.additions || 0
    file.deletions += step.deletions || 0
    file.counted ||= step.additions != null
    file.isNew ||= Boolean(step.new)
    if (step.patch) file.patches.push(step.patch)
    file.index = step.index
    files.set(step.target, file)
  }
  return [...files.values()]
}

export function looksText(steps) {
  const files = new Set(steps.filter(step => step.tool === 'read' || step.tool === 'list').map(step => step.target)).size
  const searches = steps.filter(step => SEARCHES.has(step.tool)).length
  const pages = steps.filter(step => step.tool === 'webfetch').length
  const others = steps.filter(step => !['read', 'list', 'webfetch'].includes(step.tool) && !SEARCHES.has(step.tool)).length
  return capital([
    files && `read ${plural(files, 'file', 'files')}`,
    searches && `searched ${times(searches)}`,
    pages && `opened ${plural(pages, 'page', 'pages')}`,
    others && `used ${plural(others, 'tool', 'tools')}`,
  ].filter(Boolean).join(', '))
}

export function runsText(steps) {
  const failed = steps.filter(step => !step.ok).length
  return `Ran ${plural(steps.length, 'command', 'commands')}${failed ? `, ${failed} failed` : ''}`
}

// All the work of a turn in one line.
export function workText(steps) {
  const looks = steps.filter(step => stepType(step) === 'look')
  const files = editedFiles(steps).length
  const runs = steps.filter(step => stepType(step) === 'run').length
  return capital([
    looks.length && looksText(looks).replace(/^./, first => first.toLowerCase()),
    files && `changed ${plural(files, 'file', 'files')}`,
    runs && `ran ${plural(runs, 'command', 'commands')}`,
  ].filter(Boolean).join(', '))
}

export function duration(seconds) {
  const total = Math.max(0, Math.round(seconds))
  if (total < 60) return `${total} s`
  if (total < 3600) return `${Math.round(total / 60)} min`
  const minutes = Math.round(total % 3600 / 60)
  return `${Math.floor(total / 3600)} h${minutes ? ` ${minutes} min` : ''}`
}
export const turnSeconds = turn => (turn.steps.at(-1)?.at ?? 0) - (turn.ask?.at ?? turn.steps[0]?.at ?? 0)

const VERBS = {
  read: 'Read', edit: 'Edited', multiedit: 'Edited', write: 'Wrote', patch: 'Edited', apply_patch: 'Edited', bash: 'Ran', grep: 'Searched for', glob: 'Looked for',
  list: 'Listed', webfetch: 'Opened', todowrite: 'Updated its list,', task: 'Asked a helper', skill: 'Used',
}

// One step in words: what was done, and to what. Names of files and commands are code.
export function describeStep(step) {
  if (step.kind === 'check') return { verb: step.early ? 'Checked before starting:' : 'Checked:', what: step.name, code: false }
  if (step.kind === 'think') return { verb: 'Thought', what: step.seconds >= 1 ? `for ${duration(step.seconds)}` : '', code: false }
  if (step.kind !== 'tool') return { verb: step.kind === 'problem' ? 'Ran into a problem' : 'Said something', what: '', code: false }
  const what = step.target.split('\n')[0]
  if (PROJECT.has(what) && stepType(step) === 'look') return { verb: 'Looked around in the project', what: '', code: false }
  return { verb: VERBS[step.tool] || capital(step.tool || 'did something'), what, code: step.tool !== 'todowrite' }
}

// What Orvyn's checks said, as the results of a task look.
export const checkResults = steps => steps.map(step => ({
  name: step.name, command: step.target, output: step.output || '', now: step.ok ? 'passed' : 'failed', before: step.ok || step.broke || step.early ? '' : 'failed',
}))

// Whether Orvyn's checks saw the work as it is now. A turn that is cut off, or goes on, has work that they did not see.
export function isChecked(steps) {
  const work = steps.findLastIndex(step => ['edit', 'run'].includes(stepType(step)))
  return steps.findLastIndex(step => step.kind === 'check' && !step.early) >= work
}

const JOINED = new Set(['look', 'edit', 'run', 'check'])
const LEFT_OUT = { normal: new Set(['think', 'todo']), verbose: new Set() }

/**
 * What to show for a turn, as blocks of steps that belong together.
 *   focus    one line for all the work, and the last thing that was said
 *   normal   everything that was said, with the work in between in a few words
 *   verbose  every step by itself
 */
export function tellTurn(turn, view) {
  if (view === 'focus') return focused(turn)
  const blocks = []
  for (const step of turn.steps) {
    const type = stepType(step)
    if (LEFT_OUT[view].has(type)) continue
    const last = blocks.at(-1)
    if (view !== 'verbose' && JOINED.has(type) && last?.type === type && last.steps[0].early === step.early) last.steps.push(step)
    else blocks.push({ type, steps: [step] })
  }
  return view === 'verbose' ? blocks : blocks.filter(isNews)
}

// An edit that did not work is tried again by the model and changed nothing. Checks that pass before the work are as it should be.
function isNews({ type, steps }) {
  if (type === 'edit') return editedFiles(steps).length > 0
  return type !== 'check' || !steps[0].early || steps.some(step => !step.ok)
}

function focused(turn) {
  const work = turn.steps.filter(step => ['look', 'edit', 'run'].includes(stepType(step)))
  const checks = turn.steps.filter(step => step.kind === 'check' && !step.early)
  const said = turn.steps.findLast(step => step.kind === 'say')
  const others = turn.steps.filter(step => step.kind === 'problem' || step.kind === 'switch')
  return [
    work.length && { type: 'work', steps: work },
    ...others.map(step => ({ type: step.kind, steps: [step] })),
    said && { type: 'say', steps: [said] },
    checks.length && { type: 'check', steps: lastOfEach(checks) },
  ].filter(Boolean)
}

// Checks run again after a repair. Only how each one ended counts.
export function lastOfEach(checks) {
  return [...new Map(checks.map(step => [step.target, step])).values()]
}

export const isLongRun = block => block.type === 'run' && block.steps.length > SHOWN_RUNS

// The steps that the screen beside the conversation can show, as marks on one line: how large each one was, and how it went.
const HEIGHT = { think: 0.2, todo: 0.2, look: 0.34, check: 0.5, run: 0.6 }
const BIGGEST = Math.log2(400) // lines. An edit of this size has the tallest mark

export function workMarks(steps) {
  const marks = []
  let starts = false
  steps.forEach((step, index) => {
    const type = stepType(step)
    if (type === 'ask' || type === 'part') { starts = marks.length > 0; return }
    if (!['look', 'edit', 'run', 'check', 'think', 'todo'].includes(type)) return
    const lines = (step.additions || 0) + (step.deletions || 0)
    const height = type === 'edit' ? 0.5 + 0.5 * Math.min(1, Math.log2(1 + lines) / BIGGEST) : HEIGHT[type]
    marks.push({ index, type, height, bad: step.ok === false && (type !== 'check' || Boolean(step.broke)), starts })
    starts = false
  })
  return marks
}
