import { createServer } from 'node:http'
import { promisify } from 'node:util'
import { gzip, brotliCompress, constants } from 'node:zlib'
import { readFile } from 'node:fs/promises'
import { extname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { verifyInitData } from './telegram-auth.mjs'

const mime = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
}
const maxBody = 2 * 1024 * 1024
const build = fileURLToPath(new URL('../dist-bot/', import.meta.url))
const zip = promisify(gzip)
const brotli = promisify(brotliCompress)
function send(res, status, body, type = 'application/json; charset=utf-8') {
  res.writeHead(status, { 'Content-Type': type })
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body))
}
function refuse(res, status, code = 'INVALID_INPUT') {
  return send(res, status, { error: { code } })
}
async function parse(req) {
  const chunks = []
  let bytes = 0
  for await (const chunk of req) {
    bytes += chunk.length
    if (bytes > maxBody) throw Error('TOO_LARGE')
    chunks.push(chunk)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}
export function createWebServer({ token, origin, endpoints, dist = build, health, publicPages }) {
  const compressed = new Map()
  async function staticFile(req, res, file) {
    const type = mime[extname(file)]
    const asset = file.startsWith('assets/')
    const canCompress = /\.(js|html|css)$/.test(file)
    const accept = (req.headers['accept-encoding'] || '').split(',').map((s) => s.trim())
    const encoding = canCompress && (accept.includes('br') ? 'br' : accept.includes('gzip') ? 'gzip' : '')
    const key = file + ':' + encoding
    let bytes = compressed.get(key)
    if (!bytes) {
      bytes = await readFile(resolve(dist, file))
      if (encoding === 'br') bytes = await brotli(bytes, { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } })
      if (encoding === 'gzip') bytes = await zip(bytes)
      if (asset && encoding) compressed.set(key, bytes)
    }
    if (asset) res.setHeader('Cache-Control', 'private, max-age=86400, immutable')
    if (canCompress) res.setHeader('Vary', 'Accept-Encoding')
    if (encoding) res.setHeader('Content-Encoding', encoding)
    res.setHeader('Content-Length', bytes.length)
    return send(res, 200, bytes, type)
  }
  async function request(req, res) {
    res.setHeader('Cache-Control', 'private, no-store')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()')
    res.setHeader(
      'Content-Security-Policy',
      [
        "default-src 'self'",
        "object-src 'none'",
        "base-uri 'none'",
        "form-action 'none'",
        "script-src 'self' https://telegram.org",
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: blob:",
        "font-src 'self' data:",
        "frame-ancestors 'self' https://telegram.org https://*.telegram.org https://*.t.me",
      ].join('; '),
    )
    const path = req.url.split('?')[0]
    if (req.method === 'GET' || req.method === 'HEAD') {
      if (path === '/health') {
        const ok = (await health?.ready()) === true
        return send(res, ok ? 200 : 503, { ok })
      }
      if (['/privacy', '/terms', '/consent'].includes(path) && publicPages?.has(path)) {
        res.setHeader('X-Robots-Tag', 'noindex, nofollow')
        return send(res, 200, publicPages.get(path), mime['.html'])
      }
      // Only the finished public assets are served. Never mount the project or the data directory.
      if (
        path !== '/' &&
        path !== '/logo.svg' &&
        !/^\/assets\/[a-zA-Z0-9._-]+\.(?:js|css|woff2|png|svg)$/.test(path)
      )
        return refuse(res, 404)
      const file = path === '/' ? 'index.html' : path.slice(1)
      try {
        await staticFile(req, res, file)
        if (path === '/') health?.pageResult(true)
        return
      } catch {
        if (path === '/') health?.pageResult(false)
        return refuse(res, 404)
      }
    }
    const name = /^\/api\/(openDiary|saveDiary|deleteDiary|assistant)$/.exec(req.url)?.[1]
    if (req.method !== 'POST' || !name || !endpoints.has(name)) return refuse(res, 404)
    const site = typeof origin === 'function' ? origin() : origin
    if (!site || req.headers.origin !== site) return refuse(res, 403, 'UNAUTHORIZED')
    if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] ?? '')) return refuse(res, 415)
    if (Number(req.headers['content-length']) > maxBody) return refuse(res, 413)
    let body
    try {
      body = await parse(req)
    } catch (e) {
      return refuse(res, e?.message === 'TOO_LARGE' ? 413 : 400)
    }
    let initData
    try {
      initData = verifyInitData(body?.initData, token)
    } catch {
      return refuse(res, 401, 'UNAUTHORIZED')
    }
    try {
      const result = await endpoints.get(name)(body.input, { initData })
      send(res, 200, { result })
      health?.apiResult(name, true)
      return
    } catch (e) {
      const code =
        e?.type === 'ENDPOINT_ERROR' && /^[A-Z_]{2,28}$/.test(e.parameters?.code)
          ? e.parameters.code
          : 'UNAVAILABLE'
      const status =
        { UNAUTHORIZED: 401, CONFLICT: 409, RATE_LIMIT: 429, AI_LIMIT: 429, UNAVAILABLE: 503 }[code] ?? 400
      if (status >= 500 || ['AI_TIMEOUT', 'AI_RESPONSE', 'AI_UNAVAILABLE'].includes(code))
        health?.apiResult(name, false)
      return refuse(res, status, code)
    }
  }
  return createServer({ requestTimeout: 20000, headersTimeout: 10000, maxHeaderSize: 16384 }, (req, res) => {
    request(req, res).catch(() => {
      health?.apiResult('internal', false)
      if (!res.headersSent) refuse(res, 500, 'UNAVAILABLE')
      else res.destroy()
    })
  })
}
