import { lstatSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { createBotApi } from '../server/bot-api.mjs'
import { directory, getToken, tokenFile } from '../server/paths.mjs'
import { checkPublicSite, isTunnelUrl } from '../server/tunnel.mjs'

const commands = 'start today journal journey stats week month ideas projects settings help'.split(' ')
const tables = [
  'users',
  'user_settings',
  'projects',
  'goals',
  'skills',
  'journal_entries',
  'entry_skills',
  'achievements',
  'open_questions',
  'recommendations',
  'drafts',
  'daily_summaries',
  'reports',
  'milestones',
  'milestone_sources',
  'ai_usage',
]

function problem(message) {
  process.exitCode = 1
  console.error(message)
}

function checkDatabase(botId) {
  const file = join(directory, 'bot-' + botId + '.sqlite')
  let db
  try {
    const folder = lstatSync(directory)
    const info = lstatSync(file)
    if (
      !folder.isDirectory() ||
      !info.isFile() ||
      info.nlink !== 1 ||
      [folder, info].some((s) => s.uid !== process.getuid() || s.mode & 0o077)
    )
      return problem('Проверь права на личную папку DayByDoneDemo и файл SQLite.')
    db = new DatabaseSync(file, { readOnly: true })
    if (db.prepare('PRAGMA quick_check').get()?.quick_check !== 'ok')
      return problem('База SQLite не прошла проверку целостности.')
    const names = new Set(
      db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all()
        .map((row) => row.name),
    )
    if (!names.has('local_store') || !tables.every((name) => names.has(name)))
      return problem('В базе SQLite отсутствуют нужные таблицы.')
    console.log('SQLite прошла проверку целостности. Таблиц дневника — ' + tables.length + '.')
  } catch (error) {
    problem(
      error.code === 'ENOENT'
        ? 'Файл SQLite пока не создан. Выполни npm run telegram:lhr.'
        : 'Не удалось проверить SQLite. Проверь права доступа к папке DayByDoneDemo.',
    )
  } finally {
    db?.close()
  }
}

async function checkMenu(menu) {
  if (menu?.type !== 'web_app' || menu.text !== 'Дневник')
    return problem(
      'Кнопка «Дневник» пока не подтверждена. Если бот запущен, попробуй /start. Иначе выполни npm run telegram:lhr.',
    )
  const url = menu.web_app?.url
  if (!isTunnelUrl(url)) return problem('У кнопки «Дневник» другой адрес. Проверка ссылки пропущена.')
  let html
  try {
    html = readFileSync(new URL('../dist-bot/index.html', import.meta.url), 'utf8')
  } catch {
    return problem('Сборка Mini App не найдена. Выполни npm run build:bot.')
  }
  try {
    const origin = new URL(url).origin
    const sameServer = await fetch('http://127.0.0.1:5180/api/openDiary', {
      method: 'POST',
      redirect: 'error',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: '{}',
      signal: AbortSignal.timeout(3000),
    }).catch(() => null)
    if (!sameServer) return problem('Сервер Mini App на Mac не отвечает. Проверь окно запуска бота.')
    if (sameServer.status === 403)
      return problem(
        'В меню Telegram ещё другой адрес. Отправь /start и нажми «Открыть приложение» под свежим ответом.',
      )
    if (sameServer.status !== 401) return problem('Не удалось проверить защиту локального дневника.')
    await checkPublicSite(origin, html, AbortSignal.timeout(20000))
    console.log('Кнопка «Дневник» подключена. Mini App доступен. Запрос без подписи отклонён.')
  } catch {
    problem('Не удалось подтвердить работу Mini App. Проверь соединение и окно запуска бота.')
  }
}

async function main() {
  if (process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0') return problem('Включи проверку TLS перед запуском.')
  // Avoid creating the login directory when this command runs before the first login.
  if (!process.env.TELEGRAM_BOT_TOKEN) lstatSync(tokenFile)
  const token = getToken()
  const api = createBotApi(token)
  const bot = await api.getMe()
  const expected = process.env.DAYBYDONE_BOT_USERNAME?.trim().replace(/^@/, '') || ''
  if (
    !expected ||
    !bot?.is_bot ||
    String(bot.id) !== token.split(':')[0] ||
    bot.username?.toLowerCase() !== expected.toLowerCase()
  )
    return problem('Проверь DAYBYDONE_BOT_USERNAME и токен тестового бота.')
  console.log('Telegram подтвердил @' + bot.username + '.')
  checkDatabase(bot.id)
  const [webhook, menu, list] = await Promise.all([
    api.getWebhookInfo(),
    api.getChatMenuButton(),
    api.getMyCommands(),
  ])
  if (webhook.url) problem('В Telegram активен вебхук. Запуск с Mac недоступен.')
  else console.log('Вебхук отсутствует.')
  const names = new Set(list.map((item) => item.command))
  if (list.length !== commands.length || !commands.every((name) => names.has(name)))
    problem(
      'Проверь список команд в BotFather. Ожидается ' + commands.length + ', получено ' + list.length + '.',
    )
  else console.log('Команды в Telegram проверены. Всего ' + list.length + '.')
  await checkMenu(menu)
}

main().catch((error) => {
  if (error.message === 'TELEGRAM_API_ERROR' && error.code !== 401)
    problem('Telegram не ответил на проверку. Код ' + error.code + '.')
  else problem('Проверь доступ к токену. Для входа выполни npm run telegram:login.')
})
