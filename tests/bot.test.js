import { beforeEach, afterEach, describe, it, expect, vi } from 'vitest'
import { api, db, fetch, kv, resetSdk, tasks } from 'sdk'
import message from '../tgcloud/handlers/message.js'
import callback from '../tgcloud/handlers/callback_query.js'
import openDiary from '../tgcloud/endpoints/openDiary.js'
import reminders from '../tgcloud/tasks/reminders.js'
import { eraseUser, loadUser, readUserIfPresent, saveUser } from '../tgcloud/lib/repository.js'
import { analyze } from '../tgcloud/lib/intelligence.js'
import { wallClock, dueFor, summarize } from '../tgcloud/lib/botTime.js'
import { emptyEntry, issueKey } from '../src/model'
vi.mock('../tgcloud/lib/intelligence.js', async (original) => ({ ...(await original()), analyze: vi.fn() }))

const alice = { id: 5551234, first_name: 'Елена' }
const bob = { id: 15001010010, first_name: 'Павел' }
const chat = (user) => ({ id: user.id, type: 'private' })
let seq = 0
const context = (id) => ({ update: { update_id: id ?? ++seq } })
const say = (text, user = alice, id) => message({ from: user, chat: chat(user), text }, context(id))
const tap = (data, user = alice, id) =>
  callback({ from: user, id: 'event' + seq, message: { chat: chat(user) }, data }, context(id))
