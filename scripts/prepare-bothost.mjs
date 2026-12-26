import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'

process.chdir(fileURLToPath(new URL('../', import.meta.url)))
const files = new Map()
function add(name, bytes = readFileSync(name)) {
  if (files.has(name)) throw Error('Повтор файла ' + name)
  if (!name.endsWith('.woff2') && /\b\d{6,}:[\w-]{30,}|-----BEGIN [\w ]*PRIVATE KEY-----/.test(String(bytes)))
    throw Error('Проверь содержимое ' + name)
  files.set(name, bytes)
}

// Build entirely in memory. Keep the running Mac version and any stale assets
// out of this package. Do not copy the contents of public/ or any data folder.
const { output } = await build({
  mode: 'bot',
  define: { 'import.meta.env.DAYBYDONE_BOTHOST': 'true' },
  logLevel: 'warn',
  build: { write: false, copyPublicDir: false, sourcemap: false },
})
for (const item of output) {
  if (item.fileName === 'index.html') continue
  if (!/^assets\/[\w.-]+\.(js|css|woff2|svg|png)$/.test(item.fileName)) throw Error(item.fileName)
  add('dist-bot/' + item.fileName, item.type === 'chunk' ? item.code : item.source)
}
const html = String(output.find((item) => item.fileName === 'index.html').source)
const cyrillic = output.find((item) => /\/manrope-cyrillic-wght-normal-[\w-]+\.woff2$/.test(item.fileName))
const preload = cyrillic
  ? '<link rel="preload" as="font" type="font/woff2" crossorigin href="./' + cyrillic.fileName + '">'
  : ''
const main = html.match(/<script type="module"[^>]*src="\.\/(assets\/[\w-]+\.js)"/)
const sdk = '<script src="https://telegram.org/js/telegram-web-app.js'
if (!main || !html.includes(sdk)) throw Error('Не найден основной скрипт Mini App.')
const digest = createHash('sha256')
  .update(files.get('dist-bot/' + main[1]))
  .digest('hex')
add(
  'dist-bot/index.html',
  html
    .replace('</title>', '</title>\n    ' + preload)
    .replace(
      '<div id="root"></div>',
      '<div id="root"><main class="cloud-start stack" role="status"><img src="./logo.svg" width="50" alt="DayByDone"><h2>Открываем дневник…</h2></main></div>',
    )
    .replace(sdk, sdk.replace('<script ', '<script async id="telegram-sdk" '))
    .replace(main[0], main[0].replace('src=', 'data-sha256="' + digest + '" src=')),
)
add('dist-bot/logo.svg', readFileSync('public/logo.svg'))

// Explicit allowlist only. The operator scripts and guides are outside the
// public directory and are not copied into the running Docker image.
for (const path of [
  'scripts/check-availability.mjs',
  'scripts/restore-offsite.mjs',
  'docs/PORTFOLIO.md',
  'docs/OFFSITE.md',
  'docs/DEVICE-CHECK.md',
])
  add(path)
for (const file of [
  'backup',
  'bothost',
  'bot-api',
  'database',
  'gigachat',
  'health',
  'hosting',
  'main',
  'menu',
  'offsite',
  'paths',
  'public-pages',
  'runtime-db',
  'runtime',
  'sdk',
  'telegram-auth',
  'tunnel',
  'web',
])
  add('server/' + file + '.mjs')
for (const file of [
  'schema',
  'endpoints/assistant',
  'endpoints/deleteDiary',
  'endpoints/openDiary',
  'endpoints/saveDiary',
  'handlers/callback_query',
  'handlers/message',
  'tasks/reminders',
  'lib/access',
  'lib/analysisText',
  'lib/bot',
  'lib/botTime',
  'lib/context',
  'lib/gigaTransport',
  'lib/intelligence',
  'lib/protocol',
  'lib/relations',
  'lib/repository',
])
  add('tgcloud/' + file + '.js')
const metadata = { name: 'daybydone-bot', version: '1.0.0', engines: { node: '>=22.16.0' } }
const json = (object) => JSON.stringify(object, null, 2) + '\n'
add('index.js', "import './server/bothost.mjs'\n")
add('bothost.json', json({ main: 'index.js', language: 'node' }))
add(
  'package.json',
  json({
    ...metadata,
    private: true,
    type: 'module',
    main: 'index.js',
    scripts: { start: 'node index.js', 'monitor:check': 'node scripts/check-availability.mjs' },
  }),
)
add(
  'package-lock.json',
  json({
    name: metadata.name,
    version: metadata.version,
    lockfileVersion: 3,
    requires: true,
    packages: { '': metadata },
  }),
)
add('.gitignore', 'data/\n*.sqlite*\n*.db*\n*.token\n.env*\n*.pem\n*.key\n*.log\nnode_modules/\n.DS_Store\n')
add(
  'Dockerfile',
  `FROM node:22-alpine
WORKDIR /app
COPY package.json index.js ./
COPY server/ ./server/
COPY tgcloud/ ./tgcloud/
COPY dist-bot/ ./dist-bot/
EXPOSE 3000
CMD ["node", "index.js"]
`,
)

// A fresh tree on every run keeps even manually added files out of the ZIP.
mkdirSync('output', { recursive: true })
const folder = mkdtempSync('output/bothost-')
for (const [name, bytes] of files) {
  const path = join(folder, name)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, bytes, { flag: 'wx' })
}
const archive = 'output/DayByDone-Bothost.zip'
execFileSync('zip', ['-q', '-X', resolve(folder + '.zip'), ...files.keys()], { cwd: folder })
renameSync(folder + '.zip', archive)
console.log('Файлов в сборке Bothost — ' + files.size + '.\n' + archive + '\n' + folder)
