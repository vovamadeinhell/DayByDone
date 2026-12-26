import { scheduleBackups } from './backup.mjs'
import { uploadOffsite } from './offsite.mjs'
import { createHealth } from './health.mjs'
import { publication } from './public-pages.mjs'
import { once } from 'node:events'
import { setTimeout as wait } from 'node:timers/promises'
import { createServer } from 'node:net'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { getToken, directory, ensurePrivateDirectory } from './paths.mjs'
import { createBotApi, poll } from './bot-api.mjs'
import { confirmDiaryMenu, pointsTo } from './menu.mjs'
import { createWebServer } from './web.mjs'
import { loadRuntime } from './runtime.mjs'
import { quickTunnel, localhostTunnel, isTunnelUrl, checkPublicSite } from './tunnel.mjs'
import { hostedOrigin, provisionDiary, containerPort } from './hosting.mjs'

process.umask(0o077)
const control = new AbortController()
const { signal } = control
for (const event of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(event, () => control.abort())
const failures = {
  ENOENT: 'Нужен вход. Выполни npm run telegram:login.',
  EADDRINUSE: 'Порт занят. Возможно, бот уже запущен.',
  WEBHOOK: 'У бота уже есть активный вебхук. Его настройки сохранены.',
  TUNNEL_MISSING: 'Не найден cloudflared. Установи через brew install cloudflared.',
  TUNNEL_SSH: 'Не удалось получить проверенный адрес localhost.run. Проверь доступ по SSH к localhost.run.',
  TUNNEL_FAILED: 'Не удалось подключиться к Cloudflare.',
  TUNNEL_TIMEOUT: 'Cloudflare не выдал адрес за 45 секунд.',
  TUNNEL_UNREACHABLE: 'Временная ссылка недоступна. Проверь сеть и повтори запуск.',
  TELEGRAM_API_ERROR: 'Ошибка Telegram Bot API. Проверь соединение и вход.',
  ACCOUNT: 'Проверь DAYBYDONE_BOT_USERNAME и токен тестового бота.',
  MENU: 'Telegram не подтвердил обновление кнопки.',
  TLS: 'Включи проверку TLS перед запуском.',
  BUILD: 'Сначала собери Mini App командой npm run build:bot.',
  SITE: 'Укажи DAYBYDONE_PUBLIC_URL с постоянным HTTPS-доменом без пути.',
  PORT: 'Проверь порт веб-приложения в панели хостинга.',
  MIGRATION: 'Нет проверенной базы этого бота. Проверь перенос SQLite и права доступа.',
}
// Retry only read-only startup checks. Never start polling without verifying
// both the bot identity and the absence of an active webhook.
async function startupRead(read, hosted) {
  for (let attempt = 0; ; attempt++) {
    if (signal.aborted) throw Error('STOPPED')
    try {
      return await read({}, signal)
    } catch (error) {
      if (!hosted || attempt >= 3 || ![408, 500, 502, 503, 504].includes(error.code)) throw error
      console.warn('Telegram временно недоступен. Повторяем проверку подключения.')
      await wait(1000 * 2 ** attempt, undefined, { signal }).catch(() => {})
    }
  }
}

async function setDiaryMenu(api, current, url) {
  if (signal.aborted) throw Error('STOPPED')
  if (pointsTo(current, url) && current.text === 'Дневник') return
  const accepted = await api.setChatMenuButton(
    { menu_button: JSON.stringify({ type: 'web_app', text: 'Дневник', web_app: { url } }) },
    signal,
  )
  if (accepted !== true) throw Error('MENU')
}

async function publishHostedApp(api, site, html, onVerified) {
  const url = site + '/'
  let verified = false
  while (!signal.aborted) {
    try {
      if (!verified) {
        await checkPublicSite(site, html, signal)
        if (signal.aborted) return
        verified = true
        onVerified()
        console.log('Публичный адрес Mini App проверен. Кнопка доступна в новых ответах бота.')
      }
      await setDiaryMenu(api, await api.getChatMenuButton({}, signal), url)
      await confirmDiaryMenu(api, url, signal)
      if (!signal.aborted) console.log('Кнопка «Дневник» подтверждена.')
      return
    } catch (error) {
      if (signal.aborted) return
      if (!verified && error.message !== 'TUNNEL_UNREACHABLE') throw error
      console.warn(
        verified
          ? 'Проверим кнопку меню позже. Открыть приложение можно через /start.'
          : 'Проверим HTTPS позже. Чат и напоминания продолжают работать.',
      )
      // Keep even unusually large retry_after values inside Node's timer range.
      const delay = Math.min(2147483647, Math.max(30000, (error.parameters?.retry_after || 0) * 1000))
      await wait(delay, undefined, { signal }).catch(() => {})
    }
  }
}

async function main() {
  if (process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0') throw Error('TLS')
  const chatOnly = process.argv.includes('--chat-only')
  const hosted = process.argv.includes('--hosted')
  if (hosted && (chatOnly || process.argv.includes('--localhost-run'))) throw Error('SITE')
  const permanent = hosted ? hostedOrigin(process.env.DAYBYDONE_PUBLIC_URL) : ''
  const publicInfo = hosted ? publication(permanent, process.env) : undefined
  if (hosted && !process.env.DAYBYDONE_DATA_DIR) throw Error('MIGRATION')
  let html
  try {
    if (!chatOnly) html = readFileSync(new URL('../dist-bot/index.html', import.meta.url), 'utf8')
  } catch {
    throw Error('BUILD')
  }
  const token = getToken()
  const api = createBotApi(token)
  const bot = await startupRead(api.getMe, hosted)
  const expected = process.env.DAYBYDONE_BOT_USERNAME?.trim().replace(/^@/, '') || ''
  if (
    !expected ||
    !bot.is_bot ||
    String(bot.id) !== token.split(':')[0] ||
    bot.username?.toLowerCase() !== expected.toLowerCase()
  )
    throw Error('ACCOUNT')
  const webhook = await startupRead(api.getWebhookInfo, hosted)
  if (webhook.url) throw Error('WEBHOOK')
  console.log('Подключён @' + bot.username + '. Вебхук отсутствует.')
  let site = permanent
  // The HTTP server needs the configured origin for the authentication
  // probe. Chat buttons only receive the URL once that probe succeeds.
  let published = !hosted
  const origin = () => site
  process.env.DAYBYDONE_DB = join(directory, 'bot-' + bot.id + '.sqlite')
  if (hosted) {
    ensurePrivateDirectory()
    provisionDiary(process.env.DAYBYDONE_DB, process.env.DAYBYDONE_IMPORT)
  }
  // Take a verified copy on the persistent volume before initializing any new schema.
  const backups = hosted
    ? scheduleBackups(process.env.DAYBYDONE_DB, console, {
        upload: process.env.DAYBYDONE_OFFSITE === '1' ? uploadOffsite : undefined,
      })
    : undefined
  await backups?.ready
  const runtime = await loadRuntime({
    api,
    origin: () => (published ? site : ''),
    bot,
    policy: publicInfo?.policy,
  })
  const health = createHealth({ db: runtime.db, backupFresh: backups?.isFresh })
  const monitor = setInterval(() => void health.ready(), 60000)
  monitor.unref()
  // Reserve the same local port in both modes to avoid two pollers for one bot.
  const server = chatOnly
    ? createServer((s) => s.destroy())
    : createWebServer({ token, origin, endpoints: runtime.endpoints, health, publicPages: publicInfo?.pages })
  let tunnel, previousMenu, ours, launchError
  try {
    if (hosted) await runtime.resumeInterruptedWrites()
    const container = hosted && process.env.DAYBYDONE_CONTAINER === '1'
    server.listen(container ? containerPort() : 5180, container ? '0.0.0.0' : '127.0.0.1')
    await once(server, 'listening')
    const check = await runtime.db.get('PRAGMA quick_check')
    if (check.quick_check !== 'ok') throw Error('SQLITE_CHECK')
    console.log('База SQLite открыта. Проверка целостности пройдена.')
    if (chatOnly) {
      console.log('Работает чат без Mini App. Открой https://t.me/' + bot.username + ' и отправь /start.')
    } else if (hosted) {
      console.log('Проверяем постоянный адрес ' + site)
      void publishHostedApp(api, site, html, () => {
        published = true
      }).catch((error) => {
        launchError = error
        control.abort()
      })
    } else {
      const startTunnel = process.argv.includes('--localhost-run') ? localhostTunnel : quickTunnel
      tunnel = startTunnel(server.address().port, signal, () => {
        console.warn('Временный туннель остановлен. Повтори команду запуска для новой ссылки.')
        process.exitCode = 1
        control.abort()
      })
      site = await tunnel.address
      console.log('Проверяем временный адрес ' + site)
      await checkPublicSite(site, html, signal)
      previousMenu = await api.getChatMenuButton({}, signal)
      if (
        previousMenu.type === 'web_app' &&
        isTunnelUrl(previousMenu.web_app?.url) &&
        previousMenu.text === 'Дневник'
      ) {
        previousMenu = { type: 'commands' }
      }
      ours = site + '/'
      await setDiaryMenu(api, previousMenu, ours)
      console.log(
        'Открой https://t.me/' +
          bot.username +
          ', отправь /start и нажми «Открыть приложение». Меню обновляется.',
      )
      // The menu can take over a minute to propagate. Accept /start immediately.
      void confirmDiaryMenu(api, ours, signal)
        .then(() => {
          console.log(
            'Кнопка «Дневник» подтверждена. Открой https://t.me/' + bot.username + ' и отправь /start.',
          )
        })
        .catch(() => {
          if (signal.aborted) return
          console.warn(
            'Кнопку меню подтвердить не удалось. Отправь /start в https://t.me/' +
              bot.username +
              ' и нажми «Открыть приложение» под ответом.',
          )
        })
    }
    console.log(
      hosted
        ? 'Сервер DayByDone запущен.'
        : 'Оставь Mac включённым. Для штатной остановки нажми Control + C.',
    )
    runtime.startReminders()
    await poll({
      health,
      api,
      kv: runtime.kv,
      message: runtime.message,
      callback: runtime.callback,
      botId: bot.id,
      signal,
      onStatus: (text) => console.log(text),
    })
    if (launchError) throw launchError
  } finally {
    clearInterval(monitor)
    control.abort()
    tunnel?.stop()
    if (server.listening) server.close()
    if (!hosted && ours && previousMenu) {
      try {
        const current = await api.getChatMenuButton()
        if (pointsTo(current, ours) && current.text === 'Дневник')
          await api.setChatMenuButton({ menu_button: JSON.stringify(previousMenu) })
      } catch {
        console.warn('Не удалось вернуть прежнюю кнопку. Новый запуск обновит ссылку.')
      }
    }
    backups?.stop()
    runtime.close()
  }
}
main().catch((err) => {
  if (err.message === 'STOPPED' || err.code === 499) return
  console.error(
    failures[err.code] ??
      failures[err.message] ??
      'Запуск остановлен. Проверь права на папку данных и доступ к сети.',
    Number.isInteger(err.code) ? 'HTTP ' + err.code : '',
  )
  if (err.message?.startsWith('TUNNEL_'))
    console.log('Для запуска чата с базой без Mini App выполни npm run telegram:chat.')
  process.exitCode = 1
})
