// Node transport for the same handlers used by Telegram Serverless.
// The token is part of Telegram's URL. Never surface native fetch errors,
// Telegram's description, or a raw response in logs or exception objects.
const methods = [
  'getMe',
  'getWebhookInfo',
  'getUpdates',
  'sendMessage',
  'answerCallbackQuery',
  'setChatMenuButton',
  'getChatMenuButton',
  'setMyCommands',
  'getMyCommands',
]

function apiError(code, retry) {
  const error = new Error('TELEGRAM_API_ERROR')
  error.code = Number.isInteger(code) && code >= 400 && code <= 599 ? code : 502
  error.parameters = Number.isSafeInteger(retry) && retry > 0 ? { retry_after: retry } : {}
  return error
}

export function createBotApi(token, fetcher = globalThis.fetch) {
  if (typeof token !== 'string' || !/^[1-9]\d*:[A-Za-z0-9_-]+$/.test(token)) throw Error('INVALID_BOT_TOKEN')

  async function call(method, input = {}, signal) {
    const seconds =
      method === 'getUpdates' && Number.isInteger(input?.timeout)
        ? Math.min(60, Math.max(0, input.timeout))
        : 0
    const timeout = AbortSignal.timeout((seconds + 15) * 1000)
    const cancel = signal ? AbortSignal.any([timeout, signal]) : timeout
    let response, body
    try {
      cancel.throwIfAborted()
      response = await fetcher('https://api.telegram.org/bot' + token + '/' + method, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
        redirect: 'error',
        signal: cancel,
      })
      body = await response.json()
      cancel.throwIfAborted()
    } catch {
      if (signal?.aborted) throw apiError(499)
      if (timeout.aborted) throw apiError(408)
      throw apiError(response?.status ?? 503)
    }
    if (!response.ok || body?.ok !== true || !Object.hasOwn(body, 'result'))
      throw apiError(body?.error_code ?? response.status, body?.parameters?.retry_after)
    return body.result
  }

  return Object.freeze(
    Object.fromEntries(methods.map((method) => [method, (input, signal) => call(method, input, signal)])),
  )
}

async function delay(ms, signal) {
  // Chunk long retry_after intervals to keep Node timers in range.
  while (ms > 0 && !signal?.aborted) {
    const chunk = Math.min(ms, 3600000)
    await new Promise((resolve) => {
      const timer = setTimeout(done, chunk)
      function done() {
        clearTimeout(timer)
        signal?.removeEventListener('abort', done)
        resolve()
      }
      signal?.addEventListener('abort', done, { once: true })
    })
    ms -= chunk
  }
}

// Preserve ordering in each private chat while a slow AI call is in flight.
// A retried batch may contain already processed updates from other chats.
// Their handlers have durable receipts. The offset may only pass a contiguous prefix.
async function processBatch(updates, offset, { message, callback, signal, ack, health }) {
  const lanes = new Map()
  const batch = []
  for (const update of updates.sort((a, b) => a.update_id - b.update_id)) {
    if (update.update_id < offset || batch.at(-1)?.update_id === update.update_id) continue
    const chat = update.message?.chat?.id ?? update.callback_query?.message?.chat?.id ?? null
    if (!lanes.has(chat)) lanes.set(chat, [])
    lanes.get(chat).push(update)
    batch.push(update)
  }
  const completed = new Set()
  const queue = lanes.values()
  let failure
  async function worker() {
    for (const group of queue) {
      for (const update of group) {
        if (signal?.aborted || failure) return
        try {
          if (update.message) await message(update.message, { update })
          else if (update.callback_query) await callback(update.callback_query, { update })
          completed.add(update.update_id)
          health?.batchProgress()
        } catch (e) {
          failure = e || Error('HANDLER_FAILED')
          return
        }
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, lanes.size) }, worker))
  let next = offset
  for (const update of batch) {
    if (!completed.has(update.update_id)) break
    next = update.update_id + 1
  }
  if (next !== offset) await ack(next)
  if (failure) throw failure
  return next !== offset
}

export async function poll(options) {
  if (!Number.isSafeInteger(options.botId) || options.botId < 1) throw Error('INVALID_BOT_ID')
  // Only a completed getUpdates cycle confirms the bot can receive messages.
  try {
    await readUpdates(options)
  } finally {
    options.health?.pollStopped()
  }
}

async function readUpdates({ api, kv, message, callback, signal, botId, onStatus, health }) {
  const key = 'telegram:offset:' + botId
  let backoff = 1000
  let lastStatus
  function notify(text) {
    if (text !== lastStatus) onStatus?.(text)
    lastStatus = text
  }
  while (!signal?.aborted) {
    let requesting = false
    try {
      // Telegram keeps pending updates for at most 24 hours. After a week
      // without updates IDs can restart lower, so expire old offsets even
      // if this process stays online the whole time.
      let offset = (await kv.get(key)) ?? 0
      if (!Number.isSafeInteger(offset) || offset < 0) throw Error('INVALID_OFFSET')
      if (signal?.aborted) return
      const started = Date.now()
      requesting = true
      const updates = await api.getUpdates(
        {
          offset,
          limit: 50,
          timeout: 25,
          allowed_updates: ['message', 'callback_query'],
        },
        signal,
      )
      requesting = false
      if (signal?.aborted) return
      if (
        !Array.isArray(updates) ||
        !updates.every((u) => Number.isSafeInteger(u?.update_id) && u.update_id >= 0)
      )
        throw apiError(502)

      const advanced = await processBatch(updates, offset, {
        message,
        callback,
        signal,
        health,
        ack: (next) => kv.set(key, next, { ttl: 48 * 60 * 60 }),
      })
      health?.pollSuccess()
      backoff = 1000
      if (!signal?.aborted) notify('Приём сообщений Telegram работает.')
      if (!advanced) await delay(500 - (Date.now() - started), signal)
    } catch (error) {
      if (signal?.aborted) return
      health?.pollFailure()
      if (requesting && [401, 403, 404, 409].includes(error?.code)) {
        notify(
          error.code === 409
            ? 'Бот уже получает сообщения через вебхук или в другом процессе.'
            : 'Telegram отклонил доступ. Проверь токен бота.',
        )
        throw apiError(error.code)
      }
      const limited = error?.code === 429
      notify(
        limited
          ? 'Telegram ограничил частоту запросов. Ждём.'
          : 'Пауза в приёме сообщений. Повторим попытку.',
      )
      const retry = error?.parameters?.retry_after
      const requested = Number.isSafeInteger(retry) && retry > 0 ? retry * 1000 : 0
      await delay(Math.max(backoff, requested, limited ? 5000 : 0), signal)
      backoff = Math.min(30000, backoff * 2)
    }
  }
}
