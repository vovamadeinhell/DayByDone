import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fetch, kv, resetSdk } from 'sdk'
import openDiary from '../tgcloud/endpoints/openDiary.js'
import saveDiary from '../tgcloud/endpoints/saveDiary.js'
import deleteDiary from '../tgcloud/endpoints/deleteDiary.js'
import assistant from '../tgcloud/endpoints/assistant.js'
import { readUserIfPresent } from '../tgcloud/lib/repository.js'
import { applyDiff, diffData } from '../tgcloud/lib/protocol.js'
import { selectContext } from '../tgcloud/lib/context.js'
import { emptyEntry, issueKey } from '../src/model'
import { DiarySync, callEndpoint, navigateFromBot, snapshot } from '../src/telegram'

const alice = { id: 101010, first_name: 'Алиса' },
  bob = { id: 202020, first_name: 'Борис' }
const ctx = { initData: { user: alice, start_param: 'journal' } }
const other = { initData: { user: bob } }
const day = '2026-07-24'
const entry = { ...emptyEntry(day), id: 'one', text: 'Собрала прототип' }
const requestId = 'request_001'
const packet = (revision, patch) => ({ revision, patch, requestId })
const failure = (code) => ({ type: 'ENDPOINT_ERROR', parameters: { code } })

async function mockRelay(answer) {
  await kv.set('gigachat.config', {
    version: 'test',
    relay: 'https://example.test/v1/chat/completions',
    token: 'x'.repeat(40),
    dailyLimit: 5,
  })
  fetch.mockResolvedValueOnce({
    ok: true,
    status: 200,
    json: async () => ({
      choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(answer) } }],
    }),
  })
}

