import { beforeEach, afterEach, describe, it, expect, vi } from 'vitest'
import { api as sdkApi, kv, resetSdk } from 'sdk'
import message from '../tgcloud/handlers/message.js'
import callback from '../tgcloud/handlers/callback_query.js'
import { readUserIfPresent } from '../tgcloud/lib/repository.js'
import { createBotApi, poll } from '../server/bot-api.mjs'

const token = '23456789:not-a-real-key'
const sample = 'Не печатать личную запись'
const params = { chat_id: 321, text: sample }
const ok = (result) => Response.json({ ok: true, result })
const update = (id) => ({ update_id: id, message: { text: sample } })
const error = (code, seconds = 0) =>
  Object.assign(new Error(sample), { code, parameters: { retry_after: seconds } })
function fixture(botId = 14) {
  const controller = new AbortController()
  const stop = () => {
    controller.abort()
    return []
  }
  const api = { getUpdates: vi.fn().mockImplementation(stop) }
  return {
    api,
    kv,
    message: vi.fn(),
    callback: vi.fn(),
    signal: controller.signal,
    botId,
    onStatus: vi.fn(),
    stop,
  }
}
beforeEach(() => resetSdk())
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('Telegram Bot API', () => {
  it('разрешает только методы бота на защищённом адресе Telegram', async () => {
    const send = vi.fn(async () => ok(true))
    for (const value of ['', '123:abc/path', 'abc:secret', '123:x?host=example', '123:test@x', '123:abc#f'])
      expect(() => createBotApi(value, send)).toThrow('INVALID_BOT_TOKEN')
    const api = createBotApi(token, send)
    expect(api.deleteWebhook).toBeUndefined()
    expect(api.setWebhook).toBeUndefined()
    for (const method of [
      'getMe',
      'getWebhookInfo',
      'getUpdates',
      'sendMessage',
      'answerCallbackQuery',
      'setChatMenuButton',
      'getChatMenuButton',
      'setMyCommands',
      'getMyCommands',
    ]) {
      expect(await api[method](params)).toBe(true)
      expect(send).toHaveBeenLastCalledWith('https://api.telegram.org/bot' + token + '/' + method, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(params),
        redirect: 'error',
        signal: expect.any(AbortSignal),
      })
    }
  })
  it('ограничивает время запроса с запасом для long polling и обрабатывает отмену', async () => {
    const wait = vi.spyOn(AbortSignal, 'timeout')
    const fetcher = vi.fn(async () => ok([]))
    const api = createBotApi(token, fetcher)
    await api.getUpdates({ timeout: 25 })
    expect(wait).toHaveBeenCalledWith(40000)
    await api.sendMessage(params)
    expect(wait).toHaveBeenLastCalledWith(15000)
    const ctrl = new AbortController()
    ctrl.abort(Error(token))
    await expect(api.getMe({}, ctrl.signal)).rejects.toMatchObject({
      code: 499,
      message: 'TELEGRAM_API_ERROR',
    })
    expect(fetcher).toHaveBeenCalledTimes(2)
  })
  it('отбрасывает данные сетевой ошибки и сохраняет только код и retry_after', async () => {
    const privateText = token + ' ' + sample
    const fetcher = vi
      .fn()
      .mockRejectedValueOnce(Error(privateText))
      .mockResolvedValueOnce(
        Response.json(
          {
            ok: false,
            error_code: 429,
            description: privateText,
            parameters: { retry_after: 12, migrate_to_chat_id: 321 },
          },
          { status: 429 },
        ),
      )
      .mockResolvedValueOnce(new Response(privateText, { status: 502 }))
      .mockResolvedValueOnce(
        Response.json({ ok: false, error_code: privateText, parameters: { retry_after: privateText } }),
      )
    const api = createBotApi(token, fetcher)
    for (const code of [503, 429, 502, 502]) {
      const result = await api.sendMessage(params).catch((e) => e)
      expect(result).toMatchObject({
        message: 'TELEGRAM_API_ERROR',
        code,
        parameters: code === 429 ? { retry_after: 12 } : {},
      })
      expect(JSON.stringify(result) + result.stack).not.toContain(token)
      expect(JSON.stringify(result) + result.stack).not.toContain(sample)
      expect(result.cause).toBeUndefined()
      expect(Object.keys(result.parameters)).toEqual(code === 429 ? ['retry_after'] : [])
    }
  })
})
describe('Получение обновлений', () => {
  it('передаёт обновления обработчикам и продолжает со следующего номера после перезапуска', async () => {
    const f = fixture()
    const user = { id: 777, first_name: 'Даша' }
    const chat = { id: 777, type: 'private' }
    const row = { update_id: 700, message: { from: user, chat, text: 'Протестировала дневник' } }
    f.api.getUpdates.mockResolvedValueOnce([row, row])
    await poll({ ...f, message, callback })
    expect(sdkApi.sendMessage).toHaveBeenCalledTimes(1)
    const save = sdkApi.sendMessage.mock.calls[0][0].reply_markup.inline_keyboard
      .flat()
      .find((i) => i.text === 'Сохранить')
    const reboot = fixture()
    reboot.api.getUpdates.mockResolvedValueOnce([
      row,
      {
        update_id: 701,
        callback_query: { id: 'cb', from: user, message: { chat }, data: save.callback_data },
      },
    ])
    await poll({ ...reboot, message, callback })
    expect(reboot.api.getUpdates.mock.calls[0][0]).toMatchObject({
      offset: 701,
      allowed_updates: ['message', 'callback_query'],
      timeout: 25,
    })
    expect(reboot.api.getUpdates.mock.calls[1][0].offset).toBe(702)
    expect(sdkApi.answerCallbackQuery).toHaveBeenCalledWith({ callback_query_id: 'cb' })
    const state = await readUserIfPresent(user.id)
    expect(state.data.entries.map((e) => e.text)).toEqual([row.message.text])
    expect(state.data.drafts.bot).toBeUndefined()
  })
  it('разделяет номера ботов, после долгого перерыва допускает сброс нумерации Telegram', async () => {
    vi.useFakeTimers()
    const f = fixture()
    f.api.getUpdates.mockResolvedValueOnce([update(500)])
    await poll(f)
    const other = fixture(123)
    await poll(other)
    expect(other.api.getUpdates.mock.calls[0][0].offset).toBe(0)
    vi.advanceTimersByTime(8 * 86400000)
    const reboot = fixture()
    reboot.api.getUpdates.mockResolvedValueOnce([update(50)])
    await poll(reboot)
    expect(reboot.message).toHaveBeenCalledWith({ text: sample }, { update: update(50) })
  })
  it('не подтверждает необработанный хвост при остановке процесса', async () => {
    const f = fixture()
    f.api.getUpdates.mockResolvedValueOnce([update(101), update(102)])
    f.message.mockImplementationOnce(f.stop)
    await poll(f)
    expect(f.message).toHaveBeenCalledTimes(1)
    const reboot = fixture()
    await poll(reboot)
    expect(reboot.api.getUpdates.mock.calls[0][0].offset).toBe(102)
  })
  it('при исключении обработчика повторяет с первого неподтверждённого номера', async () => {
    vi.useFakeTimers()
    const f = fixture()
    f.api.getUpdates
      .mockResolvedValueOnce([update(100), update(101), update(102)])
      .mockResolvedValueOnce([update(101), update(102)])
    f.message.mockResolvedValueOnce().mockRejectedValueOnce(Error(sample))
    const run = poll(f)
    await vi.advanceTimersByTimeAsync(999)
    expect(f.api.getUpdates).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    await run
    expect(f.api.getUpdates.mock.calls.map(([r]) => r.offset)).toEqual([0, 101, 103])
    expect(f.message.mock.calls.map(([, ctx]) => ctx.update.update_id)).toEqual([100, 101, 101, 102])
    expect(JSON.stringify(f.onStatus.mock.calls)).not.toContain(sample)
  })
  it('учитывает retry_after, увеличивает задержку после сетевой ошибки и прерывает паузу', async () => {
    vi.useFakeTimers()
    const f = fixture()
    f.api.getUpdates
      .mockRejectedValueOnce(error(429, 15))
      .mockRejectedValueOnce(error(503))
      .mockRejectedValueOnce(error(429, 90))
    const run = poll(f)
    await vi.advanceTimersByTimeAsync(14999)
    expect(f.api.getUpdates).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(2000)
    expect(f.api.getUpdates).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(1)
    expect(f.api.getUpdates).toHaveBeenCalledTimes(3)
    f.stop()
    await run
    expect(vi.getTimerCount()).toBe(0)
    expect(JSON.stringify(f.onStatus.mock.calls)).not.toContain(sample)
  })
  it.each([401, 403, 404, 409])('останавливается при %i без удаления webhook', async (code) => {
    const f = fixture()
    f.api.deleteWebhook = vi.fn()
    f.api.getUpdates.mockRejectedValueOnce(error(code))
    await expect(poll(f)).rejects.toMatchObject({ code, message: 'TELEGRAM_API_ERROR' })
    expect(f.api.getUpdates).toHaveBeenCalledTimes(1)
    expect(f.api.deleteWebhook).not.toHaveBeenCalled()
    expect(JSON.stringify(f.onStatus.mock.calls)).not.toContain(sample)
  })
})

