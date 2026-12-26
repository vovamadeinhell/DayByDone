import { once } from 'node:events'
import { ServerResponse } from 'node:http'
import { PassThrough, Readable } from 'node:stream'
import { createHmac } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createDatabase } from '../server/database.mjs'
import { poll } from '../server/bot-api.mjs'
import { createHealth } from '../server/health.mjs'
import { createWebServer } from '../server/web.mjs'

const token = '123456789:test-only'
const fakeNote = 'Личная запись со скрытым запросом'
const fakeOrigin = 'https://example.org'
const init = () => {
  const fields = new URLSearchParams({
    auth_date: String(Math.floor(Date.now() / 1000)),
    user: JSON.stringify({ id: 123456789, first_name: fakeNote }),
  })
  const key = createHmac('sha256', 'WebAppData').update(token).digest()
  const check = Array.from(fields, ([k, v]) => k + '=' + v).join('\n')
  fields.set('hash', createHmac('sha256', key).update(check).digest('hex'))
  return fields.toString()
}

let database, log, health, ms, backupFresh
beforeEach(async () => {
  ms = 0
  database = createDatabase(':memory:')
  await database.db.run('CREATE TABLE users(user_id INTEGER)')
  await database.db.run('CREATE TABLE journal_entries(row_key TEXT)')
  log = { info: vi.fn(), warn: vi.fn() }
  backupFresh = vi.fn(() => true)
  health = createHealth({ db: database.db, now: () => ms, backupFresh, log })
})
afterEach(() => {
  database.closeDb()
  const lines = JSON.stringify([log.info.mock.calls, log.warn.mock.calls])
  expect(lines).not.toContain(fakeNote)
  expect(lines).not.toContain('123456789')
})

// Drive the real HTTP handler and ServerResponse without a listening port.
function client({ endpoints = new Map(), publicPages } = {}) {
  const server = createWebServer({ token, origin: fakeOrigin, health, endpoints, publicPages })
  return async (url, { method = 'GET', headers = {}, body } = {}) => {
    const req = Object.assign(Readable.from(body ? [Buffer.from(body)] : []), {
      url,
      method,
      headers,
      httpVersionMajor: 1,
      httpVersionMinor: 0,
    })
    const res = new ServerResponse(req)
    const wire = new PassThrough()
    res.assignSocket(wire)
    const done = once(res, 'finish')
    server.emit('request', req, res)
    await done
    const raw = wire.read().toString('utf8')
    return new Response(raw.slice(raw.indexOf('\r\n\r\n') + 4), {
      status: res.statusCode,
      headers: res.getHeaders(),
    })
  }
}

