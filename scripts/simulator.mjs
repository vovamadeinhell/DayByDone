// Local development only. The two aliases are scoped to this Node process.
// The production bundle and serverless code never import the simulator.
import { createServer } from 'node:http'
import { registerHooks } from 'node:module'
import { readFile } from 'node:fs/promises'
import { extname } from 'node:path'

const port = Number(process.env.SIM_PORT ?? 5174)
if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Invalid SIM_PORT')
const host = '127.0.0.1:' + port
const origin = 'http://' + host
const aliases = new Map([
  ['sdk', new URL('./sim/local-sdk.mjs', import.meta.url).href],
  ['sdk/db', new URL('../tests/sdk-db.js', import.meta.url).href],
])
registerHooks({
  resolve(specifier, context, next) {
    if (aliases.has(specifier)) return { url: aliases.get(specifier), shortCircuit: true }
    return next(specifier, context)
  },
})
const { collectReplies, EndpointError } = await import('sdk')
const { default: message } = await import('../tgcloud/handlers/message.js')
const { default: callback } = await import('../tgcloud/handlers/callback_query.js')
const endpoints = new Map()
for (const name of ['openDiary', 'saveDiary', 'assistant', 'deleteDiary']) {
  const handler = await import('../tgcloud/endpoints/' + name + '.js')
  endpoints.set(name, handler.default)
}
const user = { id: 7001, first_name: 'Александр', is_bot: false }
const chat = { id: user.id, type: 'private' }
let sequence = 0
async function handleChat(input) {
  const update_id = ++sequence
  if (typeof input.text === 'string' && input.text.trim() && input.text.length <= 4096) {
    const payload = { from: user, chat, text: input.text, message_id: update_id }
    return collectReplies(() => message(payload, { update: { update_id, message: payload } }))
  }
  if (typeof input.callback === 'string' && /^[a-zA-Z0-9:-]{1,64}$/.test(input.callback)) {
    const payload = { from: user, id: 'callback' + update_id, message: { chat }, data: input.callback }
    return collectReplies(() => callback(payload, { update: { update_id, callback_query: payload } }))
  }
  throw new EndpointError('Invalid message', { code: 'INVALID_INPUT' })
}
async function handleEndpoint({ name, input, start }) {
  const handler = endpoints.get(name)
  if (!handler || typeof start !== 'string' || !/^[a-z0-9_-]{0,24}$/.test(start))
    throw new EndpointError('Invalid call', { code: 'INVALID_INPUT' })
  const result = await handler(input, { initData: { user, start_param: start } })
  return { result }
}

const dist = new URL('../dist-telegram/', import.meta.url)
const shell = new URL('./sim/', import.meta.url)
const index = await readFile(new URL('index.html', dist), 'utf8')
const app = index.replace(/https:\/\/telegram\.org\/js\/telegram-web-app\.js(?:\?\d+)?/, '/sim-sdk.js')
if (index === app) throw Error('Run npm run build:telegram before starting the simulator')
const pages = new Map([
  ['/', 'index.html'],
  ['/sim-sdk.js', 'sim-sdk.js'],
  ['/chat.js', 'chat.js'],
  ['/chat.css', 'chat.css'],
])
const types = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json; charset=utf-8',
}
function respond(res, status = 404, body = '', extension = '.json') {
  res.writeHead(status, { 'Content-Type': types[extension] })
  res.end(body)
}
async function asset(res, path) {
  if (path === '/app/') return respond(res, 200, app, '.html')
  let file
  if (pages.has(path)) file = new URL(pages.get(path), shell)
  else if (/^\/app\/(logo\.svg|assets\/[\w.-]+\.(?:js|css|woff2|svg|png))$/.test(path))
    file = new URL(path.slice(5), dist)
  if (!file) return respond(res)
  try {
    return respond(res, 200, await readFile(file), extname(path === '/' ? '/index.html' : path))
  } catch {
    return respond(res)
  }
}
const sizeLimit = 2 * 1024 * 1024
async function request(req, res) {
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; font-src 'self' data:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; frame-ancestors 'self'; form-action 'none'; base-uri 'none'; object-src 'none'",
  )
  const h = req.headers
  if (
    h.host !== host ||
    (h.origin && h.origin !== origin) ||
    (h['sec-fetch-site'] &&
      !['none', 'same-origin'].includes(h['sec-fetch-site']) &&
      !(req.method === 'GET' && req.url === '/' && h['sec-fetch-mode'] === 'navigate'))
  )
    return respond(res, 403)
  const path = req.url.split('?')[0]
  if (req.method === 'GET') return asset(res, path)
  if (req.method !== 'POST' || !['/chat', '/call'].includes(req.url)) return respond(res)
  if (h.origin !== origin || h['x-daybydone-simulator'] !== '1' || h['content-type'] !== 'application/json')
    return respond(res, 403)
  if (Number(h['content-length']) > sizeLimit) return respond(res, 413)
  const parts = []
  let size = 0
  for await (const part of req) {
    size += part.length
    if (size > sizeLimit) return respond(res, 413)
    parts.push(part)
  }
  let body
  try {
    body = JSON.parse(Buffer.concat(parts).toString('utf8'))
  } catch {
    return respond(res, 400)
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return respond(res, 400)
  try {
    const result = path === '/chat' ? { messages: await handleChat(body) } : await handleEndpoint(body)
    respond(res, 200, JSON.stringify(result))
  } catch (error) {
    if (!(error instanceof EndpointError)) return respond(res, 500)
    respond(res, 200, JSON.stringify({ error: { type: error.type, parameters: error.parameters } }))
  }
}
const server = createServer({ requestTimeout: 10000 }, (req, res) => {
  request(req, res).catch(() => {
    if (!res.headersSent) respond(res, 500)
  })
})
server.listen(port, '127.0.0.1', () =>
  console.log('Симулятор DayByDone · ' + origin + '\nДанные удаляются после остановки сервера.'),
)