const last = () => api.sendMessage.mock.calls.at(-1)[0]
function button(text) {
  const b = last()
    .reply_markup.inline_keyboard.flat()
    .find((b) => b.text === text)
  expect(b, 'Missing bot action ' + text + ' in ' + last().text).toBeDefined()
  return b.callback_data
}
async function setup(profile, user = alice, entries = []) {
  const { data, revision } = await loadUser(user)
  return saveUser(user, { ...data, profile: { ...data.profile, ...profile }, entries }, revision)
}
beforeEach(() => {
  resetSdk()
  analyze.mockReset()
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-06-01T07:00:00Z'))
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('Разовая проверка в Telegram', () => {
  const bell = 'Напоминание через 15 с'
  const ai = 'Проверить GigaChat'
  it('не создаёт аккаунт, не принимает команды из групп и не включает ИИ', async () => {
    await say('/check')
    expect(await readUserIfPresent(alice.id)).toBeNull()
    expect(last().text).toContain('создай дневник')
    await setup({ ai: false })
    await say('/check')
    expect(last().text).toContain('согласие')
    expect(JSON.stringify(last().reply_markup)).not.toContain(ai)
    const current = await readUserIfPresent(alice.id)
    await tap('checkAI:' + current.revision + ':1')
    await message({ from: alice, chat: { id: -1, type: 'group' }, text: '/check' }, context())
    expect(analyze).not.toHaveBeenCalled()
    expect(tasks.enqueue).not.toHaveBeenCalled()
    expect(await readUserIfPresent(alice.id)).toEqual(current)
  })
  it('не передаёт текст команды или черновика, не сбрасывает режим редактирования', async () => {
    await say('Черновик, который нельзя пересылать')
    await setup({ ai: true })
    const initial = await readUserIfPresent(alice.id)
    await say('/today')
    await tap(button('Редактировать'))
    const mode = await kv.get('bot:mode:' + alice.id)
    await say('/check@DayByDoneTestBot лишние личные данные')
    const check = button(ai)
    expect(analyze).not.toHaveBeenCalled()
    analyze.mockResolvedValueOnce({ tasks: ['Собрал форму'], skills: ['Figma'] })
    await tap(check)
    expect(last().text).toContain('Собрал форму')
    expect(last().text).toContain('Figma')
    expect(analyze.mock.calls[0][1]).toBe('В Figma собрал макет формы входа и настроил автолейаут.')
    expect(JSON.stringify(analyze.mock.calls)).not.toMatch(/нельзя пересылать|личные данные/)
    await tap(check)
    expect(last().text).toContain('устарела')
    expect(analyze).toHaveBeenCalledTimes(1)
    expect(await kv.get('bot:mode:' + alice.id)).toEqual(mode)
    expect(await readUserIfPresent(alice.id)).toEqual(initial)
  })
  it('не принимает просроченные и чужие кнопки или запрос после отзыва согласия', async () => {
    await setup({ ai: true })
    await setup({ ai: true }, bob)
    await say('/check')
    const original = button(ai)
    const notification = button(bell)
    await tap(original, bob)
    await tap(notification, bob)
    await vi.advanceTimersByTimeAsync(901000)
    await tap(notification)
    await tap(original)
    await say('/check')
    const next = button(ai)
    await setup({ ai: false })
    await tap(next)
    expect(analyze).not.toHaveBeenCalled()
    expect(tasks.enqueue).not.toHaveBeenCalled()
  })
  it('применяет лимит и показывает понятную ошибку без создания черновика', async () => {
    await setup({ ai: true })
    await say('/check')
    analyze.mockRejectedValueOnce(Error('AI_LIMIT'))
    await tap(button(ai))
    expect(last().text).toContain('суточный лимит')
    expect((await readUserIfPresent(alice.id)).data.drafts).toEqual({})
  })
  it('ставит в очередь одно личное сообщение, не дублирует и не меняет расписание', async () => {
    await setup({ notifications: false, quiet: true })
    const initial = await readUserIfPresent(alice.id)
    await say('/check')
    const first = button(bell)
    expect(tasks.enqueue).not.toHaveBeenCalled()
    await tap(first)
    expect(tasks.enqueue).toHaveBeenCalledWith(
      'reminders',
      expect.objectContaining({
        test: expect.objectContaining({ id: alice.id, revision: initial.revision }),
      }),
      { delay: 15 },
    )
    await tap(first)
    await say('/check')
    await tap(button(bell))
    expect(tasks.enqueue).toHaveBeenCalledTimes(1)
    const input = tasks.enqueue.mock.calls[0][1]
    await vi.advanceTimersByTimeAsync(15000)
    api.sendMessage.mockClear()
    await reminders(input)
    await reminders(input)
    expect(api.sendMessage).toHaveBeenCalledTimes(1)
    expect(last().chat_id).toBe(alice.id)
    expect(last().text).toContain('Тестовое напоминание')
    expect(await readUserIfPresent(alice.id)).toEqual(initial)
  })
  it.each(['deleted', 'changed', 'expired'])('отменяет ожидающую доставку при %s', async (kind) => {
    await setup({ notifications: true })
    await say('/check')
    await tap(button(bell))
    const input = tasks.enqueue.mock.calls[0][1]
    if (kind === 'deleted') await eraseUser(alice, (await readUserIfPresent(alice.id)).revision)
    if (kind === 'changed') await setup({ notifications: false })
    if (kind === 'expired') await vi.advanceTimersByTimeAsync(121000)
    api.sendMessage.mockClear()
    await reminders(input)
    expect(api.sendMessage).not.toHaveBeenCalled()
  })
})

describe('Личные сообщения Telegram', () => {
  it('поддерживает 11 команд, запускает нужные экраны и не обрабатывает команды как записи', async () => {
    const routes = {
      start: 'home',
      help: 'home',
      today: 'editor',
      journal: 'journal',
      journey: 'journey',
      stats: 'analytics',
      week: 'week',
      month: 'wrapped',
      ideas: 'settings',
      projects: 'projects',
      settings: 'settings',
    }
    for (const [cmd, route] of Object.entries(routes)) {
      await say('/' + cmd + '@DayByDoneTestBot')
      expect(last().reply_markup.inline_keyboard.at(-1)[0].url).toMatch(new RegExp('startapp=' + route + '$'))
      expect(last().protect_content).toBe(true)
      expect(last().text).not.toContain('Не удалось')
    }
    expect((await loadUser(alice)).data.entries).toEqual([])
    expect(analyze).not.toHaveBeenCalled()
  })
  it('игнорирует чаты групп, чужие кнопки и повторы, сохраняет только подтверждённый черновик', async () => {
    await message({ from: alice, chat: { id: -123, type: 'group' }, text: 'Секрет' }, context())
    await callback({ from: bob, message: { chat: chat(alice) }, id: 'bad', data: 'save:1' }, context())
    expect(api.sendMessage).not.toHaveBeenCalled()
    expect(api.answerCallbackQuery).toHaveBeenCalledWith({ callback_query_id: 'bad' })
    const update = ++seq
    await say('Первое сообщение', alice, update)
    await say('Первое сообщение', alice, update)
    expect(api.sendMessage).toHaveBeenCalledTimes(1)
    expect(analyze).not.toHaveBeenCalled()
    const old = button('Сохранить')
    await tap(button('Редактировать'))
    await say('Выступила на встрече')
    await tap(button('Добавить ещё'))
    await say('Собрала вопросы')
    const current = button('Сохранить')
    await tap(old)
    expect(last().text).toContain('устарела')
    expect((await loadUser(alice)).data.entries).toHaveLength(0)
    await tap(current)
    await tap(current)
    const { data } = await loadUser(alice)
    expect(data.entries).toHaveLength(1)
    expect(data.entries[0].text).toBe('Выступила на встрече\nСобрала вопросы')
    expect(data.drafts).toEqual({})
    expect((await loadUser(bob)).data.entries).toHaveLength(0)
  })
  it.each([false, true])('дополняет только текст, сохраняя ручную разметку, ИИ = %s', async (ai) => {
    await say('Проверила форму')
    const { data, revision } = await loadUser(alice)
    const manual = {
      ...data.drafts.bot,
      project: 'Макет',
      minutes: 40,
      tasks: ['Ручная задача'],
      skills: ['Прототипирование'],
      achievements: ['Приняли дизайн'],
      pinned: ['Приняли дизайн'],
      questions: ['Как улучшить навигацию?'],
      questionIds: ['q1'],
    }
    await saveUser(alice, { ...data, profile: { ...data.profile, ai }, drafts: { bot: manual } }, revision)
    analyze.mockResolvedValue({
      tasks: ['Ручная задача.', 'Задача от модели'],
      achievements: ['задача ОТ модели!', 'Прототипирование'],
      skills: ['Иной навык'],
      questions: [],
    })
    await say('И добавила подсказки')
    const draft = { ...manual, text: 'Проверила форму\nИ добавила подсказки' }
    expect((await loadUser(alice)).data.drafts).toEqual({ bot: draft })
    expect(analyze).toHaveBeenCalledTimes(ai ? 1 : 0)
    if (ai) {
      const tips = last().text.split('Варианты GigaChat')[1].split('\n\n')[0]
      expect(tips.split('\n').slice(1)).toEqual(['• Задача от модели', '• Иной навык'])
    }
    await tap(button('Сохранить'))
    expect((await loadUser(alice)).data.entries).toEqual([draft])
  })
  it('замена текста чата снимает предыдущие автоподсказки до сохранения и запроса к ИИ', async () => {
    await setup({ ai: true })
    analyze
      .mockResolvedValueOnce({ tasks: ['Старый макет'], achievements: ['Готово'] })
      .mockRejectedValueOnce(Error('AI_TIMEOUT'))
    await say('Опубликовал старый макет')
    expect((await loadUser(alice)).data.drafts.bot.tasks).toEqual(['Старый макет'])
    await tap(button('Редактировать'))
    await say('Другой текст')
    await tap(button('Сохранить'))
    const { entries } = (await loadUser(alice)).data
    expect(entries).toMatchObject([{ text: 'Другой текст', tasks: [], achievements: [] }])
    expect(entries[0]).not.toHaveProperty('suggested')
  })
  it('после сбоя ИИ и правки Mini App получает только заменённый текст без предложенных вариантов', async () => {
    await setup({ ai: true, aiProvider: 'cloudru' })
    const original = 'Тест через чат. Повторная проверка черновика после исправлений.'
    const replacement = 'Тест через чат. Заменённый текст черновика.'
    const suggestions = ['Проверить черновик', 'Работа с текстом', 'Автотесты']
    analyze.mockRejectedValueOnce(Error('AI_UNAVAILABLE')).mockResolvedValueOnce({
      tasks: [suggestions[0]],
      skills: [suggestions[1]],
      knowledge: [suggestions[2]],
    })
    const read = (revision) => openDiary({ revision }, { initData: { user: alice } })
    await say(original)
    const stale = button('Сохранить')
    const initial = await read()
    const draft = initial.data.drafts.bot
    expect(draft.text).toBe(original)
    await tap(button('Редактировать'))
    await say(replacement)
    expect(analyze.mock.calls.map(([, text]) => text)).toEqual([original, replacement])
    expect(last().text).toContain(replacement)
    expect(last().text).not.toContain(original)
    for (const suggestion of suggestions) expect(last().text).toContain(suggestion)
    const save = button('Сохранить')
    await tap(stale)
    expect(last().text).toContain('устарела')
    const edited = await read(initial.revision)
    expect(edited.data.entries).toEqual([])
    expect(edited.data.drafts.bot).toEqual({ ...draft, text: replacement })
    await tap(save)
    expect(last().text).toContain('Запись сохранена')
    const saved = await read(edited.revision)
    expect(saved.data.drafts).toEqual({})
    expect(saved.data.entries).toEqual([{ ...draft, text: replacement }])
    await say('/journal')
    expect(last().text).toContain(replacement)
    expect(last().text).not.toContain(original)
  })
  it('после сбоя и замены текста не предлагает три path и сохраняет исправленный текст', async () => {
    await setup({ ai: true, aiProvider: 'cloudru' })
    await kv.set('gigachat.config', {
      version: 'test',
      provider: 'cloudru',
      dailyLimit: 5,
      model: 'GigaChat/GigaChat-4-708B-A41',
      apiKey: 'testCloudKey',
    })
    analyze.mockImplementation((await vi.importActual('../tgcloud/lib/intelligence.js')).analyze)
    const content = JSON.stringify({
      tasks: ['path'],
      achievements: ['path'],
      knowledge: [],
      skills: ['path'],
      difficulties: [],
      questions: [],
      solutions: [],
      next: [],
    })
    fetch
      .mockRejectedValueOnce(Error('offline'))
      .mockResolvedValueOnce(Response.json({ choices: [{ finish_reason: 'stop', message: { content } }] }))
    await say('Тест через чат. Проверяю создание черновика.')
    expect(last().text).toContain('Разбор ИИ недоступен')
    await tap(button('Редактировать'))
    const replacement = 'Тест через чат. Заменённый текст черновика.'
    await say(replacement)
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(last().text).toContain(replacement)
    expect(last().text).not.toMatch(/path|Варианты GigaChat|Разбор ИИ недоступен/i)
    await tap(button('Сохранить'))
    const { data } = await loadUser(alice)
    expect(data.entries).toMatchObject([{ text: replacement, tasks: [], achievements: [], skills: [] }])
  })
  it.each([
    ['AI_TIMEOUT', 'не успел', true],
    ['AI_BUSY', 'Сервис занят', true],
    ['AI_RESPONSE', 'разобрать ответ', true],
    ['AI_UNAVAILABLE', 'недоступен', true],
    ['AI_LIMIT', 'суточный лимит', false],
    ['AI_DISABLED', 'согласие', false],
    ['AI_REPLAY', 'уже обработан', false],
  ])('объясняет %s и позволяет сохранить текст без повторной отправки', async (code, reason, retry) => {
    await setup({ ai: true })
    analyze.mockRejectedValueOnce(Error(code))
    await say('Тестовая запись')
    expect(last().text).toContain(reason)
    expect(
      last()
        .reply_markup.inline_keyboard.flat()
        .some((b) => b.text === 'Повторить разбор'),
    ).toBe(retry)
    await tap(button('Сохранить'))
    expect((await loadUser(alice)).data.entries).toMatchObject([{ text: 'Тестовая запись' }])
    expect(analyze).toHaveBeenCalledTimes(1)
  })
  it('повтор после замены показывает лишь варианты и повторное нажатие не расходует запрос', async () => {
    await setup({ ai: true })
    analyze
      .mockRejectedValueOnce(Error('AI_BUSY'))
      .mockRejectedValueOnce(Error('AI_TIMEOUT'))
      .mockResolvedValueOnce({ tasks: ['Готовый макет'] })
    await say('Первый текст')
    const old = button('Повторить разбор')
    await tap(button('Редактировать'))
    await say('Новый текст')
    const retry = button('Повторить разбор')
    expect(retry.length).toBeLessThanOrEqual(64)
    await tap(old)
    expect(last().text).toContain('устарела')
    await tap(retry)
    expect(last().text).toContain('Варианты GigaChat')
    expect(last().text).toContain('Готовый макет')
    const save = button('Сохранить')
    await tap(retry)
    expect(last().text).toContain('устарела')
    expect(analyze.mock.calls.map(([, text]) => text)).toEqual(['Первый текст', 'Новый текст', 'Новый текст'])
    await tap(save)
    expect((await loadUser(alice)).data.entries).toMatchObject([{ text: 'Новый текст', tasks: [] }])
  })
  it('привязывает повтор к автору, действующему согласию и последней неудачной попытке', async () => {
    await setup({ ai: true })
    await setup({ ai: true }, bob)
    analyze.mockRejectedValue(Error('AI_TIMEOUT'))
    await say('Первый текст')
    const retry = button('Повторить разбор')
    await say('Другая запись', bob)
    await tap(retry, bob)
    expect(last().text).toContain('устарела')
    await tap(retry)
    const latest = button('Повторить разбор')
    await tap(retry)
    expect(last().text).toContain('устарела')
    const { data, revision } = await loadUser(alice)
    await saveUser(alice, { ...data, profile: { ...data.profile, ai: false } }, revision)
    await tap(latest)
    expect(last().text).toContain('устарела')
    expect(analyze).toHaveBeenCalledTimes(3)
  })
  it('не выводит старый текст и кнопку повтора при изменении записи в ожидании ИИ', async () => {
    await setup({ ai: true })
    analyze.mockImplementationOnce(async () => {
      const { data, revision } = await loadUser(alice)
      await saveUser(alice, { ...data, drafts: {} }, revision)
      throw Error('AI_TIMEOUT')
    })
    await say('Удалённый текст')
    expect(last().text).toContain('Черновик изменился')
    expect(JSON.stringify(last())).not.toMatch(/Удалённый текст|Повторить разбор/)
  })
  it.each(['reserve', 'write', 'receipt'])(
    'повторяет сообщение один раз после SQLITE_BUSY на этапе %s',
    async (stage) => {
      await say('Начало')
      const update = ++seq
      const original = db.run.bind(db)
      let failed = false
      if (stage === 'receipt') vi.spyOn(kv, 'set').mockRejectedValueOnce(Error('SQLITE_BUSY'))
      else
        vi.spyOn(db, 'run').mockImplementation(async (sql, params) => {
          if (
            !failed &&
            sql.startsWith(
              stage === 'reserve' ? 'UPDATE users SET revision=' : 'INSERT OR REPLACE INTO drafts',
            )
          ) {
            failed = true
            throw Object.assign(Error('database is locked'), { code: 'ERR_SQLITE_ERROR' })
          }
          return original(sql, params)
        })
      const retry = () => say('Дополнение', alice, update)
      await expect(retry()).rejects.toThrow('RETRY_UPDATE')
      expect(await kv.get('bot:update:' + update)).toBeNull()
      await retry()
      await retry()
      expect(await kv.get('bot:update:' + update)).toBeTruthy()
      const { drafts } = (await loadUser(alice)).data
      expect(Object.keys(drafts)).toEqual(['bot'])
      expect(drafts.bot.text).toBe('Начало\nДополнение')
    },
  )
  it.each(['Новая запись', 'Дополнить прошлый'])(
    'сохраняет обе записи при смене дня до выбора «%s»',
    async (action) => {
      await setup({ zone: 'Asia/Yekaterinburg' })
      vi.setSystemTime(new Date('2026-06-01T18:59:00Z'))
      await say('Вечер')
      const old = (await loadUser(alice)).data.drafts.bot
      vi.setSystemTime(new Date('2026-06-01T19:00:00Z'))
      const update = ++seq
      await say('После полуночи', alice, update)
      const current = (await loadUser(alice)).data.drafts
      expect(current['chat-' + update]).toEqual(old)
      expect(current.bot).toMatchObject({ date: '2026-06-02', text: 'После полуночи' })
      const merge = button('Дополнить прошлый')
      await tap(button(action))
      await tap(button('Сохранить'))
      await tap(merge)
      expect(last().text).toContain('устарела')
      const { data } = await loadUser(alice)
      if (action === 'Новая запись') {
        expect(data.drafts).toEqual({ ['chat-' + update]: old })
        expect(data.entries).toEqual([current.bot])
      } else {
        expect(data.drafts).toEqual({})
        expect(data.entries).toEqual([{ ...old, text: 'Вечер\nПосле полуночи' }])
      }
    },
  )
  it('явно подтверждает отдых и не теряет черновик во время опроса', async () => {
    await say('/today')
    await tap(button('Помоги вспомнить'))
    await tap(button('Пропустить'))
    await say('Отправила отчёт')
    await tap(button('Завершить'))
    await tap(button('Сегодня отдыхаю'))
    expect((await loadUser(alice)).data.entries).toHaveLength(0)
    await tap(button('Отметить день отдыха'))
    const { data } = await loadUser(alice)
    expect(data.entries[0].rest).toBe(true)
    expect(data.drafts.bot.text).toBe('Отправила отчёт')
  })
  it('не создаёт новый аккаунт при нажатии старой кнопки после удаления', async () => {
    await say('Перед удалением')
    const save = button('Сохранить')
    const { revision } = await loadUser(alice)
    await eraseUser(alice, revision)
    await tap(save)
    expect(last().text).toContain('/start')
    expect(await readUserIfPresent(alice.id)).toBeNull()
  })
  it('во время сбоя ИИ сохраняет исходный текст, повторные задачи не дублирует', async () => {
    await setup({ ai: true, ideas: true })
    analyze.mockRejectedValueOnce(new Error('Internal'))
    await say('Первый текст')
    expect(last().text).toContain('Разбор ИИ недоступен')
    expect(last().text).not.toContain('Internal')
    await tap(button('Сохранить'))
    analyze.mockResolvedValue({
      skills: ['Презентации'],
      tasks: ['Отправила отчёт'],
      next: ['Перечитать отчёт'],
    })
    for (const s of ['Отправила отчёт', 'И снова отправила отчёт']) {
      await say(s)
      expect(last().text).toContain('Предложение ИИ')
      await tap(button('Сохранить'))
    }
    const { data } = await loadUser(alice)
    expect(data.entries.flatMap((e) => e.tasks)).toEqual(['Отправила отчёт'])
    expect(data.entries.at(-1).text).toBe('Первый текст')
    await say('/ideas')
    expect(last().text).toContain('Перечитать отчёт')
  })
  it('не обрабатывает голос, ограничивает частоту вызовов', async () => {
    await message({ from: alice, chat: chat(alice), voice: { file_id: '1' } }, context())
    expect(last().text).toContain('текстовые')
    for (let i = 0; i < 26; i++) await say('/help')
    expect(last().text).toContain('Слишком много')
    expect(api.sendMessage).toHaveBeenCalledTimes(25)
  })
})

describe('Напоминания Telegram', () => {
  const prefs = {
    quiet: true,
    quietStart: '22:00',
    quietEnd: '07:00',
    notifications: true,
    days: [1, 3],
    time: '20:00',
    reminder: true,
    zone: 'Europe/Moscow',
    weekly: true,
    monthly: true,
    morning: true,
  }
  it('вычисляет локальные даты, учитывает переходы времени и ночные интервалы', () => {
    expect(wallClock('America/New_York', new Date('2026-01-08T04:45:00Z'))).toEqual({
      date: '2026-01-07',
      time: '23:45',
    })
    expect(wallClock('America/New_York', new Date('2026-06-08T04:45:00Z'))).toEqual({
      date: '2026-06-08',
      time: '00:45',
    })
    expect(dueFor(prefs, new Date('2026-06-01T17:01:00Z'))).toEqual(['evening'])
    expect(dueFor({ ...prefs, quietStart: '19:00' }, new Date('2026-06-01T17:01:00Z'))).toEqual([])
    expect(dueFor(prefs, new Date('2026-06-02T17:01:00Z'))).toEqual([])
    expect(dueFor(prefs, new Date('2026-06-03T06:01:00Z'))).toContain('morning')
    const questions = (minute, quietEnd = '07:00') =>
      dueFor({ ...prefs, quietEnd }, new Date('2026-06-03T06:' + minute + ':00Z')).includes('questions')
    expect(questions('04')).toBe(true)
    expect(questions('05')).toBe(false)
    expect(questions('03', '09:04')).toBe(false)
    expect(questions('04', '09:04')).toBe(true)
    expect(questions('04', '09:05')).toBe(false)
  })
  it('не повторяет сводки, считает предыдущую неделю и месяц, выключает уведомления', async () => {
    const entry = { ...emptyEntry('2026-05-26'), text: 'Отчёт', tasks: ['Написала отчёт'] }
    await setup(prefs, alice, [entry])
    await setup({ notifications: false }, bob)
    await reminders()
    await reminders()
    expect(api.sendMessage).toHaveBeenCalledTimes(2)
    expect(last().chat_id).toBe(alice.id)
    expect(last().text).toContain('01.05.2026 — 31.05.2026')
    const links = api.sendMessage.mock.calls.map(([msg]) => msg.reply_markup.inline_keyboard.at(-1)[0].url)
    expect(links[0]).toMatch(/startapp=week_2026-05-25$/)
    expect(links[1]).toMatch(/startapp=wrapped_2026-05-01$/)
    expect(summarize({ entries: [entry] }, 'week', '2026-06-01', true)).toContain('25.05.2026 — 31.05.2026')
    await say('/settings')
    await tap(button('Отключить уведомления'))
    expect((await loadUser(alice)).data.profile.notifications).toBe(false)
    vi.setSystemTime(new Date('2026-06-01T17:00:00Z'))
    await reminders()
    expect(last().text).toBe('Уведомления выключены.')
  })
  it('учитывает дату решения двух старых вопросов даже без записей в новом месяце', () => {
    const source = { ...emptyEntry('2026-05-19'), questions: ['Первый этап?', 'Второй этап?'] }
    const status = { status: 'solved', solution: 'Готов макет', solvedAt: '2026-06-01' }
    const data = {
      entries: [source],
      issues: Object.fromEntries(source.questions.map((q) => [issueKey(source.id, q), status])),
    }
    expect(summarize(data, 'month', '2026-06-01')).toContain('Решений — 2')
    expect(summarize(data, 'month', '2026-06-01', true)).toContain('Решений — 0')
    data.entries.push({ ...emptyEntry('2026-06-01'), solutions: ['Готов макет'] })
    expect(summarize(data, 'month', '2026-06-01')).toContain('Решений — 2')
  })
  it('отправляет открытый вопрос после тихих часов в пределах окна один раз', async () => {
    const q = {
      ...emptyEntry('2026-05-30'),
      text: 'Подготовить отчёт',
      questions: ['Где данные?', 'Кто проверит?'],
    }
    await setup({ ...prefs, quietEnd: '09:03', morning: false }, alice, [q])
    const { data, revision } = await loadUser(alice)
    await saveUser(
      alice,
      {
        ...data,
        issues: {
          [issueKey(q.id, q.questions[0])]: { status: 'working', remind: '2026-06-01' },
          [issueKey(q.id, q.questions[1])]: { status: 'dismissed', remind: '2026-06-01' },
        },
      },
      revision,
    )
    vi.setSystemTime(new Date('2026-06-01T06:02:00Z'))
    await reminders()
    expect(api.sendMessage).not.toHaveBeenCalled()
    vi.setSystemTime(new Date('2026-06-01T06:03:00Z'))
    await reminders()
    vi.setSystemTime(new Date('2026-06-01T06:04:00Z'))
    await reminders()
    expect(api.sendMessage).toHaveBeenCalledTimes(1)
    expect(last().text).toBe('Напоминание об открытых вопросах · 1')
  })
  it('продолжает задачу по курсору при ограничении API, не напоминает после записи', async () => {
    await setup({ ...prefs, weekly: false, monthly: false })
    vi.setSystemTime(new Date('2026-06-01T17:00:00Z'))
    api.sendMessage.mockRejectedValueOnce({ code: 429, parameters: { retry_after: 10 } })
    await reminders()
    expect(tasks.enqueue).toHaveBeenCalledWith('reminders', { cursor: 0, retries: 1 }, { delay: 10 })
    await setup(prefs, alice, [{ ...emptyEntry('2026-06-01'), text: 'Сегодня отдыхаю', rest: true }])
    await reminders({ cursor: 0, retries: 1 })
    expect(api.sendMessage).toHaveBeenCalledTimes(1)
  })
})
