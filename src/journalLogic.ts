import { z } from 'zod'
import { confirmDraft, manualDraft, restoreAnalysisText } from '../tgcloud/lib/analysisText.js'
import { normalize as skillKey } from '../tgcloud/lib/botTime.js'
import { skillLimit } from '../tgcloud/lib/protocol.js'
import { identifyQuestions } from './journalQuestions'
import { labels, questionId, today, unique, type Analysis, type Entry, type Project } from './model'

export const sections = Object.keys(labels) as (keyof Analysis)[]
export const allowedLink = z.url({ protocol: /^https?$/i })
export const entryDate = z.iso.date().refine((date) => date <= today() && date >= '0001-01-01')
const matchKey = (s: string) => s.toLowerCase().replaceAll('ё', 'е').replace(/\s+/g, ' ').trim()
const taskKey = (s: string) => matchKey(s).replace(/[.!?]+$/, '')

// Work on the editor copy. Never rewrite saved entries on load.
export function repairAnalysis(entry: Entry): Entry {
  const result = { ...entry }
  for (const section of sections) {
    const items = entry[section].map((value) => restoreAnalysisText(section, value))
    if (items.some((value, index) => value !== entry[section][index]))
      result[section] = section === 'questions' ? items : [...new Set(items)]
  }
  if (result.achievements !== entry.achievements) {
    result.pinned = [...new Set(entry.pinned.map((value) => restoreAnalysisText('achievements', value)))]
  }
  return result
}

export { skillLimit }
export function skillError(skills: string[]) {
  const index = skills.findIndex((s) => s.trim().length > skillLimit)
  if (index !== -1)
    return `Навык №${index + 1} содержит ${skills[index].trim().length} знаков. Сократи до ${skillLimit}.`
  if (skills.length > 32) return 'В одной записи можно указать до 32 навыков.'
}

export function validateDraft(draft: Entry) {
  if (!draft.text.trim()) return 'Расскажи хотя бы в двух словах, как прошёл день.'
  if (!entryDate.safeParse(draft.date).success) return 'Укажи сегодняшнюю или прошедшую дату.'
  if (!Number.isInteger(draft.minutes) || draft.minutes < 0 || draft.minutes > 1440)
    return 'Укажи время в целых минутах, не больше 1440.'
  if (draft.links.some((s) => s.trim() && !allowedLink.safeParse(s.trim()).success)) {
    return 'Ссылка должна начинаться с https:// или http://. Для каждой ссылки используй отдельную строку.'
  }
  return skillError(draft.skills)
}

export function summary(entries: Entry[]): Analysis {
  const fields = {} as Analysis
  for (const section of sections) fields[section] = unique(entries.flatMap((e) => e[section]))
  return fields
}

// Never rewrite other entries. A task may appear again on another day or project.
export function prepareEntry(draft: Entry, entries: Entry[], projects: Project[]): Entry {
  const project =
    projects.find((p) => matchKey(p.name) === matchKey(draft.project))?.name ?? draft.project.trim()
  const earlierTasks = new Set(
    entries
      .filter((e) => e.id !== draft.id && e.project === project && e.date === draft.date)
      .flatMap((e) => e.tasks.map(taskKey)),
  )
  const fields = summary([draft])
  // A question can have its own answer even when only case or punctuation differs.
  const indexed = identifyQuestions(
    draft,
    entries.find((e) => e.id === draft.id),
  )
  const questions = indexed.questions
    .map((title, i) => ({ title: title.trim(), id: questionId(indexed, i) }))
    .filter((q) => q.title)
  const knownSkills = new Map(entries.flatMap((e) => e.skills.map((s) => [skillKey(s), s] as const)))
  const skills = new Map(fields.skills.map((s) => [skillKey(s), knownSkills.get(skillKey(s)) ?? s]))
  const tasks = fields.tasks.filter((task) => {
    const key = taskKey(task)
    if (earlierTasks.has(key)) return false
    earlierTasks.add(key)
    return true
  })
  return {
    ...confirmDraft(draft),
    ...fields,
    questions: questions.map((q) => q.title),
    ...(indexed.questionIds && { questionIds: questions.map((q) => q.id) }),
    project,
    tasks,
    text: draft.text.trim(),
    links: [...new Set(draft.links.map((link) => link.trim()).filter(Boolean))],
    skills: [...skills.values()],
    pinned: draft.pinned.filter((s) => fields.achievements.includes(s)),
  }
}

export function matches(entry: Entry, query: string) {
  const terms = matchKey(query)
  return (
    !terms ||
    [entry.text, entry.project, ...sections.flatMap((key) => entry[key])].some((value) =>
      matchKey(value).includes(terms),
    )
  )
}

export const prompts = [
  'Что сегодня заняло больше всего времени?',
  'Какую задачу удалось закончить?',
  'Что ты попробовал впервые?',
  'Какую проблему удалось решить?',
  'Кому ты сегодня помог?',
  'Что нового ты узнал?',
  'Что хотелось бы продолжить завтра?',
]

export function recallDraft(start: Entry, answers: string[]): Entry {
  const text = [start.text, ...answers]
    .map((s) => s.trim())
    .filter(Boolean)
    .join('\n')
  if (text === start.text) return start
  start = manualDraft(start)
  return {
    ...start,
    text,
    tasks: unique([...start.tasks, answers[1] ?? '']),
    solutions: unique([...start.solutions, answers[3] ?? '']),
    knowledge: unique([...start.knowledge, answers[5] ?? '']),
    next: unique([...start.next, answers[6] ?? '']),
  }
}
