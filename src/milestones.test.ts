import { describe, expect, it } from 'vitest'
import { demoData, freshData } from './demo'
import { emptyEntry, issueKey, today, type Data, type Entry } from './model'
import { achievementId, buildJourney, directionOf, getQuestions } from './milestones'

const entry = (id: string, date: string, extra: Partial<Entry> = {}): Entry => ({
  ...emptyEntry(date),
  id,
  text: 'Итог за день',
  ...extra,
})
const withEntries = (...entries: Entry[]): Data => ({ ...freshData(), entries })

describe('Карта развития', () => {
  it('показывает только подтверждённые факты и не меняет дневник при расчёте', () => {
    const data = demoData(today())
    const original = structuredClone(data)
    const events = buildJourney(data)
    expect(data).toEqual(original)
    expect(events.filter((m) => m.kind === 'achievement')).toHaveLength(15)
    expect(events.filter((m) => m.kind === 'project')).toHaveLength(4)
    expect(events.filter((m) => m.kind === 'finish')).toHaveLength(3)
    expect(events.filter((m) => m.kind === 'solution')).toHaveLength(4)
    expect(events.filter((m) => m.status === 'current')).toHaveLength(1)
    expect(events.filter((m) => m.kind === 'next').every((m) => m.status === 'future')).toBe(true)
    expect(events.at(-1)?.kind).toBe('first')
    expect(new Set(events.map((m) => m.id)).size).toEqual(events.length)
  })
  it('обновляет первое упоминание навыка и группирует навыки одного дня', () => {
    const early = entry('a', '2026-01-03', { skills: ['Figma', 'CSS'] })
    const late = entry('b', '2026-01-04', { skills: ['figma'] })
    const data = withEntries(late, early)
    const skills = () => buildJourney(data).filter((m) => m.kind === 'skill')
    expect(skills()).toHaveLength(1)
    expect(skills()[0].skills).toEqual(['Figma', 'CSS'])
    data.entries = [late]
    expect(skills()[0].date).toBe(late.date)
    expect(skills()[0].skills).toEqual(['figma'])
    expect(buildJourney(data).find((m) => m.kind === 'first')?.sources[0].id).toBe('b')
  })
  it('объединяет повторы с источниками, мелкие задачи остаются в дневнике', () => {
    const a = entry('a', today(), { achievements: ['Первая выставка!'], tasks: ['Купить бумагу'] })
    const b = entry('b', today(), { achievements: ['первая выставка'] })
    const data = withEntries(b, a)
    const steps = buildJourney(data).filter((m) => m.kind === 'achievement')
    expect(steps).toHaveLength(1)
    expect(steps[0].id).toBe(achievementId(b, b.achievements[0]))
    expect(steps[0].sources.map((e) => e.id)).toEqual(['a', 'b'])
    expect(buildJourney(data).some((m) => m.title === 'Купить бумагу')).toBe(false)
    a.achievements = []
    b.achievements = []
    expect(buildJourney(data).some((m) => m.kind === 'achievement')).toBe(false)
  })
  it('учитывает решения только при наличии исходного вопроса', () => {
    const text = 'Как показать макет?'
    const task = entry('a', today(), { questions: [text] })
    const data = withEntries(task)
    const key = issueKey('a', text)
    expect(getQuestions(data)[0].issue.status).toBe('open')
    data.issues[key] = { status: 'solved', solution: 'Собрал прототип', solvedAt: today() }
    const solution = () => buildJourney(data).find((m) => m.kind === 'solution')
    expect(solution()?.issue).toBe(key)
    task.questions = []
    expect(solution()).toBeUndefined()
  })
  it('разделяет предложение, план и достигнутую цель', () => {
    const title = 'Снять короткое видео'
    const data = withEntries(entry('a', today(), { next: [title] }))
    const events = () => buildJourney(data).filter((m) => m.title === title)
    expect(events().map((m) => m.kind)).toEqual(['next'])
    data.dismissed = [title]
    expect(events()).toHaveLength(0)
    data.plan = [title]
    expect(events().map((m) => [m.kind, m.status])).toEqual([['plan', 'future']])
    data.plan = []
    data.dismissed = []
    data.profile.ideas = false
    expect(events()).toHaveLength(0)
    data.profile.goals = [{ id: 'g', title, done: today() }]
    expect(events()[0].kind).toBe('goal')
    expect(events()[0].status).not.toBe('future')
  })
  it('поддерживает произвольные направления и пустой дневник', () => {
    expect(directionOf('Figma')).toBe('Дизайн')
    expect(directionOf('Керамика')).toBe('Керамика')
    expect(buildJourney(freshData())).toEqual([])
  })
})