beforeEach(() => resetSdk())
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('Telegram Serverless', () => {
  it('использует только личность и start_param из проверенного контекста платформы', async () => {
    for (const handler of [openDiary, saveDiary, deleteDiary, assistant]) {
      await expect(handler({ user: alice }, {})).rejects.toMatchObject(failure('UNAUTHORIZED'))
      await expect(handler({}, { initData: { user: { ...alice, is_bot: true } } })).rejects.toMatchObject(
        failure('UNAUTHORIZED'),
      )
      await expect(handler({ userId: bob.id }, ctx)).rejects.toMatchObject(failure('INVALID_INPUT'))
      await expect(handler({ user: bob }, ctx)).rejects.toMatchObject(failure('INVALID_INPUT'))
    }
    expect(await readUserIfPresent(alice.id)).toBeNull()
    const result = await openDiary({ start_param: 'settings' }, ctx)
    expect(result).toMatchObject({
      start: 'journal',
      data: { profile: { name: alice.first_name, ai: false } },
      aiAvailable: false,
    })
    expect(await readUserIfPresent(bob.id)).toBeNull()
  })
  it('отклоняет устаревшие изменения, распознаёт повтор после потери ответа и разделяет дневники', async () => {
    const a = await openDiary({}, ctx)
    const b = await openDiary({}, other)
    const body = packet(a.revision, { upsert: [entry] })
    const saved = await saveDiary(body, ctx)
    expect(await saveDiary(body, ctx)).toEqual(saved)
    expect((await openDiary(saved, ctx)).data).toBeNull()
    await expect(saveDiary({ ...body, requestId: 'another_id' }, ctx)).rejects.toMatchObject(
      failure('CONFLICT'),
    )
    await saveDiary(packet(b.revision, { upsert: [{ ...entry, text: 'Личный текст Бориса' }] }), other)
    expect((await openDiary({}, ctx)).data.entries).toEqual([entry])
    expect((await openDiary({}, other)).data.entries[0].text).toBe('Личный текст Бориса')
    await expect(deleteDiary(saved, ctx)).rejects.toMatchObject(failure('INVALID_INPUT'))
    await expect(deleteDiary({ revision: a.revision, confirm: 'DELETE' }, ctx)).rejects.toMatchObject(
      failure('CONFLICT'),
    )
    await kv.set('bot:mode:' + alice.id, 'draft')
    expect(await deleteDiary({ ...saved, confirm: 'DELETE' }, ctx)).toEqual({ deleted: true })
    expect(await kv.get('bot:mode:' + alice.id)).toBeNull()
    await expect(saveDiary(packet(saved.revision, { plan: ['Повтор'] }), ctx)).rejects.toMatchObject(
      failure('CONFLICT'),
    )
    expect(await readUserIfPresent(alice.id)).toBeNull()
    expect((await openDiary({}, other)).data.entries[0].text).toBe('Личный текст Бориса')
  })
  it('ограничивает частоту по пользователю и восстанавливает доступ через минуту', async () => {
    vi.useFakeTimers()
    const a = await openDiary({}, ctx)
    const b = await openDiary({}, other)
    for (let i = 0; i < 4; i++)
      await expect(deleteDiary({ revision: a.revision }, ctx)).rejects.toMatchObject(failure('INVALID_INPUT'))
    const remove = { revision: a.revision, confirm: 'DELETE' }
    await expect(deleteDiary(remove, ctx)).rejects.toMatchObject(failure('RATE_LIMIT'))
    expect(await deleteDiary({ revision: b.revision, confirm: 'DELETE' }, other)).toEqual({ deleted: true })
    await vi.advanceTimersByTimeAsync(61000)
    expect(await deleteDiary(remove, ctx)).toEqual({ deleted: true })
  })
  it('требует явного согласия на GigaChat, не вызывает сеть без ключа, отдельно отключает идеи', async () => {
    const { data, revision } = await openDiary({}, ctx)
    const ask = { action: 'ask', text: 'Что я сделала?', requestId }
    await expect(assistant({ ...ask, profile: { ai: true } }, ctx)).rejects.toMatchObject(
      failure('AI_DISABLED'),
    )
    const body = packet(revision, { profile: { ...data.profile, ai: true } })
    await expect(saveDiary(body, ctx)).rejects.toMatchObject(failure('INVALID_INPUT'))
    expect((await openDiary({}, ctx)).data.profile.ai).toBe(false)
    const enabled = await saveDiary({ ...body, consent: 'gigachat-v1' }, ctx)
    expect((await assistant(ask, ctx)).sourceIds).toEqual([])
    await expect(assistant({ action: 'suggest', requestId }, ctx)).rejects.toMatchObject(
      failure('AI_DISABLED'),
    )
    await expect(assistant({ action: 'analyze', text: entry.text, requestId }, ctx)).rejects.toMatchObject(
      failure('AI_UNAVAILABLE'),
    )
    const saved = await saveDiary(packet(enabled.revision, { profile: data.profile, upsert: [entry] }), ctx)
    await expect(assistant(ask, ctx)).rejects.toMatchObject(failure('AI_DISABLED'))
    expect((await openDiary({}, ctx)).data.entries).toEqual([entry])
    await deleteDiary({ ...saved, confirm: 'DELETE' }, ctx)
    await expect(assistant(ask, ctx)).rejects.toMatchObject(failure('AI_DISABLED'))
    expect(await readUserIfPresent(alice.id)).toBeNull()
    expect(fetch).not.toHaveBeenCalled()
  })
  it('берёт контекст вопроса из сохранённых записей владельца и отклоняет повторный запрос', async () => {
    const answer = { text: 'Собран прототип', sourceIds: [entry.id] }
    await mockRelay(answer)
    const { revision, data, aiAvailable } = await openDiary({}, ctx)
    expect(aiAvailable).toBe(true)
    const update = packet(revision, { upsert: [entry], profile: { ...data.profile, ai: true } })
    await saveDiary({ ...update, consent: 'gigachat-v1' }, ctx)
    const body = {
      action: 'ask',
      requestId,
      text: 'Что нового?',
      context: { entries: [{ ...entry, text: 'Подмена' }] },
    }
    expect(await assistant(body, ctx)).toEqual(answer)
    await expect(assistant(body, ctx)).rejects.toMatchObject(failure('AI_REPLAY'))
    expect(fetch).toHaveBeenCalledTimes(1)
    const { messages } = JSON.parse(fetch.mock.calls[0][1].body)
    const payload = JSON.parse(messages.find((m) => m.role === 'user').content)
    expect(payload.context.entries).toMatchObject([{ id: entry.id, text: entry.text }])
    expect(JSON.stringify(payload)).not.toContain(alice.first_name)
  })
  it('скрывает отклонённые и запланированные идеи и не меняет дневник по ответу ИИ', async () => {
    const ideas = ['Записать демо', 'Выложить макет', 'Собрать отзывы'].map((title) => ({
      title,
      reason: 'Прототип готов',
      minutes: 10,
      source: entry.id,
    }))
    await mockRelay({ ideas })
    const { revision, data } = await openDiary({}, ctx)
    const update = packet(revision, {
      profile: { ...data.profile, ai: true, ideas: true },
      upsert: [entry],
      plan: [ideas[0].title],
      dismissed: [ideas[1].title],
    })
    await saveDiary({ ...update, consent: 'gigachat-v1' }, ctx)
    const before = await readUserIfPresent(alice.id)
    expect(await assistant({ action: 'suggest', requestId }, ctx)).toEqual([ideas[2]])
    expect(await readUserIfPresent(alice.id)).toEqual(before)
  })
})

