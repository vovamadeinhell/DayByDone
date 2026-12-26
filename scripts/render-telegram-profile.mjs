// Reuse the actual vector mark, terrain and fonts from the Mini App.
// node scripts/render-telegram-profile.mjs (or point CHROMIUM_PATH to a local Chromium)
import { readFile, mkdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const local = (path) => new URL('../' + path, import.meta.url)
const logo = await readFile(local('public/logo.svg'), 'utf8')
const font = async (set) =>
  (
    await readFile(
      local('node_modules/@fontsource-variable/manrope/files/manrope-' + set + '-wght-normal.woff2'),
    )
  ).toString('base64')
const server = await createServer({
  root: fileURLToPath(local('')),
  configFile: false,
  esbuild: { jsx: 'automatic' },
  optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true, hmr: false, watch: null },
})
let terrain
try {
  const { Terrain } = await server.ssrLoadModule('/src/Terrain.tsx')
  // A static print shows the completed route instead of its starting animation frame.
  terrain = renderToStaticMarkup(createElement(Terrain)).replace(/ stroke-dash(?:offset|array)="[^"]*"/g, '')
} finally {
  await server.close()
}
const css = `
 @font-face{font-family:Manrope;src:url(data:font/woff2;base64,${await font('latin')});font-weight:200 800}
 @font-face{font-family:Manrope;src:url(data:font/woff2;base64,${await font('cyrillic')});font-weight:200 800;unicode-range:U+0400-045F}
 *{box-sizing:border-box}
 body{margin:0;position:relative;width:100vw;height:100vh;overflow:hidden;color:#fff;font-family:Manrope,sans-serif}
 .mark, .terrain {position:absolute}
 .mark svg{display:block;width:100%;height:100%}
 .avatar{
   background:
     radial-gradient(ellipse 69% 65% at 22% 25%, #1f487466, transparent 88%),
     radial-gradient(ellipse 77% 74% at 81% 74%, #6548cd52, transparent 87%),
     linear-gradient(137deg,#111932,#171636 54%,#211c46)
 }
 /* Last node stays 7.5% inside Telegram's circular crop, even on a 40 px thumbnail. */
 .avatar .mark{width:740px;height:740px;top:165px;left:152px;filter:drop-shadow(0 14px 14px #0707184d) drop-shadow(0 0 50px #887aff24)}
 .cover{background:
  radial-gradient(ellipse 52% 78% at 84% 61%,#523e9c,transparent),
  linear-gradient(117deg,#131427,#231e42 59%,#2e2753)}
 .cover .mark{width:62px;height:62px;left:40px;top:59px;}
 .terrain{width:570px;height:308px;bottom:0;right:0;mask-image:linear-gradient(90deg, transparent 6%, #0005 34%, #000 57%)}
 h1,p{position:absolute;margin:0;left:40px;line-height:1}
 h1{font-size:54px;font-weight:800;letter-spacing:-2.7px;top:144px}
 p{font-size:23px;font-weight:550;letter-spacing:-.5px;top:218px;left:43px;color:#d3ccef}
`
await mkdir(local('telegram-profile/'), { recursive: true })
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || undefined,
  args: ['--force-color-profile=srgb'],
})
try {
  const page = await browser.newPage({ deviceScaleFactor: 1 })
  await page.route('**/*', (route) => route.abort())
  for (const [name, width, height, extra] of [
    ['avatar', 1024, 1024, ''],
    ['cover', 640, 360, terrain + '<h1>DayByDone</h1><p>Дневник развития</p>'],
  ]) {
    await page.setViewportSize({ width, height })
    await page.setContent(
      `<!doctype html><html lang="ru"><head><meta charset="utf-8"><style>${css}</style></head><body class="${name}"><div class="mark">${logo}</div>${extra}</body></html>`,
    )
    await page.evaluate(async () => {
      // Leave a quiet area around the wordmark and the flag.
      for (const star of document.querySelectorAll('.terrain > circle, .terrain > path[fill="#e6dcff"]')) {
        const { x, y } = star.getBBox()
        if ((x < 206 && y > 50) || (x > 366 && x < 416 && y < 56)) star.remove()
      }
      await document.fonts.ready
    })
    await page.screenshot({
      path: fileURLToPath(local('telegram-profile/' + name + '.jpg')),
      type: 'jpeg',
      quality: 98,
    })
    console.log(name + '.jpg', width, height)
  }
} finally {
  await browser.close()
}
