import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { dropEdit, forgetEditsInMemory, hasUnstoredEdits, keepEdit, unsavedEdit } from './unsavedEdits'

const FILE = 'workshop:tide/src/a.js'
beforeEach(() => { localStorage.clear(); forgetEditsInMemory() })
afterEach(() => { vi.restoreAllMocks() })

it('is still there after a reload, until it is saved or thrown away', () => {
  keepEdit(FILE, { content: 'mine', version: 'v1' })
  forgetEditsInMemory()
  expect(unsavedEdit(FILE)).toEqual({ content: 'mine', version: 'v1' })
  expect(unsavedEdit('workshop:tide/src/b.js')).toBeNull()
  dropEdit(FILE)
  expect(unsavedEdit(FILE)).toBeNull()
})

it('stays in memory and reports a risk when the browser cannot store it', () => {
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError') })
  keepEdit(FILE, { content: 'mine', version: 'v1' })
  expect(unsavedEdit(FILE)).toMatchObject({ content: 'mine' })
  expect(hasUnstoredEdits()).toBe(true)
  dropEdit(FILE)
  expect(hasUnstoredEdits()).toBe(false)
})

it('ignores something unreadable in the storage', () => {
  localStorage.setItem(`orvyn.unsaved-edit.v1:${FILE}`, '{half')
  expect(unsavedEdit(FILE)).toBeNull()
})
