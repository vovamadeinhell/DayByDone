import { AIError, checkTime, foundation, validConfig } from '../tgcloud/lib/gigaTransport.js'

// No automatic substitution when the selected Preview model is unavailable.
const model = 'GigaChat/GigaChat-4-708B-A41'
const unavailable = {
  config: null,
  async fetch() {
    throw new AIError('AI_UNAVAILABLE')
  },
}

export function hostedGigaChat(env, hosted, storage, request = globalThis.fetch) {
  if (!hosted || env.DAYBYDONE_CONTAINER !== '1' || env.DAYBYDONE_ACTIVE !== '1') return unavailable
  if (!env.CLOUDRU_API_KEY?.trim()) {
    console.log('GigaChat отключён. Нет CLOUDRU_API_KEY.')
    return unavailable
  }
  const config = Object.freeze({
    provider: 'cloudru',
    version: 'bothost-v1',
    apiKey: env.CLOUDRU_API_KEY.trim(),
    model,
    dailyLimit: Number(env.GIGACHAT_DAILY_LIMIT ?? 10),
  })
  const total = Number(env.GIGACHAT_GLOBAL_DAILY_LIMIT ?? 100)
  // Sber Studio's Basic credentials encode client_id:client_secret. Never
  // forward a misplaced Studio key to the Cloud.ru endpoint.
  const studioKey = /^[0-9a-f-]{36}:[!-~]+$/i.test(Buffer.from(config.apiKey, 'base64').toString('utf8'))
  if (
    !validConfig(config) ||
    studioKey ||
    (env.CLOUDRU_MODEL && env.CLOUDRU_MODEL !== model) ||
    env.NODE_TLS_REJECT_UNAUTHORIZED === '0' ||
    !Number.isSafeInteger(total) ||
    total < 1
  ) {
    console.warn('GigaChat отключён. Проверь ключ, модель и суточные лимиты в Bothost.')
    return unavailable
  }
  console.log('GigaChat 4 · Cloud.ru. Настройки загружены, запросы только с согласия пользователя.')
  return {
    config,
    async fetch(url, options, deadline) {
      if (
        url !== foundation ||
        options?.method !== 'POST' ||
        options.headers?.Authorization !== 'Bearer ' + config.apiKey ||
        JSON.parse(options.body).model !== model
      )
        throw new AIError('AI_UNAVAILABLE')
      checkTime(deadline)
      // Atomic counter in persistent SQLite, independent of individual diaries.
      // Count attempts, including failures. A restart must not reset the cap.
      const day = new Date().toISOString().slice(0, 10)
      const count = await storage.incr('giga.total.' + day, 1, { ttl: 172800 })
      if (count > total) throw new AIError('AI_LIMIT')
      checkTime(deadline)
      const response = await request(foundation, {
        method: 'POST',
        redirect: 'error',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Authorization: 'Bearer ' + config.apiKey,
        },
        body: options.body,
        signal: AbortSignal.timeout(Math.max(1, Math.min(25000, deadline - Date.now()))),
      })
      if (!response.ok) {
        console.warn('GigaChat · Cloud.ru вернул HTTP ' + response.status)
        await response.body?.cancel().catch(() => {})
      }
      return response
    },
  }
}