describe('Протокол Mini App', () => {
  it('передаёт только изменения, обновляет запись и удаляет запись по ID', async () => {
    const { data } = await openDiary({}, ctx)
    const second = { ...entry, id: 'two', date: '2026-07-23' }
    const base = { ...data, entries: [entry, second] }
    const draft = { ...base, drafts: { bot: { ...emptyEntry(day), text: 'Черновик' } } }
    expect(diffData(base, draft)).toEqual({ draftChanges: { put: draft.drafts, drop: [] } })
    expect(applyDiff(base, diffData(base, draft))).toEqual(draft)
    const next = { ...draft, entries: [{ ...entry, text: 'Исправление' }] }
    const delta = diffData(draft, next)
    expect(delta).toEqual({ upsert: next.entries, remove: [second.id] })
    expect(applyDiff(draft, delta)).toEqual(next)
    expect(base.entries).toEqual([entry, second])
  })
  it('отвергает неверные поля, даты, дубликаты, опасные ссылки и потерянные связи до записи', async () => {
    const { data, revision } = await openDiary({}, ctx)
    const wrong = (changes) => ({ upsert: [{ ...entry, ...changes }] })
    for (const patch of [
      {},
      { userId: bob.id },
      { upsert: [entry, entry] },
      { profile: { ...data.profile, time: '25:10' } },
      wrong({ date: '2026-02-30' }),
      wrong({ text: 'д'.repeat(16001) }),
      wrong({ minutes: -1 }),
      wrong({ links: ['javascript:alert(1)'] }),
      wrong({ links: ['https://:'] }),
      wrong({ pinned: ['Нет достижения'] }),
      wrong({ project: 'Неизвестный' }),
      { issues: { bad: { status: 'open' } } },
      { levels: JSON.parse('{"__proto__":"a"}') },
    ]) {
      await expect(
        saveDiary(packet(revision, patch), ctx),
        JSON.stringify(patch).slice(0, 80),
      ).rejects.toMatchObject(failure('INVALID_INPUT'))
    }
    expect(await readUserIfPresent(alice.id)).toEqual({ data, revision })
  })
  it('проверяет ссылки и в изоляте без глобального URL', async () => {
    const { data } = await openDiary({}, ctx)
    vi.stubGlobal('URL', undefined)
    const save = (link) => applyDiff(data, { upsert: [{ ...entry, links: [link] }] })
    const valid = 'https://пример.рф:443/статья?a=b'
    expect(save(valid).entries[0].links).toEqual([valid])
    for (const link of ['https://:', 'https://host:99999', 'https://bad host/', 'data:text/plain,x']) {
      expect(() => save(link)).toThrow('INVALID_INPUT')
    }
  })
  it('выбирает до шести релевантных записей без ссылок, настроения, выходных и черновиков', async () => {
    const { data } = await openDiary({}, ctx)
    const recent = Array.from({ length: 8 }, (_, i) => ({
      ...entry,
      id: 'recent' + i,
      date: '2026-07-2' + i,
    }))
    const relevant = {
      ...entry,
      id: 'study',
      date: '2026-07-12',
      text: 'я'.repeat(1000),
      knowledge: ['SQL', 'JS', 'Python', 'CSS'],
      next: ['Скрытая идея', 'Прочесть книгу'],
      questions: ['Закрыт', 'Скрыт', 'Открыт'],
      mood: 'Тревога',
      links: ['https://example.test/private'],
    }
    const rows = selectContext(
      {
        ...data,
        profile: {
          ...data.profile,
          goals: [
            { id: 'a', title: 'В работе' },
            { id: 'b', title: 'Готово', done: day },
          ],
        },
        drafts: { bot: { ...entry, text: 'Черновик' } },
        dismissed: ['Скрытая идея'],
        issues: {
          [issueKey('study', 'Закрыт')]: { status: 'solved' },
          [issueKey('study', 'Скрыт')]: { status: 'dismissed' },
        },
        entries: [
          ...recent,
          relevant,
          { ...relevant, id: 'old', date: '2020-01-01' },
          { ...relevant, id: 'rest', rest: true },
        ],
      },
      'Чему я научилась за последний месяц?',
      new Date('2026-07-29T12:00:00Z'),
    )
    expect(rows.entries).toHaveLength(6)
    expect(rows.totals).toEqual({ entries: 9, days: 9 })
    expect(rows.entries[0]).toMatchObject({
      id: 'study',
      text: 'я'.repeat(450),
      knowledge: ['SQL', 'JS', 'Python'],
      questions: ['Открыт'],
      next: ['Прочесть книгу'],
    })
    expect(rows.goals).toEqual(['В работе'])
    expect(JSON.stringify(rows)).not.toMatch(/Черновик|Тревога|example\.test|Алиса|"old"|"rest"/)
  })
})

