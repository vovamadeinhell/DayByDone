import { beforeEach, describe, expect, it, vi } from 'vitest'
import { db, resetDb } from './sdk-db.js'
import {
  loadUser,
  readUserIfPresent,
  saveUser,
  eraseUser,
  listUsers,
  recordUsage,
} from '../tgcloud/lib/repository.js'
import { tables } from '../tgcloud/lib/relations.js'
import { demoData } from '../src/demo'
import { emptyEntry } from '../src/model'

const a = { id: 420100000001, first_name: 'Александр' },
  b = { id: 807000000001, first_name: 'Анна' }
const day = '2026-07-23'
beforeEach(() => {
  vi.restoreAllMocks()
  resetDb()
})

describe('Telegram SQLite', () => {
  it('создаёт профиль без согласия на ИИ, умеет читать страницы пользователей', async () => {
    const { data } = await loadUser(a)
    expect(data.profile).toMatchObject({ name: 'Александр', ai: false, ideas: false, notifications: false })
    await loadUser(b)
    expect((await listUsers(0, 1)).map((x) => x.id)).toEqual([a.id])
    expect((await listUsers(a.id, 1)).map((x) => x.id)).toEqual([b.id])
    await expect(loadUser({ id: '1' })).rejects.toThrow('UNAUTHORIZED')
  })
  it('переносит 90 дней и отчёты, выдаёт полную структуру включая черновики', async () => {
    const { revision } = await loadUser(a)
    const data = demoData(day)
    data.drafts.bot = { ...emptyEntry(day), text: "Что дальше? — кавычки ‘ и ' и Unicode ☕" }
    data.levels = { Git: 'Базовый' }
    data.plan = ['Проверить сценарий']
    data.dismissed = ['Другой сценарий']
    data.onboarded = true
    const saved = await saveUser(a, data, revision)
    const restored = await loadUser(a)
    expect(restored.revision).toBe(saved.revision)
    expect(restored.data).toEqual(data)
    expect(await db.get('SELECT count(*) AS n FROM daily_summaries')).toMatchObject({ n: 61 })
    expect(
      await db.get("SELECT sum(entry_count) AS n,sum(award_count) AS a FROM reports WHERE kind='week'"),
    ).toMatchObject({ n: 68, a: 15 })
    expect(await db.get('SELECT count(*) AS n FROM milestone_sources')).toMatchObject({ n: 15 })
    // Do not rewrite journal rows to save a draft.
    restored.data.drafts.bot.text = 'Ответ завтра'
    const calls = vi.spyOn(db, 'run')
    await saveUser(a, restored.data, restored.revision)
    expect(calls.mock.calls.every(([sql]) => !sql.includes('journal_entries'))).toBe(true)
    expect((await loadUser(a)).data.drafts.bot.text).toBe('Ответ завтра')
  })
  it('сохраняет связи и удаляет старые выводы после исправления записи', async () => {
    const { data, revision } = await loadUser(a)
    const sample = {
      ...emptyEntry(day),
      text: 'Заметка',
      skills: ['Figma'],
      achievements: ['Первый проект'],
      questions: ['Вопрос'],
      next: ['Идея'],
    }
    data.entries = [sample, { ...sample, id: 'second' }]
    const first = await saveUser(a, data, revision)
    expect(await db.get('SELECT count(*) AS n FROM milestones')).toMatchObject({ n: 1 })
    expect(await db.get('SELECT count(*) AS n FROM milestone_sources')).toMatchObject({ n: 2 })
    data.entries = [{ ...emptyEntry(day), id: 'second', text: 'Исправление' }]
    await saveUser(a, data, first.revision)
    for (const table of [
      'skills',
      'entry_skills',
      'achievements',
      'open_questions',
      'recommendations',
      'milestones',
      'milestone_sources',
    ]) {
      expect(await db.get('SELECT count(*) AS n FROM ' + table)).toMatchObject({ n: 0 })
    }
    expect((await loadUser(a)).data).toEqual(data)
  })
  it('отклоняет одновременную запись с уже использованной ревизией', async () => {
    const { data, revision } = await loadUser(a)
    const trials = await Promise.allSettled(
      ['A', 'B'].map((title) => saveUser(a, { ...data, plan: [title] }, revision)),
    )
    expect(trials.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    expect(trials.find((r) => r.status === 'rejected')?.reason.message).toBe('CONFLICT')
    expect((await loadUser(a)).data.plan).toHaveLength(1)
    await expect(eraseUser(a, revision)).rejects.toThrow('CONFLICT')
  })
  it('дочитывает прерванное изменение до публикации результата', async () => {
    const { revision } = await loadUser(a)
    const run = db.run.bind(db)
    const spy = vi.spyOn(db, 'run').mockImplementation(async (sql, params) => {
      if (sql.includes('INTO achievements')) throw Error('stopped')
      return run(sql, params)
    })
    const data = demoData(day)
    await expect(saveUser(a, data, revision)).rejects.toThrow('stopped')
    spy.mockRestore()
    expect((await loadUser(a)).data).toEqual(data)
    expect((await db.get('SELECT pending FROM users')).pending).toBeNull()
  })
  it('завершает прерванное удаление, не создавая профиль при фоновом чтении', async () => {
    const { data, revision } = await loadUser(a)
    data.entries = [{ ...emptyEntry(day), text: 'Личная запись' }]
    const saved = await saveUser(a, data, revision)
    const run = db.run.bind(db)
    const spy = vi.spyOn(db, 'run').mockImplementation(async (sql, params) => {
      if (sql.includes('DELETE FROM journal_entries')) throw Error('stopped')
      return run(sql, params)
    })
    await expect(eraseUser(a, saved.revision)).rejects.toThrow('stopped')
    spy.mockRestore()
    expect(await listUsers()).toEqual([])
    expect(await readUserIfPresent(a.id)).toBeNull()
    expect(await db.get('SELECT count(*) AS n FROM journal_entries')).toMatchObject({ n: 0 })
    expect(await db.get('SELECT count(*) AS n FROM users')).toMatchObject({ n: 0 })
    await expect(saveUser(a, data, saved.revision)).rejects.toThrow('CONFLICT')
  })
  it('ограничивает все режимы ИИ общим суточным лимитом, изолирует пользователей и удаляет данные', async () => {
    const sample = demoData(day)
    const { revision } = await saveUser(a, sample, (await loadUser(a)).revision)
    const copy = { ...sample, entries: sample.entries.map((e) => ({ ...e, text: 'Текст Анны' })) }
    await saveUser(b, copy, (await loadUser(b)).revision)
    const quota = await Promise.all(
      ['ask', 'analyze', 'suggest', 'ask'].map((kind) => recordUsage(a.id, kind, day, 2)),
    )
    expect(quota.filter(Boolean)).toHaveLength(2)
    expect(await recordUsage(a.id, 'ask', '2026-07-24', 2)).toBe(true)
    expect(await recordUsage(b.id, 'ask', day, 2)).toBe(true)
    expect((await loadUser(a)).data).toEqual(sample)
    await eraseUser(a, revision)
    for (const table of [...tables, 'users', 'ai_usage']) {
      expect(
        await db.get('SELECT count(*) AS n FROM ' + table + ' WHERE user_id=:id', { ':id': a.id }),
      ).toMatchObject({ n: 0 })
    }
    expect((await loadUser(b)).data).toEqual(copy)
    expect(await readUserIfPresent(a.id)).toBeNull()
    await expect(saveUser(a, sample, revision)).rejects.toThrow('CONFLICT')
    const recreated = await loadUser(a)
    expect(recreated.revision).not.toEqual(revision)
    expect(recreated.data.entries).toEqual([])
  })
})
