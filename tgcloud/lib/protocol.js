// Pure JSON contract used by both the Mini App and the server. No SDK or DOM here.
const object = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const str = (v, max = 800) => typeof v === 'string' && v.length <= max && !v.includes('\0')
const name = (v, max) => str(v, max) && !!v.trim() && !['__proto__', 'constructor', 'prototype'].includes(v)
const flag = (v) => typeof v === 'boolean'
const date = (v) =>
  str(v, 10) &&
  /^\d{4}-\d\d-\d\d$/.test(v) &&
  Number.isFinite(Date.parse(v)) &&
  new Date(v).toISOString().slice(0, 10) === v
const clock = (v) => str(v, 5) && /^([01]\d|2[0-3]):[0-5]\d$/.test(v)
const id = (v) => str(v, 100) && /^[a-zA-Z0-9_-]+$/.test(v)
const url = (v) => {
  if (!str(v, 2048) || !/^https?:\/\/[^\s/]+/i.test(v) || /\s/.test(v)) return false
  // Some V8 isolates do not provide the Web URL constructor.
  if (typeof URL === 'undefined') {
    const host = v.split('/')[2].split(/[?#]/)[0]
    return /^[\p{L}\d.-]+(?::\d{1,5})?$/u.test(host) && Number(host.split(':')[1] || 0) <= 65535
  }
  try {
    return !!new URL(v).hostname
  } catch {
    return false
  }
}
const list = (v, max, valid) => Array.isArray(v) && v.length <= max && v.every((x) => valid(x))
const fields = (v, keys) => object(v) && Object.keys(v).every((key) => keys.includes(key))
const distinct = (v, key) => new Set(v.map((x) => x[key])).size === v.length
const check = (condition) => {
  if (!condition) throw Error('INVALID_INPUT')
}
const items = [
  'tasks',
  'achievements',
  'knowledge',
  'skills',
  'difficulties',
  'solutions',
  'questions',
  'next',
]
export const skillLimit = 120
const entryFields = [
  ...items,
  'questionIds',
  'id',
  'date',
  'text',
  'project',
  'minutes',
  'mood',
  'links',
  'favorite',
  'pinned',
  'rest',
]
const draftFields = [...entryFields, 'suggested', 'skipped']
function validSuggestions(e) {
  return (
    (e.suggested === undefined ||
      (fields(e.suggested, items) &&
        Object.entries(e.suggested).every(([key, indices]) =>
          list(indices, 32, (i) => Number.isInteger(i) && i >= 0 && i < e[key].length),
        ))) &&
    (e.skipped === undefined ||
      (fields(e.skipped, items) &&
        Object.values(e.skipped).every((values) => list(values, 32, (s) => str(s)))))
  )
}
export function validEntry(e, draft = false) {
  return (
    fields(e, draft ? draftFields : entryFields) &&
    id(e.id) &&
    (draft ? str(e.date, 10) : date(e.date)) &&
    str(e.text, 16000) &&
    (draft || !!e.text.trim()) &&
    str(e.project, 150) &&
    Number.isFinite(e.minutes) &&
    (draft || (Number.isInteger(e.minutes) && e.minutes >= 0 && e.minutes <= 1440)) &&
    str(e.mood, 100) &&
    list(e.links, 12, draft ? (x) => str(x, 2048) : url) &&
    flag(e.favorite) &&
    flag(e.rest) &&
    items.every((k) =>
      list(e[k], 32, (v) => str(v, k === 'skills' ? skillLimit : 800) && (draft || !!v.trim())),
    ) &&
    (!draft || validSuggestions(e)) &&
    (e.questionIds === undefined ||
      (list(e.questionIds, 32, id) &&
        e.questionIds.length === e.questions.length &&
        new Set(e.questionIds).size === e.questionIds.length)) &&
    list(e.pinned, 32, (v) => str(v) && (draft || e.achievements.includes(v))) &&
    (draft ||
      ['achievements', 'skills', 'questions', 'next', 'pinned'].every(
        (k) => new Set(e[k]).size === e[k].length,
      ))
  )
}
const notify = ['notifications', 'morning', 'weekly', 'monthly', 'quiet']
function validProfile(p) {
  return (
    fields(p, [
      'name',
      'profession',
      'start',
      'goals',
      'ai',
      'aiProvider',
      'ideas',
      'reminder',
      'days',
      'time',
      'zone',
      'quietStart',
      'quietEnd',
      ...notify,
    ]) &&
    str(p.name, 128) &&
    str(p.profession, 120) &&
    date(p.start) &&
    flag(p.ai) &&
    [undefined, 'sber', 'cloudru'].includes(p.aiProvider) &&
    flag(p.ideas) &&
    flag(p.reminder) &&
    list(p.days, 7, (n) => Number.isInteger(n) && n > 0 && n <= 7) &&
    clock(p.time) &&
    name(p.zone, 96) &&
    /^[A-Za-z_0-9+./-]+$/.test(p.zone) &&
    notify.every((k) => p[k] === undefined || flag(p[k])) &&
    ['quietStart', 'quietEnd'].every((k) => p[k] === undefined || clock(p[k])) &&
    list(
      p.goals,
      100,
      (g) =>
        fields(g, ['id', 'title', 'done']) &&
        id(g.id) &&
        name(g.title, 200) &&
        (g.done === undefined || date(g.done)),
    ) &&
    distinct(p.goals, 'id')
  )
}
function validProject(p) {
  return (
    fields(p, ['name', 'start', 'end', 'manual', 'description', 'url']) &&
    name(p.name, 150) &&
    date(p.start) &&
    (p.end === undefined || (date(p.end) && p.start <= p.end)) &&
    (p.manual === undefined || flag(p.manual)) &&
    str(p.description, 3000) &&
    (p.url === '' || url(p.url))
  )
}
function validIssue(issue, ids) {
  return (
    fields(issue, ['status', 'solvedAt', 'solution', 'solutionEntryId', 'remind']) &&
    ['open', 'working', 'dismissed', 'solved'].includes(issue.status) &&
    (issue.solvedAt === undefined || date(issue.solvedAt)) &&
    (issue.remind === undefined || date(issue.remind)) &&
    (issue.solution === undefined || str(issue.solution, 4000)) &&
    (issue.solutionEntryId === undefined || ids.has(issue.solutionEntryId))
  )
}
const columns = [
  'projects',
  'levels',
  'issues',
  'profile',
  'drafts',
  'dismissed',
  'plan',
  'planSources',
  'onboarded',
]
// Drafts are self-contained and can have incomplete fields. They do not
// reference rows in the published journal, even when editing a saved entry.
export function validateDrafts(drafts) {
  check(
    object(drafts) &&
      Object.keys(drafts).length <= 128 &&
      Object.entries(drafts).every(([key, value]) => name(key, 120) && validEntry(value, true)),
  )
}
export function validateData(d) {
  check(fields(d, [...columns, 'entries']) && validProfile(d.profile) && flag(d.onboarded))
  check(list(d.projects, 1000, validProject) && distinct(d.projects, 'name'))
  check(list(d.entries, 10000, validEntry) && distinct(d.entries, 'id'))
  const projects = new Set(d.projects.map((p) => p.name))
  const ids = new Set(d.entries.map((e) => e.id))
  const questionIds = new Set()
  for (const e of d.entries) {
    check(!e.project || projects.has(e.project))
    for (const q of e.questions) questionIds.add(JSON.stringify([e.id, q]))
  }
  check(
    object(d.issues) && Object.entries(d.issues).every(([k, v]) => questionIds.has(k) && validIssue(v, ids)),
  )
  check(
    object(d.levels) &&
      Object.keys(d.levels).length <= 2000 &&
      Object.entries(d.levels).every(([k, v]) => name(k, 120) && str(v, 100)),
  )
  validateDrafts(d.drafts)
  check(list(d.plan, 1000, (v) => name(v, 1100)) && list(d.dismissed, 2000, (v) => name(v, 1100)))
  check(new Set(d.plan).size === d.plan.length && new Set(d.dismissed).size === d.dismissed.length)
  if (d.planSources !== undefined) {
    check(
      list(
        d.planSources,
        d.plan.length,
        (item) => fields(item, ['title', 'entryId']) && d.plan.includes(item.title) && ids.has(item.entryId),
      ) && distinct(d.planSources, 'title'),
    )
  }
  return d
}

export function validateDraftChanges(change) {
  check(fields(change, ['put', 'drop']) && list(change.drop, 128, (key) => name(key, 120)))
  validateDrafts(change.put)
  const keys = Object.keys(change.put)
  check(keys.length + change.drop.length > 0 && keys.every((key) => !change.drop.includes(key)))
  return change
}

// Sending changed entries only keeps an autosaved draft from re-uploading the diary.
export function diffData(base, data) {
  const result = {}
  for (const key of columns) if (key !== 'drafts' && base[key] !== data[key]) result[key] = data[key]
  if (base.drafts !== data.drafts) {
    const put = Object.fromEntries(Object.entries(data.drafts).filter(([k, v]) => base.drafts[k] !== v))
    const drop = Object.keys(base.drafts).filter((k) => !Object.hasOwn(data.drafts, k))
    if (Object.keys(put).length || drop.length) result.draftChanges = { put, drop }
  }
  if (base.entries !== data.entries) {
    const was = new Map(base.entries.map((e) => [e.id, e]))
    const keep = new Set(data.entries.map((e) => e.id))
    result.upsert = data.entries.filter((e) => e !== was.get(e.id))
    result.remove = base.entries.filter((e) => !keep.has(e.id)).map((e) => e.id)
  }
  return result
}
export function applyDiff(base, patch) {
  check(fields(patch, [...columns, 'upsert', 'remove', 'draftChanges']) && Object.keys(patch).length > 0)
  const { upsert = [], remove = [], draftChanges, ...rest } = patch
  if (draftChanges !== undefined) {
    check(!Object.hasOwn(rest, 'drafts'))
    const { put, drop } = validateDraftChanges(draftChanges)
    rest.drafts = { ...base.drafts, ...put }
    for (const key of drop) delete rest.drafts[key]
  }
  check(list(upsert, 100, validEntry) && distinct(upsert, 'id') && list(remove, 100, id))
  const replaced = new Set([...remove, ...upsert.map((e) => e.id)])
  const entries = [...upsert, ...base.entries.filter((e) => !replaced.has(e.id))].sort((a, b) =>
    b.date.localeCompare(a.date),
  )
  return validateData({ ...base, ...rest, entries })
}
