import { expect, it } from 'vitest'
import { emptyEntry } from '../src/model'
import { keepDraft, projectDraftKey, visibleDraft } from '../src/entryDrafts'
import { recallDraft } from '../src/journalLogic'
import { validateDrafts } from '../tgcloud/lib/protocol.js'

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
