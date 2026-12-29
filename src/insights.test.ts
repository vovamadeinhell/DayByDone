import { describe, expect, it } from 'vitest'
import { demoData, freshData } from './demo'
import { emptyEntry, issueKey } from './model'
import { lengthOf, monthRange, overview, periods, previous, report, reportStart, trend } from './insights'
import { publicSummary, stories } from './monthStory'
import { formats, portfolioSources, portfolioText, selectedSources } from './portfolioText'
import { allSkills, buildJourney, hasSkill } from './milestones'

describe('Календарь и показатели', () => {
  it('принимает начало отчёта из старого сообщения и отклоняет неверные даты', () => {
    expect(reportStart('2024-05-01')).toBe('2024-05-01')
    for (const value of [undefined, '2024-02-30', '2024-02-01Z', '2024', '9999-01-01'])
      expect(reportStart(value)).toBeUndefined()
  })
  it('считает дни практики одного навыка без учёта регистра', () => {
    const data = freshData()
    data.entries = [
      { ...emptyEntry('2024-03-02'), minutes: 10, skills: ['Figma'] },
      { ...emptyEntry('2024-03-01'), minutes: 20, skills: ['FIGMA', 'figma'] },
    ]
    expect(report(data, monthRange('2024-03')).skills).toEqual([
      { name: 'Figma', count: 2, days: 2, minutes: 30 },
    ])
  })
  it('распознаёт один навык независимо от ё и повторных пробелов на карте и в отчёте', () => {
    const data = freshData()
    data.entries = [
      { ...emptyEntry('2024-03-02'), skills: ['Вёрстка сайтов', 'верстка  сайтов'] },
      { ...emptyEntry('2024-03-01'), skills: ['ВЕРСТКА сайтов!'] },
    ]
    expect(allSkills(data.entries)).toEqual(['Вёрстка сайтов'])
    expect(hasSkill(data.entries[1], 'Вёрстка сайтов')).toBe(true)
    expect(report(data, monthRange('2024-03')).skills).toEqual([
      { name: 'Вёрстка сайтов', count: 2, days: 2, minutes: 0 },
    ])
    expect(buildJourney(data).filter((m) => m.kind === 'skill')).toHaveLength(1)
  })
  it('два вопроса с одинаковым решением дают два события, ссылка на запись не удваивает их', () => {
    const data = freshData()
    const questions = ['Не работает вход', 'Не идёт экспорт']
    const entry = { ...emptyEntry('2024-01-31'), questions, questionIds: ['login', 'export'] }
    const fix = { ...emptyEntry('2024-02-06'), solutions: ['Перезапустил сервис'] }
    data.entries = [fix, entry]
    for (const question of questions)
      data.issues[issueKey(entry.id, question)] = {
        status: 'solved',
        solution: fix.solutions[0],
        solvedAt: fix.date,
        solutionEntryId: fix.id,
      }
    const solved = () => report(data, monthRange('2024-02')).solved
    const ids = solved().map((event) => event.id)
    expect(new Set(ids).size).toBe(2)
    const steps = buildJourney(data).filter((m) => m.kind === 'solution')
    expect(steps.map((m) => m.id)).toEqual(ids)
    expect(steps[0].sources.map((e) => e.id)).toEqual([entry.id, fix.id])
    const old = issueKey(entry.id, questions[0])
    questions[0] = 'Вход недоступен'
    data.issues[issueKey(entry.id, questions[0])] = data.issues[old]
    delete data.issues[old]
    expect(solved().map((event) => event.id)).toEqual(ids)
  })
  it('считает дни по локальной дате и разделяет практику по проектам', () => {
    const data = freshData()
    const base = {
      ...emptyEntry('2024-02-29'),
      project: 'Текст',
      tasks: ['Проверил статью'],
      achievements: ['Опубликовал'],
      skills: ['Редактура'],
      minutes: 20,
    }
    data.entries = [
      base,
      { ...base, id: 'b', tasks: ['проверил статью.'] },
      { ...base, id: 'c', project: 'Сайт' },
      { ...base, id: 'd', date: '2024-03-01' },
    ]
    const stats = report(data, monthRange('2024-02'))
    expect(stats.metrics).toEqual({ days: 1, entries: 3, tasks: 2, achievements: 2, solved: 0, pending: 0 })
    expect(stats.skills).toEqual([{ name: 'Редактура', days: 1, count: 3, minutes: 60 }])
    expect(stats.projects.map((p) => p.minutes)).toEqual([40, 20])
    expect(stats.byDay.get('2024-02-29')).toBe(3)
    expect(lengthOf(monthRange('2024-02'))).toBe(29)
  })
  it('учитывает решение по дню закрытия и не дублирует его в следующей записи', () => {
    const data = freshData()
    const entry = { ...emptyEntry('2024-01-31'), questions: ['Как это сделать?', 'Отложено', 'Не требуется'] }
    data.entries = [entry, { ...emptyEntry('2024-02-01'), solutions: ['Нашёл инструкцию'] }]
    data.issues[issueKey(entry.id, entry.questions[0])] = {
      status: 'solved',
      solution: 'Нашёл инструкцию.',
      solvedAt: '2024-02-01',
    }
    data.issues[issueKey(entry.id, entry.questions[1])] = { status: 'working' }
    data.issues[issueKey(entry.id, entry.questions[2])] = { status: 'dismissed' }
    expect(report(data, monthRange('2024-01')).metrics).toMatchObject({ solved: 0, pending: 1 })
    expect(report(data, monthRange('2024-02')).metrics).toMatchObject({ solved: 1, pending: 0 })
  })
  it('сравнивает непересекающиеся периоды равной длины и сохраняет все записи на графике', () => {
    const data = demoData('2024-03-11')
    for (const preset of periods) {
      const range = overview(preset, data, '2024-03-11')
      const prev = previous(range)
      expect(lengthOf(prev)).toBe(lengthOf(range))
      expect(prev.to < range.from).toBe(true)
      const stats = report(data, range)
      const { points } = trend(stats.byDay, range)
      expect(points[0].from).toBe(range.from)
      expect(points.at(-1)?.to).toBe(range.to)
      expect(points.reduce((sum, p) => sum + p.entries, 0)).toBe(stats.entries.length)
    }
  })
})
describe('Отчёты', () => {
  it('при смене периода не смешивает проекты и не снимает фильтр сам', () => {
    const data = freshData()
    data.entries = [
      { ...emptyEntry('2024-02-06'), project: 'Бета', tasks: ['Задача Бета'] },
      { ...emptyEntry('2024-01-31'), project: 'Альфа', tasks: ['Задача Альфа'] },
    ]
    const feb = portfolioSources(data, report(data, monthRange('2024-02')))
    expect(selectedSources(feb, ['Альфа'])).toEqual([])
    expect(selectedSources(feb, [])).toEqual([])
    expect(selectedSources(feb, null).map((s) => s.project)).toEqual(['Бета'])
    expect(selectedSources(feb, ['Бета']).map((s) => s.project)).toEqual(['Бета'])
  })
  it('выводит в феврале только решение январского вопроса со ссылкой на источник', () => {
    const data = freshData()
    const entry = {
      ...emptyEntry('2024-01-31'),
      project: 'Альфа',
      questions: ['Как выгрузить?'],
      tasks: ['Старая задача'],
      skills: ['Старый навык'],
      achievements: ['Старый результат'],
    }
    data.entries = [entry]
    data.issues[issueKey(entry.id, entry.questions[0])] = {
      status: 'solved',
      solution: 'Добавил CSV',
      solvedAt: '2024-02-06',
    }
    const range = monthRange('2024-02')
    const stats = report(data, range)
    expect(stats.entries).toEqual([])
    expect(stats.solved).toHaveLength(1)
    expect(stories(data, '2024-02')[4].details[0].id).toBe(entry.id)
    const sources = selectedSources(portfolioSources(data, stats), ['Альфа'])
    expect(sources[0]).toMatchObject({ id: entry.id, date: entry.date, solvedOn: ['2024-02-06'] })
    for (const format of formats) {
      const result = portfolioText(sources, data.projects, range, format)
      expect(result).toContain('Добавил CSV')
      expect(result).not.toContain('Стар')
      expect(result).not.toContain('## Источники')
      const withDates = portfolioText(sources, data.projects, range, format, true)
      expect(withDates).toBe(result + '\n\n## Источники\n\n1. 31 января 2024 · Дата решения — 6 февраля 2024')
    }
    expect(entry.solutions).toEqual([])
  })
  it('берёт только принятые планы с указанием источника и скрывает отклонённые подсказки', () => {
    const data = freshData()
    const entry = { ...emptyEntry('2024-01-31'), next: ['Купить домен', 'Поискать сервер'] }
    data.entries = [entry]
    data.dismissed = ['Купить домен']
    data.plan = ['Купить домен', 'Открыть репозиторий']
    data.planSources = data.plan.map((title) => ({ title, entryId: entry.id }))
    const range = monthRange('2024-01')
    for (const ideas of [true, false]) {
      data.profile.ideas = ideas
      const sources = portfolioSources(data, report(data, range))
      for (const format of formats) {
        const text = portfolioText(sources, data.projects, range, format)
        expect(text).not.toContain('Купить домен')
        expect(text).not.toContain('Поискать сервер')
        if (format === formats[2] || format === formats[5]) expect(text).toContain('Открыть репозиторий')
      }
    }
  })
  it('готовит восемь историй и исключает личный текст из публичной карточки', () => {
    const data = demoData('2026-01-30')
    const slides = stories(data, '2026-01')
    expect(slides).toHaveLength(8)
    expect(slides[6].title).toEqual('Момент месяца')
    slides.forEach((slide, index) => {
      expect(slide.count).toBeGreaterThanOrEqual(0)
      expect(publicSummary(slide, index)).not.toHaveProperty('details')
      expect(JSON.stringify(publicSummary(slide, index))).not.toContain(data.profile.name)
    })
    expect(stories(freshData(), '2026-01')).toEqual([])
  })
  it('формирует только подтверждённые результаты и оставляет вопросы вместо пропусков', () => {
    const data = freshData()
    const entry = {
      ...emptyEntry('2025-01-02'),
      project: 'Сайт',
      tasks: ['Настроил сборку'],
      achievements: ['Запустил сайт'],
      text: 'Секретный текст источника',
    }
    data.entries = [entry]
    const range = monthRange('2025-01')
    for (const format of formats) {
      const output = portfolioText(data.entries, data.projects, range, format)
      expect(output).toContain('Запустил сайт')
      expect(output).not.toContain(entry.text)
    }
    const result = portfolioText(data.entries, data.projects, range, formats[1])
    expect(result).toContain('[Как удалось справиться?]')
    expect(result).toContain('### Задача\n\n[Какую задачу нужно было решить?]')
    expect(result).toContain('### Мой вклад\n\n- Настроил сборку')
    expect(result.match(/Настроил сборку/g)).toHaveLength(1)
    const withDates = portfolioText(data.entries, data.projects, range, formats[1], true)
    expect(withDates).toBe(result + '\n\n## Источники\n\n1. 2 января 2025')
  })
})