describe('Контроль состояния сервера', () => {
  it('отдаёт только опубликованные документы по точным адресам, с заголовками Mini App', async () => {
    const routes = ['/privacy', '/terms', '/consent']
    const publicPages = new Map([...routes, '/draft'].map((path) => [path, '<h1>Документ ' + path + '</h1>']))
    const request = client({ publicPages })
    for (const path of routes) {
      const response = await request(path + '?v=1')
      expect(response.status).toBe(200)
      expect(response.headers.get('content-type')).toContain('text/html')
      expect(response.headers.get('x-robots-tag')).toBe('noindex, nofollow')
      expect(response.headers.get('cache-control')).toContain('no-store')
      expect(response.headers.get('content-security-policy')).toContain("default-src 'self'")
      expect(await response.text()).toBe(publicPages.get(path))
      const head = await request(path, { method: 'HEAD' })
      expect(head.status).toBe(200)
      expect(await head.text()).toBe('')
    }
    expect((await request('/draft')).status).toBe(404)
    expect((await request('/privacy', { method: 'POST' })).status).toBe(404)
    expect((await client()('/privacy')).status).toBe(404)
  })
  it('публично сообщает только общий статус готовности и не меняет базу', async () => {
    const url = '/health'
    const request = client()
    const check = async (ok) => {
      const result = await request(url + '?user=123456789')
      expect(result.status).toBe(ok ? 200 : 503)
      expect(result.headers.get('cache-control')).toContain('no-store')
      expect(await result.json()).toEqual({ ok })
    }
    await check(false)
    health.pollSuccess()
    await check(true)
    expect(await database.db.all('SELECT * FROM users')).toEqual([])
    const head = await request(url, { method: 'HEAD' })
    expect(head.status).toBe(200)
    expect(await head.text()).toBe('')
    expect((await request(url, { method: 'POST' })).status).toBe(404)
    await database.db.run('DROP TABLE journal_entries')
    await check(false)
    await check(false)
    expect(log.warn).toHaveBeenCalledTimes(1)
    await database.db.run('CREATE TABLE journal_entries(row_key TEXT)')
    await check(true)
    expect(log.info).toHaveBeenCalledTimes(1)
    database.closeDb()
    expect((await request(url, { method: 'HEAD' })).status).toBe(503)
  })
  it('проверяет свежесть копии, не раскрывая содержимое ошибки', async () => {
    health.pollSuccess()
    backupFresh.mockReturnValueOnce(false).mockRejectedValueOnce(Error(fakeNote))
    expect(await health.ready()).toBe(false)
    expect(await health.ready()).toBe(false)
    expect(await health.ready()).toBe(true)
    expect(log.warn).toHaveBeenCalledTimes(1)
    expect(log.info).toHaveBeenCalledWith(expect.stringContaining('2'))
    const local = createHealth({ db: database.db, log })
    local.pollSuccess()
    expect(await local.ready()).toBe(true)
  })
  it('учитывает долгий опрос, повторные ошибки и возобновление приёма сообщений', async () => {
    health.pollSuccess()
    ms += 40_000
    health.pollFailure()
    expect(await health.ready()).toBe(true)
    ms += 51_000
    health.pollFailure()
    expect(await health.ready()).toBe(false)
    expect(log.warn).toHaveBeenCalledTimes(1)
    ms += 60_000
    expect(await health.ready()).toBe(false)
    expect(log.warn).toHaveBeenCalledTimes(2)
    health.pollSuccess()
    expect(await health.ready()).toBe(true)
    expect(log.info).toHaveBeenCalledTimes(1)
    health.pollStopped()
    expect(await health.ready()).toBe(false)
  })
  it('при долгой обработке пачки учитывает выполненные сообщения, а после остановки снимает готовность', async () => {
    const controller = new AbortController()
    const checks = []
    const api = {
      getUpdates: vi
        .fn(async () => {
          controller.abort()
          return []
        })
        .mockImplementationOnce(async () => {
          expect(await health.ready()).toBe(false)
          return [{ update_id: 1, message: { chat: { id: 1 }, text: 'start' } }]
        })
        .mockResolvedValueOnce(
          Array.from({ length: 4 }, (_, i) => ({
            update_id: i + 2,
            message: { chat: { id: 1 }, text: fakeNote },
          })),
        ),
    }
    await poll({
      botId: 12,
      api,
      health,
      signal: controller.signal,
      kv: database.kv,
      async message(input) {
        if (input.text === 'start') return
        ms += 35_000
        checks.push(await health.ready())
      },
    })
    expect(checks).toEqual([true, true, true, true])
    expect(await health.ready()).toBe(false)
    expect(log.warn).not.toHaveBeenCalled()
  })
  it('считает ошибки сервера, не считая ошибки ввода, и регистрирует восстановление', async () => {
    health.pollSuccess()
    const handler = vi
      .fn(async () => ({ saved: true }))
      .mockRejectedValueOnce({ type: 'ENDPOINT_ERROR', parameters: { code: 'INVALID_INPUT' } })
      .mockRejectedValueOnce(Error(fakeNote))
      .mockRejectedValueOnce(Error(token))
    const request = client({ endpoints: new Map([['openDiary', handler]]) })
    const open = () =>
      request('/api/openDiary', {
        method: 'POST',
        headers: { origin: fakeOrigin, 'content-type': 'application/json' },
        body: JSON.stringify({ initData: init(), input: { text: fakeNote } }),
      })
    expect((await open()).status).toBe(400)
    expect(log.warn).not.toHaveBeenCalled()
    expect((await open()).status).toBe(503)
    expect((await open()).status).toBe(503)
    expect(log.warn).toHaveBeenCalledTimes(1)
    expect((await open()).status).toBe(200)
    expect(log.info).toHaveBeenCalledWith(expect.stringContaining('2'))
  })
})
