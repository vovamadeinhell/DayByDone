import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetSdk } from 'sdk'
import openDiary from '../tgcloud/endpoints/openDiary.js'
import saveDiary from '../tgcloud/endpoints/saveDiary.js'
import { diffData, validEntry, validateDrafts } from '../tgcloud/lib/protocol.js'
import { dueFor } from '../tgcloud/lib/botTime.js'
import { freshData } from '../src/demo'
import { emptyEntry, issueKey } from '../src/model'
import { dataSchema } from '../src/validation'
import { identifyQuestions } from '../src/journalQuestions'
import { prepareEntry, repairAnalysis, skillError, validateDraft } from '../src/journalLogic'
import { reminderWindow } from '../src/journeyReminder'
import { changeEntry, flushCloud, openCloud, useApp } from '../src/store'

const ctx = { initData: { user: { id: 8989 } } }
const day = '2024-01-01'
const note = { ...emptyEntry(day), text: 'Проверил отчёт' }
beforeEach(resetSdk)
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('Сохранность вопросов', () => {
  it('после очистки старых итогов и переименования сохраняет ответ, связь, дату и напоминание в SQLite', async () => {
    const raw = JSON.stringify({ question: 'Как сохранить отчёт?' })
    const entry = { ...note, questions: [raw] }
    const solution = { ...emptyEntry('2024-01-03'), text: 'Экспорт', solutions: ['Добавил CSV'] }
    const answer = {
      status: 'solved',
      solution: 'Добавил CSV',
      solvedAt: solution.date,
      solutionEntryId: solution.id,
      remind: '2024-01-02',
    }
    let snapshot = await openDiary({}, ctx)
    async function commit(next) {
      await saveDiary(
        {
          revision: snapshot.revision,
          requestId: crypto.randomUUID(),
          patch: diffData(snapshot.data, next),
        },
        ctx,
      )
      snapshot = await openDiary({}, ctx)
      return dataSchema.parse(snapshot.data)
    }
    let data = await commit({
      ...snapshot.data,
      entries: [solution, entry],
      issues: { [issueKey(entry.id, raw)]: answer },
    })
    expect(data.entries.find((e) => e.id === entry.id)).not.toHaveProperty('questionIds')
    let id
    for (const title of ['Как сохранить отчёт?', 'Как экспортировать отчёт?']) {
      const previous = data.entries.find((e) => e.id === entry.id)
      const draft = repairAnalysis(identifyQuestions(previous))
      expect(draft.questions).toEqual(['Как сохранить отчёт?'])
      id ??= draft.questionIds[0]
      const edited = prepareEntry({ ...draft, questions: [title] }, data.entries, data.projects)
      data = await commit({ ...snapshot.data, ...changeEntry(data, entry.id, edited) })
      expect(data.issues).toEqual({ [issueKey(entry.id, title)]: answer })
      expect(data.entries.find((e) => e.id === entry.id)).toMatchObject({
        questions: [title],
        questionIds: [id],
      })
    }
  })

  it('переносит ответы при обмене заголовками и не присваивает чужой ответ новому вопросу', () => {
    const entry = { ...note, questions: ['А', 'Б'] }
    const first = { status: 'working', remind: '2024-03-10' }
    const second = { status: 'solved', solution: 'Ответ' }
    const key = (q) => issueKey(entry.id, q)
    const data = { ...freshData(), entries: [entry], issues: { [key('А')]: first, [key('Б')]: second } }
    const draft = identifyQuestions(entry)
    const swap = changeEntry(data, entry.id, { ...draft, questions: ['Б', 'А'] })
    expect(swap.issues).toEqual({ [key('А')]: second, [key('Б')]: first })
    const next = prepareEntry(
      { ...draft, questions: ['', 'Б', 'В'], questionIds: [...draft.questionIds, 'new'] },
      data.entries,
      [],
    )
    expect(next.questionIds).toEqual([draft.questionIds[1], 'new'])
    expect(changeEntry(data, entry.id, next).issues).toEqual({ [key('Б')]: second })
    expect(validEntry({ ...entry, questionIds: ['a', 'a'] })).toBe(false)
    expect(validEntry({ ...entry, questionIds: ['a'] })).toBe(false)
  })
})

