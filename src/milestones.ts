import { ideasFor } from './ai'
import { collectSolutions, getQuestions, normalize as skillKey } from '../tgcloud/lib/botTime.js'
import { type Data, type Entry, today } from './model'

export type Kind =
  'first' | 'project' | 'finish' | 'skill' | 'achievement' | 'solution' | 'goal' | 'next' | 'plan'
export type Milestone = {
  id: string
  kind: Kind
  title: string
  detail: string
  date: string
  project: string
  skills: string[]
  sources: Entry[]
  status: 'future' | 'done' | 'current'
  issue?: string
}

export const normalize = (text: string) =>
  text
    .trim()
    .toLowerCase()
    .replace(/[.!?]+$/, '')
const key = (...fields: string[]) => JSON.stringify(fields)
export const achievementId = (entry: Entry, title: string) =>
  key('achievement', entry.date, entry.project, normalize(title))
export { getQuestions, solutionId } from '../tgcloud/lib/botTime.js'

export function getSolutions(data: Data, questions = getQuestions(data)) {
  return collectSolutions(data.entries, questions)
}

export function skillNames(names: string[]) {
  const seen = new Map<string, string>()
  for (const name of names) {
    const id = skillKey(name)
    if (id && !seen.has(id)) seen.set(id, name.trim())
  }
  return [...seen.values()]
}
export const allSkills = (entries: Entry[]) => skillNames(entries.flatMap((e) => e.skills))
export const hasSkill = (entry: Pick<Entry, 'skills'>, skill: string) =>
  entry.skills.some((s) => skillKey(s) === skillKey(skill))

// Directions are filters only. An unfamiliar skill remains visible under its own name.
const directions: [RegExp, string][] = [
  [
    /\bai\b|нейросет|промпт|gigachat|gpt|claude|prompt|искусственн|машинное обучение|^ии$|llm/i,
    'Работа с ИИ',
  ],
  [/дизайн|figma|ux|^ui|иллюстр|типограф|верстк|вёрстк|photoshop|график|интерфейс/i, 'Дизайн'],
  [/коммуникац|переговор|презентац|выступлен|обратная связь|интервью|общение/i, 'Коммуникация'],
  [/планирован|менеджмент|управлен|декомпозиц|agile|scrum|kanban|лидерств/i, 'Управление проектами'],
  [/маркетинг|реклам|smm|seo|контент|копирайт/i, 'Маркетинг'],
  [
    /код|git|css|html|react|java|python|sqlite|api|тестирован|telegram|javascript|базы данных|программирован|типизац|typescript|node|sql|debug|деплой|vite|бот|адаптив|отладк/i,
    'Программирование',
  ],
]
export const directionOf = (skill: string) =>
  directions.find(([pattern]) => pattern.test(skill))?.[1] ?? skill

/**
 * Milestones are a view of confirmed facts, never a second copy of the journal.
 * Rebuilding from the current sources also moves "first use" after an edit/delete.
 */
export function buildJourney(data: Data): Milestone[] {
  const list = new Map<string, Milestone>()
  const add = (
    item: Pick<Milestone, 'kind' | 'id' | 'title' | 'detail' | 'date' | 'sources'> & Partial<Milestone>,
  ) => {
    const old = list.get(item.id)
    if (old) {
      for (const source of item.sources)
        if (!old.sources.some((e) => e.id === source.id)) old.sources.push(source)
      old.skills = skillNames([...old.skills, ...(item.skills ?? allSkills(item.sources))])
      if (item.issue) {
        old.issue = item.issue
        old.detail = item.detail
      }
    } else {
      list.set(item.id, {
        project: item.sources[0]?.project ?? '',
        skills: allSkills(item.sources),
        status: 'done',
        ...item,
      })
    }
  }
  const ordered = [...data.entries].reverse().sort((a, b) => a.date.localeCompare(b.date))
  const first = ordered[0]
  if (first)
    add({
      id: key('first'),
      kind: 'first',
      title: 'Первая запись',
      detail: first.text,
      date: first.date,
      sources: [first],
    })

  const skills = new Set<string>()
  const logged = new Set<string>()
  for (const e of ordered) {
    const newSkills = skillNames(e.skills).filter((skill) => {
      if (skills.has(skillKey(skill))) return false
      skills.add(skillKey(skill))
      return true
    })
    if (newSkills.length)
      add({
        id: key('skill', e.date, e.project),
        kind: 'skill',
        date: e.date,
        title: '',
        detail: 'Первое применение по записям дневника.',
        skills: newSkills,
        sources: [e],
      })
    for (const a of e.achievements) {
      add({
        id: achievementId(e, a),
        kind: 'achievement',
        title: a,
        detail: e.text,
        date: e.date,
        sources: [e],
      })
    }
    for (const t of [...e.achievements, ...e.tasks, ...e.solutions]) logged.add(normalize(t))
  }
  for (const m of list.values()) if (m.kind === 'skill') m.title = 'Впервые в работе — ' + m.skills.join(', ')

  for (const event of getSolutions(data)) add({ ...event, kind: 'solution' })
  for (const p of data.projects) {
    const linked = ordered.filter((e) => e.project === p.name)
    const start = linked[0] && linked[0].date < p.start ? linked[0].date : p.start
    add({
      id: key('project', p.name),
      kind: 'project',
      title: p.name,
      detail: p.description || 'Начало работы над проектом.',
      project: p.name,
      date: start,
      sources: linked.filter((e) => e.date === start),
    })
    const end = p.end
    if (end)
      add({
        id: key('finish', p.name),
        kind: 'finish',
        title: p.name,
        detail: p.description || 'Проект завершён.',
        project: p.name,
        date: end,
        sources: linked.filter((e) => e.date <= end).reverse(),
      })
  }
  for (const g of data.profile.goals)
    if (g.done)
      add({
        id: key('goal', g.id),
        kind: 'goal',
        title: g.title,
        date: g.done,
        detail: 'Личная цель достигнута.',
        sources: [],
      })

  for (const title of data.plan) {
    const saved = data.planSources?.find((item) => item.title === title)
    const source = saved
      ? data.entries.find((e) => e.id === saved.entryId)
      : data.entries.find((e) => e.next.some((t) => normalize(t) === normalize(title)))
    add({
      id: key('plan', title),
      kind: 'plan',
      title,
      detail: 'Шаг из твоего плана.',
      sources: source ? [source] : [],
      date: source?.date ?? today(),
      status: 'future',
    })
  }
  if (first && data.profile.ai && data.profile.ideas) {
    const doneProjects = new Set(data.projects.filter((p) => p.end).map((p) => p.name))
    const suggestions = ideasFor(data).filter((idea) => !logged.has(normalize(idea.title)))
    let count = 0
    for (const { source, title, reason } of suggestions) {
      const entry = data.entries.find((e) => e.id === source)
      if (!entry || doneProjects.has(entry.project)) continue
      add({
        id: key('next', entry.project, normalize(title)),
        kind: 'next',
        title,
        detail: reason,
        date: entry.date,
        sources: [entry],
        status: 'future',
      })
      if (++count === 3) break
    }
  }

  const rank: Record<Kind, number> = {
    plan: 9,
    next: 8,
    goal: 7,
    finish: 6,
    achievement: 5,
    solution: 4,
    skill: 3,
    project: 2,
    first: 1,
  }
  const events = [...list.values()].sort(
    (a, b) =>
      Number(b.status === 'future') - Number(a.status === 'future') ||
      b.date.localeCompare(a.date) ||
      rank[b.kind] - rank[a.kind],
  )
  const current = events.find((m) => m.status !== 'future')
  if (current) current.status = 'current'
  return events
}
