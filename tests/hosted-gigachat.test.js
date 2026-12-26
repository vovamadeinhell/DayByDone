import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { hostedGigaChat } from '../server/gigachat.mjs'
import { createDatabase } from '../server/database.mjs'
import { complete } from '../tgcloud/lib/gigaTransport.js'

const env = {
  DAYBYDONE_ACTIVE: '1',
  DAYBYDONE_CONTAINER: '1',
  CLOUDRU_API_KEY: 'dummy-cloud-key',
}
const model = 'GigaChat/GigaChat-4-708B-A41'
const testBody = JSON.stringify({ model })
let db, request
beforeEach(() => {
  db = createDatabase(':memory:')
  request = vi.fn(async () => Response.json({ ok: true }))
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => {
  db.closeDb()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('Bothost и GigaChat 4', () => {
  it('не отправляет запросы с Mac, без ключа, с ключом Studio или с другой моделью', async () => {
    const studio = Buffer.from('00000000-0000-0000-0000-000000000000:example').toString('base64')
    for (const settings of [
      { DAYBYDONE_ACTIVE: '0' },
      { CLOUDRU_API_KEY: '' },
      { CLOUDRU_API_KEY: studio },
      { CLOUDRU_MODEL: 'GigaChat/GigaChat-3-Pro' },
      { NODE_TLS_REJECT_UNAUTHORIZED: '0' },
      { GIGACHAT_GLOBAL_DAILY_LIMIT: '0' },
      { GIGACHAT_DAILY_LIMIT: 'none' },
    ]) {
      const ai = hostedGigaChat({ ...env, ...settings }, true, db.kv, request)
      expect(ai.config).toBeNull()
      await expect(ai.fetch()).rejects.toThrow('AI_UNAVAILABLE')
    }
    expect(hostedGigaChat(env, false, db.kv, request).config).toBeNull()
    expect(request).not.toHaveBeenCalled()
  })

  it('не переключает модель и блокирует запрос после дедлайна', async () => {
    const { config, fetch } = hostedGigaChat(env, true, db.kv, request)
    expect(config).toMatchObject({ dailyLimit: 10, model })
    await expect(complete(fetch, db.cache, config, '{}', Date.now() + 1000)).rejects.toThrow('AI_UNAVAILABLE')
    await expect(fetch('https://example.org/', {})).rejects.toThrow('AI_UNAVAILABLE')
    await expect(complete(fetch, db.cache, config, testBody, Date.now() - 1)).rejects.toThrow('AI_TIMEOUT')
    expect(request).not.toHaveBeenCalled()
  })

  it('сохраняет общий лимит при повторной настройке и обновляет его в полночь UTC', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-25T23:59:55Z'))
    const call = () => {
      const ai = hostedGigaChat({ ...env, GIGACHAT_GLOBAL_DAILY_LIMIT: '1' }, true, db.kv, request)
      return complete(ai.fetch, db.cache, ai.config, testBody, Date.now() + 25000)
    }
    request.mockResolvedValueOnce(new Response('private-error', { status: 403 }))
    await expect(call()).rejects.toThrow('AI_UNAVAILABLE')
    expect(console.warn).toHaveBeenCalledWith('GigaChat · Cloud.ru вернул HTTP 403')
    await expect(call()).rejects.toThrow('AI_LIMIT')
    vi.setSystemTime(new Date('2026-12-26T00:00:01Z'))
    await expect(call()).resolves.toEqual({ ok: true })
    expect(request).toHaveBeenCalledTimes(2)
  })
})
