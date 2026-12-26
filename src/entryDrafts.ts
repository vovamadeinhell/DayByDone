import { labels, uid, type Analysis, type Data, type Entry } from './model'

const sections = Object.keys(labels) as (keyof Analysis)[]
const filled = (line: string) => line.trim().length > 0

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