const endpoints = { openDiary, saveDiary, deleteDiary, assistant }
function bridge(call) {
  const send = vi.fn(call)
  vi.stubGlobal('window', { Telegram: { WebApp: { initData: 'test', Serverless: { call: send } } } })
  return send
}
function local(name, input, done) {
  return endpoints[name](input, ctx).then(
    (value) => done(null, value),
    (error) => done(error),
  )
}

describe('DiarySync', () => {
  it('требует Telegram WebApp, разбирает снимок и открывает навигацию из бота', async () => {
    vi.stubGlobal('window', {})
    await expect(snapshot()).rejects.toThrow('UNAUTHORIZED')
    bridge(local)
    const { data, revision, start } = await snapshot()
    expect(navigateFromBot(start, data)).toEqual({ tab: 'journal', layers: [] })
    expect(navigateFromBot('', data).layers).toEqual([{ panel: 'onboarding' }])
    expect(navigateFromBot('botdraft', { ...data, drafts: { bot: entry } }).layers).toEqual([
      { panel: 'editor', id: 'draft:bot' },
    ])
    expect((await snapshot(revision)).data).toBeNull()
    bridge(() => {
      throw Error('Ошибка моста')
    })
    await expect(callEndpoint('openDiary', {})).rejects.toThrow('UNAVAILABLE')
  })
  it('объединяет быстрый ввод черновика и дожидается сохранения перед удалением', async () => {
    vi.useFakeTimers()
    const { data, revision } = await openDiary({}, ctx)
    const send = bridge(local)
    const status = vi.fn()
    const sync = new DiarySync(data, revision, status)
    const draft = (text) => ({ ...data, drafts: { bot: { ...entry, text } } })
    sync.schedule(draft('Первая'), true)
    await vi.advanceTimersByTimeAsync(500)
    const last = draft('Последняя')
    sync.schedule(last, true)
    await vi.advanceTimersByTimeAsync(749)
    expect(send).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    await sync.flush()
    expect(send).toHaveBeenCalledTimes(1)
    expect(send.mock.calls[0][1].patch).toEqual({ draftChanges: { put: last.drafts, drop: [] } })
    expect(sync.dirty).toBe(false)
    expect(status).toHaveBeenLastCalledWith('ready')
    sync.schedule({ ...last, onboarded: true }, false)
    await sync.erase()
    expect(send.mock.calls.map((args) => args[0])).toEqual(['saveDiary', 'saveDiary', 'deleteDiary'])
    expect(status).toHaveBeenLastCalledWith('deleted')
    expect(await readUserIfPresent(alice.id)).toBeNull()
  })
  it('сериализует изменения в полёте и отправляет согласие только при включении ИИ', async () => {
    vi.useFakeTimers()
    const { data, revision } = await openDiary({}, ctx)
    const send = bridge()
    const sync = new DiarySync(data, revision, vi.fn())
    const enabled = { ...data, profile: { ...data.profile, ai: true } }
    sync.schedule(enabled, false)
    const first = sync.flush()
    sync.schedule({ ...enabled, plan: ['Проверить макет'] }, false)
    const second = sync.flush()
    expect(send).toHaveBeenCalledTimes(1)
    expect(send.mock.calls[0][1]).toMatchObject({ revision, consent: 'gigachat-v1' })
    send.mock.calls[0][2](null, { revision: revision + 1 })
    await vi.advanceTimersByTimeAsync(0)
    expect(send).toHaveBeenCalledTimes(2)
    const followup = send.mock.calls[1][1]
    expect(followup).toMatchObject({ revision: revision + 1, patch: { plan: ['Проверить макет'] } })
    expect(followup.requestId).not.toBe(send.mock.calls[0][1].requestId)
    expect(followup).not.toHaveProperty('consent')
    send.mock.calls[1][2](null, { revision: revision + 2 })
    await Promise.all([first, second])
    expect(sync.revision).toBe(revision + 2)
    expect(sync.dirty).toBe(false)
  })
  it('повторяет потерянный ответ с прежним ID, затем сохраняет последующие правки', async () => {
    vi.useFakeTimers()
    const { data, revision } = await openDiary({}, ctx)
    const send = bridge(local)
    send.mockImplementationOnce((name, input) => endpoints[name](input, ctx))
    const status = vi.fn()
    const sync = new DiarySync(data, revision, status)
    const added = { ...data, entries: [entry] }
    sync.schedule(added, false)
    const timeout = expect(sync.flush()).rejects.toThrow('TIMEOUT')
    await vi.advanceTimersByTimeAsync(35000)
    await timeout
    expect(status).toHaveBeenLastCalledWith('failed')
    expect(sync.dirty).toBe(true)
    const next = { ...added, plan: ['Показать макет'] }
    sync.schedule(next, false)
    await vi.advanceTimersByTimeAsync(100)
    expect(send).toHaveBeenCalledTimes(1)
    await sync.flush()
    expect(send.mock.calls[1][1]).toEqual(send.mock.calls[0][1])
    expect(send.mock.calls[2][1].revision).toBe(revision + 1)
    expect(sync.dirty).toBe(false)
    expect(await readUserIfPresent(alice.id)).toEqual({ revision: revision + 2, data: next })
  })
  it('принимает исправленный текст после ошибки проверки на сервере', async () => {
    vi.useFakeTimers()
    const { data, revision } = await openDiary({}, ctx)
    const send = bridge(local)
    const sync = new DiarySync(data, revision, vi.fn())
    sync.schedule({ ...data, entries: [{ ...entry, text: ' ' }] }, false)
    await expect(sync.flush()).rejects.toThrow('INVALID_INPUT')
    expect((await readUserIfPresent(alice.id)).revision).toBe(revision)
    sync.schedule({ ...data, entries: [entry] }, false)
    await sync.flush()
    expect(send.mock.calls[1][1].patch.upsert).toEqual([entry])
    expect((await readUserIfPresent(alice.id)).data.entries).toEqual([entry])
    expect(sync.dirty).toBe(false)
  })
  it('поясняет слишком большой запрос и повторяет только исправленный пакет', async () => {
    const { data, revision } = await openDiary({}, ctx)
    const send = bridge(local)
    const status = vi.fn()
    const sync = new DiarySync(data, revision, status)
    send.mockImplementationOnce((_name, _input, callback) => callback({ parameters: { code: 'TOO_LARGE' } }))
    sync.schedule({ ...data, entries: [entry] }, false)
    await expect(sync.flush()).rejects.toThrow('TOO_LARGE')
    expect(status).toHaveBeenLastCalledWith('failed', expect.stringMatching(/Сократи текст/))
    sync.schedule({ ...data, entries: [{ ...entry, text: 'Тест' }] }, false)
    await sync.flush()
    expect(send.mock.calls[1][1].requestId).not.toBe(send.mock.calls[0][1].requestId)
    expect((await readUserIfPresent(alice.id)).data.entries[0].text).toBe('Тест')
  })
  it('показывает конфликт с другой сессией и оставляет локальные изменения', async () => {
    vi.useFakeTimers()
    const { data, revision } = await openDiary({}, ctx)
    const send = bridge(local)
    const status = vi.fn()
    const sync = new DiarySync(data, revision, status)
    await saveDiary(packet(revision, { plan: ['Другая сессия'] }), ctx)
    sync.schedule({ ...data, plan: ['Локально'] }, false)
    await expect(sync.flush()).rejects.toThrow('CONFLICT')
    expect(status).toHaveBeenLastCalledWith('conflict')
    expect(sync.dirty).toBe(true)
    sync.schedule({ ...data, plan: ['Ещё правка'] }, false)
    await vi.advanceTimersByTimeAsync(1000)
    expect(send).toHaveBeenCalledTimes(1)
    expect((await openDiary({}, ctx)).data.plan).toEqual(['Другая сессия'])
  })
})

