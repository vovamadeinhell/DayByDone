import { webcrypto } from 'node:crypto'
import { describe, it, expect } from 'vitest'
import { verifyInitData } from '../server/telegram-auth.mjs'

const token = '1:local-test-only'
const now = 1767225600
const user = { id: 2 ** 42 + 7, first_name: 'Анна + Лев & 🌿', username: 'private' }
const base = {
  user: JSON.stringify(user),
  query_id: 'A/B+=',
  signature: 'x'.repeat(86),
  auth_date: String(now),
  start_param: 'journal',
}

// Build fixtures independently with Web Crypto and form URL encoding.
async function sign(key, value) {
  const encoder = new TextEncoder()
  const secret = await webcrypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
  ])
  return webcrypto.subtle.sign('HMAC', secret, encoder.encode(value))
}
async function launch(fields = base) {
  const query = new URLSearchParams(fields)
  const sorted = new URLSearchParams(query)
  sorted.sort()
  const body = Array.from(sorted, ([k, v]) => k + '=' + v).join('\n')
  const key = await sign(new TextEncoder().encode('WebAppData'), token)
  const hash = await sign(key, body)
  query.set('hash', Buffer.from(hash).toString('hex'))
  return query.toString()
}
function deny(raw, key = token, clock = now) {
  expect(() => verifyInitData(raw, key, clock)).toThrow(/^UNAUTHORIZED$/)
}

describe('Проверка Telegram Mini App на собственном сервере', () => {
  it('разбирает подписанный запрос с signature, сохраняя только необходимые поля', async () => {
    const raw = await launch()
    const verified = {
      user: { id: user.id, first_name: user.first_name, is_bot: false },
      auth_date: now,
      start_param: 'journal',
    }
    expect(verifyInitData(raw, token, now)).toEqual(verified)
    expect(verifyInitData(raw.split('&').reverse().join('&'), token, now)).toEqual(verified)
    expect(verifyInitData(raw.replaceAll('+', '%20'), token, now)).toEqual(verified)
  })

  it('принимает подписанный HMAC запуск без signature и start_param', async () => {
    const raw = await launch({ auth_date: base.auth_date, user: base.user })
    expect(verifyInitData(raw, token, now).start_param).toBe('')
    deny(raw + '&signature=' + base.signature)
  })

  it('отклоняет подмену пользователя, экрана запуска, подписи и токена', async () => {
    const raw = await launch()
    deny(raw, '2:unrelated')
    deny(raw, '')
    deny(raw.replace(String(user.id), '42'))
    deny(raw.replace('journal', 'settings'))
    deny(raw.replace(base.signature, 'y'.repeat(86)))
    deny(raw.replace('&signature=' + base.signature, ''))
    deny(raw.replace(base.auth_date, String(now - 1)))
    deny(raw.replace(/&hash=.+/, ''))
    deny(raw.replace(/&hash=.+/, '&hash=' + '00'.repeat(32)))
    deny(raw + '00')
    deny(raw + '&unexpected=1')
  })

  it('не принимает дубли, некорректную кодировку, неоднозначные и чрезмерные запросы', async () => {
    const raw = await launch()
    for (const bad of [null, true, {}, '', 'simulated', raw + '&', raw + '&blank', 'x'.repeat(32769)]) {
      deny(bad)
    }
    for (const key of ['user', 'auth_date', 'start_param', 'hash', 'signature']) {
      const query = new URLSearchParams(raw)
      query.append(key, query.get(key))
      deny(query.toString())
    }
    deny(raw + '&%75ser=' + encodeURIComponent(base.user))
    deny(await launch({ ...base, query_id: 'a\nuser=1' }))
    deny((await launch({ ...base, query_id: '�' })).replace('%EF%BF%BD', '%FF'))
    deny((await launch({ ...base, query_id: '%' })).replace('query_id=%25', 'query_id=%'))
  })

  it('строго ограничивает время жизни и допуск разницы часов', async () => {
    const raw = await launch()
    for (const delta of [-30, 0, 21600]) {
      expect(verifyInitData(raw, token, now + delta).auth_date).toBe(now)
    }
    for (const delta of [-31, 21601, NaN, Infinity]) deny(raw, token, now + delta)
    for (const stamp of ['', '0', '-1', '1.7672256e9', '0' + now, now + '.0', ' ' + now]) {
      deny(await launch({ ...base, auth_date: stamp }))
    }
    deny(await launch({ user: base.user }))
  })

  it('исключает неверные данные пользователя даже при корректном HMAC', async () => {
    deny(await launch({ auth_date: base.auth_date }))
    for (const row of [
      null,
      [],
      {},
      { id: 1 },
      { ...user, is_bot: true },
      { ...user, is_bot: 0 },
      { ...user, first_name: '' },
      { ...user, first_name: '\u0000' },
      { ...user, first_name: 1 },
      ...[0, '1', -1, 1.5, 2 ** 52, 2 ** 54].map((id) => ({ ...user, id })),
    ])
      deny(await launch({ ...base, user: JSON.stringify(row) }))
    deny(await launch({ ...base, user: '{"id":1.00000000000000001,"first_name":"Имя"}' }))
    deny(await launch({ ...base, user: '{"first_name":"Приватные данные"' }))
  })
})
