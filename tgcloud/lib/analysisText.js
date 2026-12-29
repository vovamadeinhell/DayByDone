// Some providers satisfy an array-of-strings schema by serializing a whole
// object into each string. Only interpret these shapes in analysis fields.
const keys = {
  tasks: ['task', 'title', 'description'],
  achievements: ['achievement', 'title', 'description'],
  knowledge: ['description', 'knowledge', 'topic'],
  skills: ['skill', 'name'],
  difficulties: ['difficulty', 'problem', 'description'],
  solutions: ['solution', 'resolution', 'description'],
  questions: ['question', 'description'],
  next: ['step', 'action', 'task', 'title', 'description'],
}

function encoded(s) {
  return /^(?:\{|\[\s*(?:\{|"|\]|object Object\])|"\s*\{|\x60{3}(?:json)?\s*\{)/i.test(s)
}

// Confirmation promotes all remaining rows to user-owned data. Changing the
// source or cancelling a review keeps only the user's own rows and their IDs.
export function confirmDraft({ suggested, skipped, ...entry }) {
  return entry
}
export function manualDraft(draft) {
  const entry = confirmDraft(draft)
  for (const [section, indices] of Object.entries(draft.suggested ?? {})) {
    const keep = (_, i) => !indices.includes(i)
    entry[section] = draft[section].filter(keep)
    if (section === 'questions' && draft.questionIds) entry.questionIds = draft.questionIds.filter(keep)
  }
  return entry
}

// Only repair recognizable, encoded items. Keep unrelated user text verbatim.
export function restoreAnalysisText(section, text) {
  return encoded(text.trim()) ? (analysisText(section, text) ?? text) : text
}

export function analysisText(section, input) {
  if (!Object.hasOwn(keys, section)) return null
  const max = section === 'skills' ? 120 : 800
  let value = input
  for (let depth = 0; depth < 2 && typeof value === 'string'; depth++) {
    const s = value.trim()
    if (s.length > 4096) return null
    if (!encoded(s)) break
    try {
      value = JSON.parse(s.replace(/^\x60{3}(?:json)?\s*|\s*\x60{3}$/gi, ''))
    } catch {
      return null
    }
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const names = [...keys[section], 'text']
    const metadata = section === 'skills' ? ['level'] : ['status']
    if (
      Object.entries(value).some(
        ([key, v]) =>
          (!names.includes(key) && !metadata.includes(key)) || typeof v !== 'string' || v.length > 4096,
      )
    )
      return null
    if (
      section === 'tasks' &&
      value.status &&
      !/^(?:выполнен[ао]?|заверш[её]н[ао]?|сделан[ао]?|готов[ао]?|done|completed)$/i.test(value.status.trim())
    )
      return null
    const name = names.find((key) => Object.hasOwn(value, key) && value[key].trim())
    if (!name) return null
    value = value[name]
  }
  if (typeof value !== 'string') return null
  const text = value.trim()
  return text && text.length <= max && !text.includes('\u0000') && !encoded(text) ? text : null
}
