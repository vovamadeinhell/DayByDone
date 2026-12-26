import { beforeEach, afterEach, describe, it, expect, vi } from 'vitest'
import { db, kv, resetSdk } from 'sdk'
import { linkButtons } from '../server/runtime.mjs'
import { emptyEntry } from '../src/model'
import { navigateFromBot } from '../src/telegram'
import { diffData, applyDiff } from '../tgcloud/lib/protocol.js'
import saveDiary from '../tgcloud/endpoints/saveDiary.js'
import openDiary from '../tgcloud/endpoints/openDiary.js'
import { resumeInterruptedWrites } from '../tgcloud/lib/repository.js'
const ctx = { initData: { user: { id: 335, first_name: 'Тест' } } }
const entry = { ...emptyEntry('2026-02-01'), id: 'entry', text: 'макет' }
beforeEach(() => resetSdk())
afterEach(() => vi.restoreAllMocks())
describe('Повторное сохранение', () => {
  it.each(['rows', 'receipt', 'finish'])('возвращает ту же версию при сбое на этапе %s', async (stage) => {
    const { revision } = await openDiary({}, ctx)
    const request = { revision, requestId: 'retry_000000', patch: { upsert: [entry] } }
    const execute = db.run.bind(db)
    let pending = true
    if (stage === 'receipt') vi.spyOn(kv, 'set').mockRejectedValueOnce(Error('SQLITE_BUSY'))
    else
      vi.spyOn(db, 'run').mockImplementation(async (sql, params) => {
        if (
          pending &&
          sql.startsWith(
            stage === 'rows' ? 'INSERT OR REPLACE INTO journal_entries' : 'UPDATE users SET pending=NULL',
          )
        ) {
          pending = false
          throw Error('SQLITE_BUSY')
        }
        return execute(sql, params)
      })
    await expect(saveDiary(request, ctx)).rejects.toMatchObject({ parameters: { code: 'UNAVAILABLE' } })
    expect(await saveDiary(request, ctx)).toEqual({ revision: revision + 1 })
    expect((await openDiary({}, ctx)).data.entries).toEqual([entry])
    await expect(saveDiary({ ...request, requestId: 'another_000' }, ctx)).rejects.toMatchObject({
      parameters: { code: 'CONFLICT' },
    })
  })
  it('повтор одной автозаписи после сбоя не теряет следующий ввод', async () => {
    const { revision } = await openDiary({}, ctx)
    const body = {
      revision,
      requestId: 'autosave_000',
      patch: { draftChanges: { put: { new: entry }, drop: [] } },
    }
    vi.spyOn(kv, 'set').mockRejectedValueOnce(Error('SQLITE_BUSY'))
    await expect(saveDiary(body, ctx)).rejects.toMatchObject({ parameters: { code: 'UNAVAILABLE' } })
    await resumeInterruptedWrites()
    expect(await db.all('SELECT user_id FROM users WHERE pending IS NOT NULL')).toHaveLength(0)
    const saved = await saveDiary(body, ctx)
    expect(saved.revision).toBe(revision + 1)
    const updated = { ...entry, text: 'дописано' }
    await saveDiary(
      { ...saved, requestId: 'autosave_001', patch: { draftChanges: { put: { new: updated }, drop: [] } } },
      ctx,
    )
    expect((await openDiary({}, ctx)).data.drafts).toEqual({ new: updated })
  })
  it('не читает длинный дневник при совпадении версии и записи одиночного изменения черновика', async () => {
    const { data, revision: base } = await openDiary({}, ctx)
    const large = {
      ...data,
      drafts: Object.fromEntries(
        Array.from({ length: 66 }, (_, i) => ['d' + i, { ...entry, text: 'я'.repeat(16000) }]),
      ),
    }
    expect(Buffer.byteLength(JSON.stringify(large.drafts))).toBeGreaterThan(2 * 1024 * 1024)
    let revision = base
    // Seed the real rows in two packets, each within the HTTP limit.
    for (const start of [0, 33]) {
      const put = Object.fromEntries(Object.entries(large.drafts).slice(start, start + 33))
      const saved = await saveDiary(
        { revision, requestId: 'seed_batch_' + start, patch: { draftChanges: { put, drop: [] } } },
        ctx,
      )
      revision = saved.revision
    }
    const changed = { ...large, drafts: { ...large.drafts, d3: entry } }
    const patch = diffData(large, changed)
    expect(Buffer.byteLength(JSON.stringify(patch))).toBeLessThan(2048)
    expect(applyDiff(large, patch)).toEqual(changed)
    const getAll = vi.spyOn(db, 'all')
    expect((await openDiary({ revision }, ctx)).data).toBeNull()
    expect(getAll).not.toHaveBeenCalled()
    const saved = await saveDiary({ revision, patch, requestId: 'one_draft' }, ctx)
    expect(getAll.mock.calls.every(([sql]) => sql.startsWith('SELECT row_key FROM drafts'))).toBe(true)
    const state = await openDiary({}, ctx)
    expect(state.data.drafts).toEqual(changed.drafts)
    const drop = diffData(state.data, { ...state.data, drafts: {} })
    expect(drop.draftChanges.drop).toHaveLength(66)
    await saveDiary({ ...saved, patch: drop, requestId: 'remove_draft' }, ctx)
    expect((await openDiary({}, ctx)).data.drafts).toEqual({})
  })
  it('не принимает смешанные форматы, неверные ключи или слишком много черновиков', async () => {
    const { revision } = await openDiary({}, ctx)
    const put = Object.fromEntries(Array.from({ length: 128 }, (_, i) => ['k' + i, entry]))
    const saved = await saveDiary(
      { revision, patch: { draftChanges: { put, drop: [] } }, requestId: 'all_drafts' },
      ctx,
    )
    for (const patch of [
      { draftChanges: { put: { new: entry }, drop: [] } },
      { drafts: {}, draftChanges: { put: {}, drop: ['k0'] } },
      { draftChanges: { put: { constructor: entry }, drop: [] } },
      { draftChanges: { put: { k1: entry }, drop: ['k1'] } },
    ]) {
      await expect(saveDiary({ ...saved, patch, requestId: 'invalid_key' }, ctx)).rejects.toMatchObject({
        parameters: { code: 'INVALID_INPUT' },
      })
    }
    expect(Object.keys((await openDiary({}, ctx)).data.drafts)).toHaveLength(128)
  })
})
it('открывает даты автоотчёта из ссылки, в том числе спустя месяц', () => {
  const bot = { username: 'DemoDiaryBot' }
  for (const [panel, id] of [
    ['week', '2026-05-25'],
    ['wrapped', '2026-05-01'],
  ]) {
    const url = 'https://t.me/DemoDiaryBot?startapp=' + panel + '_' + id
    const button = linkButtons(
      { reply_markup: { inline_keyboard: [[{ text: 'Итог', url }]] } },
      bot,
      'https://example.org',
    ).reply_markup.inline_keyboard[0][0]
    const route = new URL(button.web_app.url).searchParams.get('screen')
    expect(navigateFromBot(route, {}).layers).toEqual([{ panel, id }])
  }
  expect(navigateFromBot('week_2026-02-31', {}).layers).toEqual([])
})
