import { manualDraft } from '../tgcloud/lib/analysisText.js'
import { normalize } from '../tgcloud/lib/botTime.js'
import { labels, questionId, uid, unique, type Analysis, type Data, type Draft, type Entry } from './model'

const sections = Object.keys(labels) as (keyof Analysis)[]
const filled = (line: string) => line.trim().length > 0

// Ownership is per row, not per section. A user correction promotes exactly
// that row to manual and suppresses the old wording on retries of this text.
export function editDraft(draft: Draft, fields: Partial<Entry>, removed?: number): Draft {
  if (fields.text !== undefined && fields.text !== draft.text) return { ...manualDraft(draft), ...fields }
  const next = { ...draft, ...fields }
  if (!draft.suggested) return next
  for (const section of sections) {
    const indices: number[] | undefined = draft.suggested[section]
    const values = fields[section]
    if (!indices?.length || !values) continue
    const kept: number[] = []
    const skipped = [...(draft.skipped?.[section] ?? [])]
    for (const i of indices) {
      const value: string = draft[section][i]
      if (value === undefined) continue
      // A comma-separated edit can move several skills in one operation.
      const index =
        section === 'skills' && removed === undefined
          ? values.findIndex((v, j) => !kept.includes(j) && v.trim() === value.trim())
          : removed !== undefined && removed < i
            ? i - 1
            : i
      if (i !== removed && index >= 0 && values[index]?.trim() === value.trim()) kept.push(index)
      else skipped.push(value)
    }
    next.suggested = { ...next.suggested, [section]: kept }
    if (skipped.length) next.skipped = { ...next.skipped, [section]: unique(skipped).slice(-32) }
  }
  return next
}

export function analyzeDraft(draft: Draft, result: Analysis): Draft {
  const manual = manualDraft(draft)
  const suggested: NonNullable<Draft['suggested']> = {}
  const next: Draft = { ...manual, suggested, ...(draft.skipped && { skipped: draft.skipped }) }
  for (const section of sections) {
    const existing = new Set([...manual[section], ...(draft.skipped?.[section] ?? [])].map(normalize))
    const additions = unique(result[section]).filter((value) => !existing.has(normalize(value)))
    if (!additions.length) continue
    next[section] = [...manual[section], ...additions]
    suggested[section] = additions.map((_, i) => manual[section].length + i)
    if (section === 'questions') {
      next.questionIds = [
        ...manual.questions.map((_, i) => questionId(manual, i)),
        ...additions.map(() => uid()),
      ]
    }
  }
  return next
}

// A date and generated IDs are present even in a pristine form. In contrast,
// an empty text field can be an intentional edit of an existing entry or chat draft.
export function keepDraft(key: string, entry: Entry) {
  if (key !== 'new' && key !== 'achievement' && !key.startsWith('day:') && !key.startsWith('project:'))
    return true
  return (
    filled(entry.text) ||
    filled(entry.project) ||
    filled(entry.mood) ||
    entry.minutes !== 0 ||
    entry.rest ||
    entry.favorite ||
    entry.links.some(filled) ||
    entry.pinned.some(filled) ||
    sections.some((field) => entry[field].some(filled))
  )
}

// Ignore old empty drafts in the UI without rewriting the diary on startup.
export function visibleDraft(drafts: Data['drafts'], key: string) {
  const entry = drafts[key]
  return entry && keepDraft(key, entry) ? entry : undefined
}

export function projectDraftKey(drafts: Data['drafts'], project: string) {
  const current = visibleDraft(drafts, 'new')
  if (current?.project === project) return 'new'
  const existing = Object.keys(drafts).find(
    (key) => key.startsWith('project:') && drafts[key].project === project,
  )
  // The project can be 150 characters, while draft keys are limited to 120.
  return existing ?? (current ? 'project:' + uid() : 'new')
}
