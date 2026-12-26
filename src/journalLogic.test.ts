import { describe, it, expect } from 'vitest'
import { emptyEntry } from './model'
import { matches, prepareEntry, recallDraft, repairAnalysis, summary, validateDraft } from './journalLogic'

const note = {
  ...emptyEntry('2024-03-21'),
  text: 'Отчёт за неделю',
  project: 'Март',
  tasks: ['Сдал отчёт'],
  skills: ['Excel'],
}
describe('Дневник', () => {
  it('восстанавливает старые итоги только в редакторе, сохраняя исходный текст и закрепления', () => {
    const achievement = JSON.stringify({ achievement: 'Первый прототип' })
    const task = JSON.stringify({ task: 'Создание макета', status: 'выполнено' })
    const draft = {
      ...note,
      text: task,
      tasks: [task, 'Разобрал JSON {a:1}', '{"example":1}'],
      knowledge: ['{"topic":"Figma","description":"Изучил основы работы в Figma"}'],
      skills: ['{"skill":"Работа в Figma","level":"базовый"}', 'Работа в Figma'],
      achievements: [achievement],
      pinned: [achievement],
    }
    const fixed = repairAnalysis(draft)
    expect(fixed).toEqual({
      ...draft,
      text: task,
      tasks: ['Создание макета', 'Разобрал JSON {a:1}', '{"example":1}'],
      knowledge: ['Изучил основы работы в Figma'],
      skills: ['Работа в Figma'],
      achievements: ['Первый прототип'],
      pinned: ['Первый прототип'],
    })
    expect(draft.tasks[0]).toBe(task)
    expect(draft.pinned).toEqual([achievement])
    expect(repairAnalysis(fixed)).toEqual(fixed)
  })
  it('не дублирует задачи за один день, оставляя исходный текст', () => {
    const draft = {
      ...note,
      id: 'second',
      text: 'Сдал отчет.  Отдохнул.',
      project: ' март ',
      tasks: [' Сдал   отчет!', 'Отдохнул', 'отдохнул.'],
      skills: ['excel', 'SQL'],
    }
    const result = prepareEntry(draft, [note], [{ name: 'Март', start: note.date, url: '', description: '' }])
    expect(result.tasks).toEqual(['отдохнул.'])
    expect(result.text).toBe(draft.text)
    expect(result.skills).toEqual(['Excel', 'SQL'])
    expect(summary([note, result]).tasks).toEqual(['Сдал отчёт', 'отдохнул.'])
    expect(prepareEntry(note, [note], []).tasks).toEqual(note.tasks)
    expect(prepareEntry({ ...note, id: 'other', project: 'Другой' }, [note], []).tasks).toEqual(note.tasks)
  })
  it('пропускает вопросы без потери записанного', () => {
    const result = recallDraft(note, ['', 'Проверил формулы', '', '', '', 'Настройки'])
    expect(result.text).toBe('Отчёт за неделю\nПроверил формулы\nНастройки')
    expect(result.tasks).toEqual(['Сдал отчёт', 'Проверил формулы'])
    expect(result.knowledge).toEqual(['Настройки'])
    expect(matches(result, 'ОТЧЕТ')).toBeTruthy()
    expect(matches(result, 'Настрой')).toBeTruthy()
  })
  it('проверяет ссылки, время и дату', () => {
    for (const links of [['javascript:alert(1)'], ['data:text/html,test'], ['blob:http://example.com']]) {
      expect(validateDraft({ ...note, links })).toBeTruthy()
    }
    expect(validateDraft({ ...note, links: ['https://example.com'] })).toBeUndefined()
    expect(validateDraft({ ...note, date: '2024-02-30' })).toBeTruthy()
    expect(validateDraft({ ...note, minutes: 1441 })).toBeTruthy()
    expect(validateDraft({ ...note, text: '  ' })).toBeTruthy()
  })
})
