import { createServer } from 'node:http'
import { containerPort } from './hosting.mjs'

const env = process.env
// The first deploy provisions the volume and HTTPS. Do not poll Telegram, change
// the menu or create a new diary while the original bot can still be running.
if (env.DAYBYDONE_ACTIVE !== '1') {
  const port = containerPort()
  createServer((req, res) => {
    const ready = ['GET', 'HEAD'].includes(req.method) && ['/', '/health'].includes(req.url)
    res.writeHead(ready ? (req.url === '/health' ? 503 : 200) : 404, {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
    })
    res.end(ready ? 'DayByDone · Идёт настройка сервера.' : '')
  }).listen(port, '0.0.0.0', () => {
    console.log('DayByDone ожидает переноса базы и настройки HTTPS. Порт ' + port + '. Telegram отключён.')
  })
} else {
  env.TELEGRAM_BOT_TOKEN ||= env.BOT_TOKEN || ''
  if (!env.TELEGRAM_BOT_TOKEN.trim()) throw Error('Заполни поле Bot Token в панели Bothost.')
  env.DAYBYDONE_CONTAINER = '1'
  env.DAYBYDONE_DATA_DIR = '/app/data/daybydone'
  env.DAYBYDONE_SQLITE_JOURNAL = 'delete'
  if (!env.DAYBYDONE_PUBLIC_URL && env.DOMAIN)
    env.DAYBYDONE_PUBLIC_URL = env.DOMAIN.startsWith('https://') ? env.DOMAIN : 'https://' + env.DOMAIN
  process.argv.push('--hosted')
  await import('./main.mjs')
}
