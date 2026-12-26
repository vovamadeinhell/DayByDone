import { readFileSync, writeFileSync, renameSync, unlinkSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { createBotApi } from '../server/bot-api.mjs'
import { ensurePrivateDirectory, tokenFile } from '../server/paths.mjs'
process.umask(0o077)
async function save() {
  if (process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0') throw Error('TLS')
  const token = readFileSync(0, 'utf8').trim()
  if (!/^[1-9]\d{4,17}:[a-zA-Z0-9_-]{24,128}$/.test(token)) throw Error('INVALID_BOT_TOKEN')
  const me = await createBotApi(token).getMe()
  if (!me?.is_bot || String(me.id) !== token.split(':')[0] || !/^[a-zA-Z0-9_]+$/.test(me.username))
    throw Error('INVALID_BOT_TOKEN')
  console.log(
    'Telegram подтвердил бота @' +
      me.username +
      ' · ' +
      String(me.first_name).replace(/[\x00-\x1f\x7f]/g, ''),
  )
  ensurePrivateDirectory()
  const file = tokenFile + '.' + randomUUID()
  writeFileSync(file, token + '\n', { mode: 0o600, flag: 'wx' })
  try {
    renameSync(file, tokenFile)
  } catch (error) {
    unlinkSync(file)
    throw error
  }
  console.log('Готово. Доступ сохранён на этом Mac в закрытой папке DayByDoneDemo.')
}
try {
  await save()
} catch (error) {
  if (error.message === 'INVALID_BOT_TOKEN' || [401, 404].includes(error.code))
    console.error('Токен не подошёл. Скопируй API Token именно своего бота и повтори вход.')
  else if (error.message === 'TELEGRAM_API_ERROR')
    console.error('Нет ответа от Telegram. Проверь соединение с api.telegram.org и повтори вход.')
  else if (error.message === 'TLS') console.error('Для Telegram нужна включённая проверка TLS.')
  else console.error('Не удалось сохранить токен в папку пользователя DayByDoneDemo. Проверь права доступа.')
  process.exitCode = 1
}
