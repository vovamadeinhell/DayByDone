import { expect, it } from 'vitest'
import { emptyEntry } from '../src/model'
import { analyzeDraft, editDraft, keepDraft, projectDraftKey, visibleDraft } from '../src/entryDrafts'
import { prepareEntry, recallDraft } from '../src/journalLogic'
import { freshData } from '../src/demo'
import { dataSchema } from '../src/validation'
import { buildJourney } from '../src/milestones'
import { monthRange, report } from '../src/insights'
import { formats, portfolioSources, portfolioText } from '../src/portfolioText'
import { manualDraft } from '../tgcloud/lib/analysisText.js'
import { validEntry, validateDrafts } from '../tgcloud/lib/protocol.js'

it('не предлагает пустой черновик после очистки первого ответа, включая ранее сохранённый', () => {
  const first = recallDraft(emptyEntry(), ['Макет'])
  expect(keepDraft('new', first)).toBe(true)
  const blank = { ...first, text: '  \n', skills: [''], links: ['   '] }
  expect(visibleDraft({ new: blank }, 'new')).toBeUndefined()
  expect(projectDraftKey({ new: blank }, 'Проект')).toBe('new')
  expect(keepDraft('bot', blank)).toBe(true)
  expect(keepDraft('entry-id', blank)).toBe(true)
})

it('сохраняет самостоятельные поля и итоги, даже если основной текст очищен', () => {
  const entry = emptyEntry()
  const second = recallDraft(entry, ['', 'Настроил сетку'])
  expect(keepDraft('new', { ...second, text: '' })).toBe(true)
  for (const patch of [
    { project: 'Мобильный интерфейс' },
    { skills: ['Figma'] },
    { mood: 'Радость' },
    { minutes: 20 },
    { links: ['https://example.org'] },
    { questions: ['Где макет?'] },
    { achievements: ['Готов прототип'] },
  ])
    expect(keepDraft('new', { ...entry, ...patch })).toBe(true)
})

it('при открытии из проекта не меняет другой черновик, не путает его с чатом и не дублирует при возврате', () => {
  const project = 'д'.repeat(150)
  const selected = { ...emptyEntry(), project, text: 'Версия для планшета' }
  const drafts = {
    new: { ...emptyEntry(), project: 'Другой проект', text: 'Сохранить меня' },
    bot: { ...selected, id: 'chat' },
  }
  const key = projectDraftKey(drafts, project)
  expect(key).toMatch(/^project:/)
  const next = { ...drafts, [key]: selected }
  validateDrafts(next)
  expect(projectDraftKey(next, project)).toBe(key)
  expect(projectDraftKey({ [key]: selected }, project)).toBe(key)
  expect(projectDraftKey(next, 'Другой проект')).toBe('new')
  expect(visibleDraft(next, 'new')).toEqual(drafts.new)
  expect(projectDraftKey({}, project)).toBe('new')
})

it('заменяет автоподсказки после перезагрузки и не переносит их на карту и в портфолио', () => {
  const manual = { ...emptyEntry('2024-02-12'), text: 'Опубликовал старый макет', tasks: ['Верстка'] }
  const initial = analyzeDraft(manual, {
    ...emptyEntry(),
    tasks: ['Вёрстка!', 'Старый шаг'],
    achievements: ['Старый макет'],
    skills: ['Figma'],
    questions: ['Где макет?'],
  })
  expect(initial.tasks).toEqual(['Верстка', 'Старый шаг'])
  const edited = editDraft(initial, { tasks: ['Верстка', 'Ручная правка'] })
  const data = freshData()
  data.drafts.new = edited
  validateDrafts(data.drafts)
  const reopened = dataSchema.parse(JSON.parse(JSON.stringify(data))).drafts.new
  const changed = editDraft(reopened, { text: 'Изучил TypeScript' })
  expect(changed).toMatchObject({
    tasks: ['Верстка', 'Ручная правка'],
    achievements: [],
    skills: [],
    questions: [],
    questionIds: [],
  })
  const updated = analyzeDraft(changed, { ...emptyEntry(), skills: ['TypeScript'] })
  const entry = prepareEntry(updated, [], [])
  expect(validEntry(entry)).toBe(true)
  expect(entry).not.toHaveProperty('suggested')
  expect(entry).not.toHaveProperty('skipped')
  const saved = dataSchema.parse({ ...data, entries: [entry], drafts: {} })
  const range = monthRange('2024-02')
  const sources = portfolioSources(saved, report(saved, range))
  expect(buildJourney(saved).some((m) => m.kind === 'achievement')).toBe(false)
  const text = portfolioText(sources, [], range, formats[1])
  expect(text).toContain('Ручная правка')
  expect(text).toContain('TypeScript')
  expect(text).not.toMatch(/старый|Figma/i)
  expect(editDraft(entry, { text: 'Ещё одна правка' }).skills).toEqual(['TypeScript'])
})

it('при повторе не возвращает отклонённое и не трогает ручные вопросы и их идентификаторы', () => {
  const draft = { ...emptyEntry(), text: 'Проверка', questions: ['Первый'], questionIds: ['known'] }
  const result = {
    ...emptyEntry(),
    tasks: ['Авто'],
    questions: ['Лишний', 'Уточнить', 'Удалится при отмене'],
  }
  const first = analyzeDraft(draft, result)
  const kept = first.questionIds[2]
  const removed = editDraft(
    first,
    {
      questions: [draft.questions[0], 'Уточнить', 'Удалится при отмене'],
      questionIds: ['known', kept, first.questionIds[3]],
    },
    1,
  )
  const corrected = editDraft(removed, { questions: ['Первый', 'Исправлено', 'Удалится при отмене'] })
  const retried = analyzeDraft(corrected, { ...result, tasks: ['Новый вариант'] })
  expect(retried.tasks).toEqual(['Новый вариант'])
  expect(retried.questions).toEqual(['Первый', 'Исправлено', 'Удалится при отмене'])
  const cancelled = manualDraft(retried)
  expect(cancelled.questions).toEqual(['Первый', 'Исправлено'])
  expect(cancelled.questionIds).toEqual(['known', kept])
  expect(cancelled.tasks).toEqual([])
  expect(recallDraft(retried, ['', 'Задача из ответа']).tasks).toEqual(['Задача из ответа'])
  validateDrafts({ new: retried })
  expect(validEntry(retried)).toBe(false)
  expect(validEntry({ ...retried, suggested: { tasks: [2] } }, true)).toBe(false)
  expect(validEntry({ ...retried, skipped: { id: ['bad'] } }, true)).toBe(false)
})
