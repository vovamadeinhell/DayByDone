import {
  addDays,
  differenceInCalendarDays,
  endOfMonth,
  parseISO,
  startOfMonth,
  subDays,
  subMonths,
} from 'date-fns'
import { normalize as skillKey } from '../tgcloud/lib/botTime.js'
import { groupedEvents, iso, pretty, today, type Data, type Entry } from './model'
import { getQuestions, getSolutions, skillNames } from './milestones'

export type Range = { from: string; to: string }
export function reportStart(value?: string) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value > today()) return
  if (Number.isFinite(parseISO(value).getTime())) return value
}
export const periods = ['Неделя', 'Месяц', '3 месяца', 'Год', 'Всё время', 'Свой период'] as const
export type Period = (typeof periods)[number]
export const lengthOf = ({ from, to }: Range) => differenceInCalendarDays(parseISO(to), parseISO(from)) + 1
export const inside = (date: string, { from, to }: Range) => from <= date && date <= to
export const matches = (range: Range) => (e: Entry) => inside(e.date, range)
export function overview(period: Period, data: Data, to = today()): Range {
  if (period === 'Неделя') return { from: iso(subDays(parseISO(to), 6)), to }
  if (period === 'Всё время') {
    const dates = [
      data.profile.start,
      ...data.entries.map((e) => e.date),
      ...data.projects.map((p) => p.start),
      to,
    ]
    return { from: dates.sort()[0], to }
  }
  const months = period === 'Год' ? 12 : period === '3 месяца' ? 3 : 1
  return { from: iso(addDays(subMonths(parseISO(to), months), 1)), to }
}
export const previous = (range: Range): Range => ({
  from: iso(subDays(parseISO(range.from), lengthOf(range))),
  to: iso(subDays(parseISO(range.from), 1)),
})
export function monthRange(month: string): Range {
  const m = parseISO(month)
  return { from: iso(startOfMonth(m)), to: iso(endOfMonth(m)) }
}
export const rangeTitle = ({ from, to }: Range) =>
  from === to
    ? pretty(from)
    : pretty(from, from.slice(0, 4) === to.slice(0, 4) ? 'd MMM' : 'd MMM yyyy') +
      ' — ' +
      pretty(to, 'd MMM yyyy')
export function duration(minutes: number) {
  const h = Math.floor(minutes / 60),
    m = minutes % 60
  return [h && h + ' ч', m && m + ' мин'].filter(Boolean).join(' ') || '0 мин'
}

function questions(data: Data, range: Range) {
  const all = getQuestions(data)
  const pending = all.filter(
    ({ entry, issue }) =>
      inside(entry.date, range) && issue.status !== 'solved' && issue.status !== 'dismissed',
  )
  const solved = getSolutions(data, all)
    .filter(({ date }) => inside(date, range))
    .map(({ sources, title, date, id }) => ({ entry: sources[0], title, date, id }))
  return { pending, solved }
}

function ranking(entries: Entry[], key: 'projects' | 'skills') {
  const groups = new Map<string, { name: string; dates: Set<string>; minutes: number; count: number }>()
  for (const entry of entries) {
    for (const name of key === 'projects' ? [entry.project] : skillNames(entry.skills)) {
      const id = key === 'skills' ? skillKey(name) : name
      const row = groups.get(id) ?? { name, dates: new Set<string>(), minutes: 0, count: 0 }
      row.dates.add(entry.date)
      row.minutes += entry.minutes
      row.count++
      groups.set(id, row)
    }
  }
  return Array.from(groups.values(), ({ name, dates, minutes, count }) => ({
    name,
    days: dates.size,
    count,
    minutes,
  })).sort((a, b) => b.days - a.days || b.count - a.count)
}

export function report(data: Data, range: Range) {
  const entries = data.entries.filter(matches(range))
  const byDay = new Map<string, number>()
  for (const e of entries) byDay.set(e.date, (byDay.get(e.date) ?? 0) + 1)
  const tasks = groupedEvents(entries, 'tasks')
  const achievements = groupedEvents(entries, 'achievements')
  const { solved, pending } = questions(data, range)
  const projects = ranking(
    entries.filter((e) => !e.rest),
    'projects',
  )
  const skills = ranking(
    entries.filter((e) => !e.rest),
    'skills',
  )
  const completed = data.projects.filter((p) => p.end && inside(p.end, range))
  const minutes = projects.reduce((sum, p) => sum + p.minutes, 0)
  const metrics = {
    days: byDay.size,
    entries: entries.length,
    tasks: tasks.length,
    achievements: achievements.length,
    solved: solved.length,
    pending: pending.length,
  }
  return {
    metrics,
    minutes,
    entries,
    byDay,
    tasks,
    achievements,
    solved,
    pending,
    projects,
    skills,
    completed,
  }
}
export type Report = ReturnType<typeof report>

// Limit points without truncating the date interval. A trailing bucket can be shorter.
export function trend(byDay: Map<string, number>, range: Range) {
  const days = lengthOf(range)
  const bucket = days <= 32 ? 1 : days <= 224 ? 7 : Math.ceil(days / 28)
  const first = parseISO(range.from)
  const points = Array.from({ length: Math.ceil(days / bucket) }, (_, index) => {
    const from = iso(addDays(first, index * bucket))
    const to = iso(addDays(first, Math.min(days, (index + 1) * bucket) - 1))
    return { from, to, entries: 0, label: pretty(from, days > 360 ? 'MMM yy' : 'd MMM') }
  })
  for (const [date, count] of byDay) {
    if (inside(date, range))
      points[Math.floor(differenceInCalendarDays(parseISO(date), first) / bucket)].entries += count
  }
  return { points, bucket }
}