describe('Очередь личных чатов', () => {
  it('даёт другому чату ответить, сохраняет порядок сообщений и кнопок одного чата', async () => {
    const f = fixture()
    const log = []
    let resume
    const waiting = new Promise((resolve) => {
      resume = resolve
    })
    let started
    const second = new Promise((resolve) => {
      started = resolve
    })
    const first = { id: 1 },
      other = { id: 2 }
    f.api.getUpdates.mockResolvedValueOnce([
      { update_id: 100, message: { chat: first } },
      { update_id: 101, callback_query: { message: { chat: first } } },
      { update_id: 102, message: { chat: other } },
    ])
    f.message.mockImplementation(async ({ chat }) => {
      log.push(chat.id)
      if (chat === first) await waiting
      else started()
    })
    f.callback.mockImplementation(() => log.push('callback'))
    const run = poll(f)
    await second
    expect(log).toEqual([1, 2])
    expect(await kv.get('telegram:offset:14')).toBeNull()
    resume()
    await run
    expect(log).toEqual([1, 2, 'callback'])
    expect(await kv.get('telegram:offset:14')).toBe(103)
  })
  it('не перепрыгивает через сбой раннего сообщения, когда другой чат уже обработан', async () => {
    vi.useFakeTimers()
    const f = fixture()
    const batch = [1, 2].map((id) => ({
      update_id: id + 200,
      message: { from: { id, first_name: 'Тест' }, chat: { id, type: 'private' }, text: 'тест ' + id },
    }))
    f.api.getUpdates.mockResolvedValueOnce(batch).mockResolvedValueOnce(batch)
    let failed = false
    f.message.mockImplementation(async (input, ctx) => {
      if (input.from.id === 1 && !failed) {
        failed = true
        throw Error('SQLITE_BUSY')
      }
      return message(input, ctx)
    })
    const run = poll(f)
    await vi.advanceTimersByTimeAsync(1000)
    await run
    expect(f.api.getUpdates.mock.calls.map(([r]) => r.offset)).toEqual([0, 0, 203])
    for (const id of [1, 2]) expect((await readUserIfPresent(id)).data.drafts.bot.text).toBe('тест ' + id)
    expect(sdkApi.sendMessage).toHaveBeenCalledTimes(2)
  })
})
