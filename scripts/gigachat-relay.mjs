// Optional loopback-only service behind a private HTTPS reverse proxy.
// No client-set URL, authorization header or arbitrary chat options are forwarded.
import { createServer } from 'node:http'
import { timingSafeEqual } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { AIError, complete, model, serialQueue, validConfig } from '../tgcloud/lib/gigaTransport.js'

const permitted = new Set(['model', 'stream', 'max_tokens', 'messages', 'response_format'])
function validPayload(p) {
  return (
    p?.model === model &&
    p.stream === false &&
    p.max_tokens === 1800 &&
    Object.keys(p).every((k) => permitted.has(k)) &&
    Array.isArray(p.messages) &&
    p.messages.length === 2 &&
    p.messages.every(
      (m, i) =>
        m?.role === (i ? 'user' : 'system') && typeof m.content === 'string' && Object.keys(m).length === 2,
    ) &&
    p.response_format?.type === 'json_schema' &&
    p.response_format?.strict === true
  )
}
const network = (url, options, deadline) =>
  fetch(url, {
    ...options,
    redirect: 'error',
    signal: AbortSignal.timeout(Math.max(1, deadline - Date.now())),
  })

export function createRelay(env, fetcher = network) {
  const cfg = {
    version: 'relay',
    dailyLimit: 1,
    key: env.GIGACHAT_AUTH_KEY,
    scope: env.GIGACHAT_SCOPE || 'GIGACHAT_API_PERS',
  }
  if (
    !validConfig(cfg) ||
    !/^[A-Za-z0-9_-]{32,256}$/.test(env.GIGACHAT_RELAY_TOKEN || '') ||
    env.NODE_TLS_REJECT_UNAUTHORIZED === '0'
  ) {
    throw Error('Проверь настройки ключей и TLS.')
  }
  const expected = Buffer.from('Bearer ' + env.GIGACHAT_RELAY_TOKEN)
  const queue = serialQueue()
  let cached = null
  let blockedUntil = 0
  const tokens = {
    get: () => cached,
    set: (_, value) => {
      cached = value
    },
    delete: () => {
      cached = null
    },
  }
  const serve = async (req, res) => {
    const send = (status, data = {}) => {
      if (!res.destroyed) {
        res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
        res.end(JSON.stringify(data))
      }
    }
    if (req.method !== 'POST' || req.url !== '/v1/chat/completions') return send(404)
    const supplied = Buffer.from(req.headers.authorization || '')
    if (expected.length !== supplied.length || !timingSafeEqual(expected, supplied)) return send(401)
    if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) return send(415)
    const deadline = Date.now() + 20000
    try {
      const chunks = []
      let size = 0
      for await (const chunk of req) {
        size += chunk.length
        if (size > 220000) return send(413)
        chunks.push(chunk)
      }
      let input
      try {
        input = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      } catch {
        return send(400)
      }
      if (!validPayload(input)) return send(400)
      const answer = await queue(async () => {
        if (res.destroyed) throw new AIError('AI_TIMEOUT')
        if (blockedUntil > Date.now()) throw new AIError('AI_BUSY')
        try {
          return await complete(fetcher, tokens, cfg, JSON.stringify(input), deadline)
        } catch (e) {
          if (e.retryAfter) blockedUntil = Date.now() + 1000 * e.retryAfter
          throw e
        }
      }, deadline)
      const first = answer?.choices?.[0]
      send(200, {
        choices: [{ message: { content: first?.message?.content }, finish_reason: first?.finish_reason }],
      })
    } catch (e) {
      send(e.message === 'AI_TIMEOUT' ? 504 : e.message === 'AI_BUSY' ? 429 : 502)
    }
  }
  return createServer({ requestTimeout: 22000, headersTimeout: 5000 }, serve)
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  createRelay(process.env).listen(Number(process.env.PORT || 8787), '127.0.0.1')
}
