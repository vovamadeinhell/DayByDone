import { format, parseISO } from 'date-fns'
import { ru } from 'date-fns/locale'
export const iso = (date: Date) => format(date, 'yyyy-MM-dd')
export const today = () => iso(new Date())
export const pretty = (date: string, pattern = 'd MMMM yyyy') =>
  format(parseISO(date), pattern, { locale: ru })
export const uid = () => crypto.randomUUID()
export const unique = (a: string[]) => [
  ...new Map(
    a
      .map((s) => s.trim())
      .filter(Boolean)
      .map((s) => [s.toLowerCase().replace(/[.!?]+$/, ''), s]),
  ).values(),
]
export const labels = {
  tasks: 'Выполненные задачи',
  achievements: 'Достижения',
  knowledge: 'Новые знания',
  skills: 'Навыки',
  difficulties: 'Трудности',
  solutions: 'Решённые проблемы',
  questions: 'Открытые вопросы',
  next: 'Следующие шаги',
}
export type Analysis = Record<keyof typeof labels, string[]>
export type Entry = Analysis & {
  id: string
  // Aligned with questions. Older diaries receive IDs when the entry is edited.
  questionIds?: string[]
  date: string
  text: string
  project: string
  minutes: number
  mood: string
  links: string[]
  favorite: boolean
  pinned: string[]
  rest: boolean
}
// Only drafts track unconfirmed rows. Legacy drafts and saved entries are manual.
export type Draft = Entry & {
  suggested?: Partial<Record<keyof Analysis, number[]>>
  skipped?: Partial<Analysis>
}
export function emptyEntry(date = today()): Entry {
  return {
    id: uid(),
    date,
    text: '',
    project: '',
    minutes: 0,
    mood: '',
    links: [],
    favorite: false,
    pinned: [],
    rest: false,
    tasks: [],
    achievements: [],
    knowledge: [],
    skills: [],
    difficulties: [],
    solutions: [],
    questions: [],
    next: [],
  }
}
export type Project = {
  manual?: boolean
  name: string
  start: string
  end?: string
  description: string
  url: string
}
export type Issue = {
  solutionEntryId?: string
  status: 'open' | 'working' | 'solved' | 'dismissed'
  solution?: string
  remind?: string
  solvedAt?: string
}
export const issueKey = (entryId: string, question: string) => JSON.stringify([entryId, question])
export const questionId = (entry: Entry, index: number) => entry.questionIds?.[index] ?? 'legacy-' + index
export type Goal = { id: string; title: string; done?: string }
export type Profile = {
  name: string
  profession: string
  start: string
  goals: Goal[]
  ai: boolean
  aiProvider?: 'sber' | 'cloudru'
  ideas: boolean
  notifications?: boolean
  morning?: boolean
  weekly?: boolean
  monthly?: boolean
  quiet?: boolean
  quietStart?: string
  quietEnd?: string
  reminder: boolean
  days: number[]
  time: string
  zone: string
}
export type Data = {
  entries: Entry[]
  projects: Project[]
  levels: Record<string, string>
  issues: Record<string, Issue>
  profile: Profile
  drafts: Record<string, Draft>
  dismissed: string[]
  plan: string[]
  planSources?: { title: string; entryId: string }[]
  onboarded: boolean
}
export type Tab = 'home' | 'journal' | 'journey' | 'analytics'
export type Panel =
  | 'editor'
  | 'entry'
  | 'recall'
  | 'achievement'
  | 'projects'
  | 'project'
  | 'skills'
  | 'skill'
  | 'questions'
  | 'goals'
  | 'milestone'
  | 'wrapped'
  | 'portfolio'
  | 'week'
  | 'assistant'
  | 'settings'
  | 'profile'
  | 'onboarding'
  | 'ideas'
  | 'plan'
  | 'rest'
export type Layer = { panel: Panel; id?: string; project?: string }

export function groupedEvents(entries: Entry[], key: 'tasks' | 'achievements') {
  const seen = new Set<string>()
  return entries.flatMap((entry) =>
    entry[key].flatMap((title) => {
      const event = JSON.stringify([
        entry.date,
        entry.project,
        title
          .trim()
          .toLowerCase()
          .replace(/[.!?]+$/, ''),
      ])
      if (seen.has(event) || !title.trim()) return []
      seen.add(event)
      return [{ entry, title }]
    }),
  )
}
