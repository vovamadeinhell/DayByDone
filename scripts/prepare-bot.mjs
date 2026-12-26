// Load the diary and its quick editor before starting large downloads over a temporary tunnel.
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
const root = new URL(
  process.argv.includes('--staged') ? '../output/bot-staged/' : '../dist-bot/',
  import.meta.url,
)
const index = new URL('index.html', root)
const [html, boot, quick, styles, logo] = await Promise.all([
  readFile(index, 'utf8'),
  readFile(new URL('../server/boot.js', import.meta.url), 'utf8'),
  readFile(new URL('../server/quick.html', import.meta.url), 'utf8'),
  readFile(new URL('../server/quick.css', import.meta.url), 'utf8'),
  readFile(new URL('logo.svg', root), 'utf8'),
])
const css = html.match(/<link rel="stylesheet"[^>]+href="\.\/(assets\/[\w.-]+\.css)"[^>]*>/)
const main = html.match(/<script type="module"[^>]+src="\.\/(assets\/[\w.-]+\.js)"[^>]*><\/script>/)
const sdk = '<script src="https://telegram.org/js/telegram-web-app.js?65"></script>'
const blank = '<div id="root"></div>'
const preload = [...html.matchAll(/<link rel="modulepreload"[^>]+href="(\.\/assets\/[\w.-]+\.js)"/g)].map(
  (m) => m[1],
)
if (!css || !main || !html.includes(sdk) || !html.includes(blank))
  throw Error('Не удалось подготовить запуск Mini App.')
const name = 'assets/start-' + createHash('sha256').update(boot).digest('hex').slice(0, 16) + '.js'
const start =
  '<script id="quick-start" src="./' +
  name +
  '" data-main="./' +
  main[1] +
  '" data-styles="./' +
  css[1] +
  '" data-preload="' +
  preload.join(' ') +
  '"></script>'
await writeFile(new URL(name, root), boot)
await writeFile(
  index,
  html
    .replace(
      sdk,
      '<link rel="preload" as="script" href="./' +
        name +
        '"><script async id="telegram-sdk" src="https://telegram.org/js/telegram-web-app.js?65"></script>',
    )
    .replace(/<link rel="modulepreload"[^>]+>/g, '')
    .replace(main[0], '')
    .replace(css[0], () => '<style>' + styles + '</style>')
    .replace(blank, () => '<div id="root">' + quick.replace('LOGO_SVG', logo) + '</div>' + start),
)
