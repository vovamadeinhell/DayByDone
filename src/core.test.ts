import { describe, it, expect } from 'vitest'
import { demoData, freshData } from './demo'
import { demoAI } from './ai'
import { dataSchema } from './validation'
import { changeEntry } from './store'
import { report, overview } from './insights'
import { reminderDay } from './reminder'
import { emptyEntry } from './model'
import { buildJourney } from './milestones'

describe('Демопрофиль', () => {
  it('переносит 90 дней вместе с текущей датой и проходит валидацию после перезагрузки', () => {
    const data = demoData('2024-03-02')
    expect(data.profile.start).toBe('2023-12-04')
    expect(dataSchema.parse(JSON.parse(JSON.stringify(data))).entries).toEqual(data.entries)
    expect(data.entries).toHaveLength(68)
    expect(data.projects.filter((p) => !p.end)).toHaveLength(1)
    const stats = report(data, overview('Всё время', data, '2024-03-02'))
    expect(stats.metrics.achievements).toBe(15)
    expect(stats.skills.length).toBeGreaterThanOrEqual(12)
    expect(stats.metrics.solved).toBe(4)
    expect(stats.pending).toHaveLength(2)
    expect(stats.metrics.days).toBe(61)
  })
  it('удаляет устаревшую связь при удалении записи с решением', () => {
    const data = demoData()
    Object.assign(data, changeEntry(data, 'demo-6'))
    expect(report(data, overview('Всё время', data)).metrics.solved).toBe(3)
    expect(buildJourney(data).some((m) => m.sources.some((e) => e.id === 'demo-6'))).toBe(false)
  })
  it('хранит черновики отдельно от подтверждённых данных', () => {
    const data = freshData()
    const entry = {
      ...emptyEntry(),
      text: 'Подготовила презентацию',
      project: 'Обучение',
      achievements: ['Защитила проект'],
    }
    data.drafts.new = entry
    expect(buildJourney(data)).toHaveLength(0)
    Object.assign(data, changeEntry(data, entry.id, entry))
    expect(data.drafts).toEqual({})
    expect(data.projects[0].name).toBe(entry.project)
    Object.assign(data, changeEntry(data, entry.id))
    expect(data.projects).toHaveLength(0)
    expect(buildJourney(data)).toHaveLength(0)
  })
})
describe('Демо-ассистент', () => {
  it.each([
    'Не опубликовал проект',
    'Не запустил бота',
    'Не выпустила демо',
    'Не исправил ошибку',
    'Опубликовал проект?',
    'Если запустил бота, проверь логи',
    'Если запустил бота и исправил ошибку, проверь логи',
    'Запустил бы бота',
    'Я пока НЕ изучил TypeScript',
    'Не успел выпустить обновление',
  ])('оставляет на проверку без выполненных действий и навыков — %s', (line) => {
    const { questions, ...other } = demoAI.analyze(line)
    expect(questions).toEqual([line])
    expect(Object.values(other).flat()).toEqual([])
  })
  it('сохраняет вопросительный знак и отделяет факты от сомнений и отрицаний', () => {
    const result = demoAI.analyze(
      'Опубликовал проект? Опубликовал статью, но не запустил бота. Исправил ошибку. Изучил Node.js.',
    )
    expect(result.questions).toEqual(['Опубликовал проект?', 'Не запустил бота'])
    expect(result.achievements).toEqual(['Опубликовал статью'])
    expect(result.tasks).toEqual(['Опубликовал статью'])
    expect(result.solutions).toEqual(['Исправил ошибку'])
    expect(result.skills).toContain('Node.js')
  })
  it('выделяет навыки и следующие шаги для разных профессий', () => {
    const a = demoAI.analyze(
      'Подготовила презентацию в Figma. Подготовила презентацию в Figma. Не успела провести интервью. Завтра позвоню коллеге.',
    )
    expect(a.skills).toContain('Figma')
    expect(a.tasks).toHaveLength(1)
    expect(a.questions).toEqual(['Не успела провести интервью'])
    expect(a.next).toEqual(['Завтра позвоню коллеге'])
  })
  it('не меняет профиль и записи, учитывает отказ, план и отключение идей', () => {
    const data = demoData()
    const original = JSON.stringify(data)
    const [idea, other] = demoAI.ideas(data)
    expect(demoAI.ask('Чем заняться завтра?', data).text).toBe(idea.title)
    expect(JSON.stringify(data)).toBe(original)
    data.dismissed.push(idea.title)
    data.plan.push(other.title)
    expect(demoAI.ideas(data).map((i) => i.title)).not.toContain(idea.title)
    expect(demoAI.ideas(data).map((i) => i.title)).not.toContain(other.title)
    data.profile.ai = false
    expect(demoAI.ideas(data)).toEqual([])
    expect(buildJourney(data).some((m) => m.kind === 'next')).toBe(false)
  })
  it('цитирует реальные записи, признаёт нехватку данных', () => {
    expect(demoAI.ask('Что добавить в портфолио?', freshData()).text).toContain('недостаточно')
    const data = demoData()
    expect(demoAI.ask('Что добавить в портфолио?', data).sources[0]).toBe(
      data.entries.find((e) => e.achievements.length),
    )
  })
})
it('проверяет день, зону, время и наличие записи перед напоминанием', () => {
  const data = freshData()
  Object.assign(data.profile, { days: [1], time: '20:00', zone: 'Europe/Moscow', reminder: true })
  const now = new Date('2025-05-05T17:00:00Z')
  expect(reminderDay(data, new Date(now.getTime() - 1000))).toBeUndefined()
  expect(reminderDay(data, now)).toBe('2025-05-05')
  data.entries = [emptyEntry('2025-05-05')]
  expect(reminderDay(data, now)).toBeUndefined()
})
