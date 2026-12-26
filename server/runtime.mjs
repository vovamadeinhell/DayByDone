import { registerHooks } from 'node:module'

export function linkButtons(message, bot, origin) {
  const keyboard = message.reply_markup?.inline_keyboard
  if (!keyboard) return message
  const prefix = 'https://t.me/' + bot.username + '?startapp='
  const inline_keyboard = keyboard
    .map((row) =>
      row.flatMap((item) => {
        if (!item.url?.startsWith(prefix)) return item
        if (!origin) return []
        const screen = item.url.slice(prefix.length)
        if (!/^(?:[a-z]{1,24}|(?:week|wrapped)_\d{4}-\d\d-\d\d)$/.test(screen)) throw Error('INVALID_SCREEN')
        const url = new URL('/', origin)
        url.searchParams.set('screen', screen)
        return { text: item.text, web_app: { url: url.href } }
      }),
    )
    .filter((row) => row.length)
  if (!inline_keyboard.length) {
    const { reply_markup, ...textOnly } = message
    return textOnly
  }
  return { ...message, reply_markup: { ...message.reply_markup, inline_keyboard } }
}
export async function loadRuntime({ api, origin, bot, policy }) {
  const aliases = new Map([
    ['sdk', new URL('./sdk.mjs', import.meta.url).href],
    ['sdk/db', new URL('./runtime-db.mjs', import.meta.url).href],
  ])
  const hooks = registerHooks({
    resolve(name, context, next) {
      if (aliases.has(name)) return { url: aliases.get(name), shortCircuit: true }
      return next(name, context)
    },
  })
  const sdk = await import('./sdk.mjs')
  const { closeDb } = await import('./runtime-db.mjs')
  const { default: message } = await import('../tgcloud/handlers/message.js')
  const { default: callback } = await import('../tgcloud/handlers/callback_query.js')
  const { default: reminders } = await import('../tgcloud/tasks/reminders.js')
  const { resumeInterruptedWrites } = await import('../tgcloud/lib/repository.js')
  const endpoints = new Map()
  for (const name of ['openDiary', 'saveDiary', 'deleteDiary', 'assistant']) {
    const handler = (await import('../tgcloud/endpoints/' + name + '.js')).default
    endpoints.set(
      name,
      policy && name === 'openDiary'
        ? (input, ctx) => handler(input, { ...ctx, initData: { ...ctx?.initData, policy } })
        : handler,
    )
  }
  hooks.deregister()
  const timers = new Set()
  let closed = false,
    running = false
  const schedule = async (task, input, { delay = 0 } = {}) => {
    if (task !== 'reminders' || closed) return
    const timer = setTimeout(() => {
      timers.delete(timer)
      run(input)
    }, delay * 1000)
    timers.add(timer)
  }
  async function run(input) {
    if (closed) return
    if (running) return schedule('reminders', input, { delay: 1 })
    running = true
    try {
      await reminders(input)
    } catch {
      console.warn('Не удалось проверить расписание. Повтор через минуту.')
    } finally {
      running = false
    }
  }
  sdk.bindRuntime(
    {
      ...api,
      sendMessage: (payload) =>
        api.sendMessage(linkButtons(payload, bot, typeof origin === 'function' ? origin() : origin)),
    },
    { enqueue: schedule },
  )
  await sdk.cache.set('bot:username', bot.username, { ttl: 1800 })
  let interval
  function startReminders() {
    if (interval || closed) return
    void run({})
    interval = setInterval(() => {
      if (!running) void run({})
    }, 60000)
  }
  function close() {
    closed = true
    clearInterval(interval)
    timers.forEach(clearTimeout)
    closeDb()
  }
  return {
    message: policy ? (input, ctx) => message(input, { ...ctx, policy }) : message,
    callback,
    endpoints,
    startReminders,
    resumeInterruptedWrites,
    close,
    kv: sdk.kv,
    db: sdk.db,
  }
}