describe('Время напоминания по часовому поясу профиля', () => {
  const profile = { ...freshData().profile, zone: 'Europe/Moscow', notifications: true }
  const at = (time) => new Date('2024-02-29T' + time + ':00+03:00')
  it('отличает время повторной попытки от ближайшей отправки', () => {
    expect(reminderWindow(profile, true, at('08:59'))).toMatchObject({
      earliest: '2024-02-29',
      time: '09:00',
    })
    expect(dueFor(profile, at('09:04'))).toContain('questions')
    expect(dueFor(profile, at('09:05'))).not.toContain('questions')
    for (const time of ['09:00', '09:04', '09:05'])
      expect(reminderWindow(profile, true, at(time)).earliest).toBe('2024-03-01')
  })
  it('учитывает конец тихих часов и не обещает недоступную отправку', () => {
    const quiet = { ...profile, quiet: true, quietStart: '22:30', quietEnd: '09:04' }
    expect(reminderWindow(quiet, true, at('09:03'))).toMatchObject({ earliest: '2024-02-29', time: '09:04' })
    expect(dueFor(quiet, at('09:03'))).not.toContain('questions')
    expect(dueFor(quiet, at('09:04'))).toContain('questions')
    for (const settings of [
      { ...quiet, quietEnd: '09:05' },
      { ...profile, notifications: false },
    ])
      expect(reminderWindow(settings, true, at('10:00'))).toMatchObject({
        earliest: '2024-02-29',
        time: undefined,
      })
  })
})

describe('Поля и автосохранение', () => {
  it('применяет один предел длины навыка и в редакторе, и на сервере', () => {
    const valid = { ...note, skills: ['SQL', 'я'.repeat(120)] }
    expect(validateDraft(valid)).toBeUndefined()
    expect(validEntry(valid)).toBe(true)
    const invalid = { ...note, skills: ['SQL', 'я'.repeat(121)] }
    expect(validateDraft(invalid)).toMatch(/Навык №2.*121.*120/)
    expect(validEntry(invalid)).toBe(false)
    expect(skillError(Array(33).fill('x'))).toContain('32')
    expect(prepareEntry({ ...note, skills: ['Учёт   затрат', 'учет затрат.'] }, [], []).skills).toHaveLength(
      1,
    )
  })
  it('при вводе проверяет только черновики, сохраняя ограничения на поля, ключи и количество', async () => {
    vi.useFakeTimers()
    const call = vi.fn((name, packet, done) =>
      done(
        null,
        name === 'openDiary'
          ? { revision: 1, data: { ...freshData(), entries: [note] }, start: 'journal', aiAvailable: false }
          : { revision: 2 },
      ),
    )
    vi.stubGlobal('window', { Telegram: { WebApp: { initData: 'test', Serverless: { call } } } })
    await openCloud()
    useApp.setState({ mode: 'telegram' })
    const { data, update } = useApp.getState()
    const read = vi.fn(() => note.text)
    Object.defineProperty(data.entries[0], 'text', { get: read })
    expect(await update({ drafts: { new: note } })).toBe(true)
    await flushCloud()
    expect(call.mock.calls[1][1].patch).toEqual({ draftChanges: { put: { new: note }, drop: [] } })
    expect(read).not.toHaveBeenCalled()
    for (const drafts of [
      { new: { ...note, skills: ['x'.repeat(121)] } },
      { constructor: note },
      Object.fromEntries(Array.from({ length: 129 }, (_, i) => [String(i), note])),
    ]) {
      expect(() => validateDrafts(drafts)).toThrow('INVALID_INPUT')
      expect(await update({ drafts })).toBe(false)
    }
    expect(await update({ drafts: {}, entries: [{ ...note, minutes: -1 }] })).toBe(false)
  })
})