describe('Связи подсказок с дневником', () => {
  it('сохраняет источник принятой идеи и удаляет связь без удаления шага', async () => {
    const { revision } = await openDiary({}, ctx)
    const item = { title: 'Проверить макет', entryId: entry.id }
    const patch = { upsert: [entry], plan: [item.title], planSources: [item] }
    await expect(
      saveDiary(packet(revision, { ...patch, planSources: [{ ...item, entryId: 'other' }] }), ctx),
    ).rejects.toMatchObject(failure('INVALID_INPUT'))
    const saved = await saveDiary(packet(revision, patch), ctx)
    expect((await openDiary({}, ctx)).data.planSources).toEqual([item])
    await saveDiary(packet(saved.revision, { remove: [entry.id], planSources: [] }), ctx)
    const { data } = await openDiary({}, ctx)
    expect(data.plan).toEqual([item.title])
    expect(data.planSources).toBeUndefined()
  })
  it('не принимает согласие, выданное для другого поставщика', async () => {
    const { revision, data } = await openDiary({}, ctx)
    const body = packet(revision, { profile: { ...data.profile, ai: true, aiProvider: 'cloudru' } })
    await expect(saveDiary({ ...body, consent: 'gigachat-v1' }, ctx)).rejects.toMatchObject(
      failure('INVALID_INPUT'),
    )
    const next = await saveDiary({ ...body, consent: 'cloudru-v1' }, ctx)
    await expect(
      saveDiary(packet(next.revision, { profile: { ...data.profile, ai: true, aiProvider: 'sber' } }), ctx),
    ).rejects.toMatchObject(failure('INVALID_INPUT'))
    expect(fetch).not.toHaveBeenCalled()
  })
})
