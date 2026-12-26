// This module is shared by the V8 backend and the optional TLS relay.
// Never include service responses, request bodies or secrets in error messages.
const oauth = 'https://ngw.devices.sberbank.ru:9443/api/v2/oauth'
const chat = 'https://api.giga.chat/v1/chat/completions'
export const foundation = 'https://foundation-models.api.cloud.ru/v1/chat/completions'
// Official language model IDs only. Model changes require an operator action.
const cloudModels = new Set([
  'GigaChat/GigaChat-3-Pro',
  'GigaChat/GigaChat-4-37B-A3',
  'GigaChat/GigaChat-4-708B-A41',
  'ai-sage/GigaChat3.5-432B-A28B',
  'ai-sage/GigaChat3-10B-A1.8B',
])
export const scopes = ['GIGACHAT_API_PERS', 'GIGACHAT_API_B2B', 'GIGACHAT_API_CORP']
export const model = 'GigaChat-2'

export class AIError extends Error {
  constructor(code) {
    super(code)
  }
}
export function checkTime(deadline) {
  if (Date.now() >= deadline) throw new AIError('AI_TIMEOUT')
}

// FIFO within one worker. Telegram isolates also use a project-wide lease.
export function serialQueue(capacity = 5) {
  let count = 0
  let tail = Promise.resolve()
  return (work, deadline) => {
    if (count >= capacity) return Promise.reject(new AIError('AI_BUSY'))
    count++
    const job = tail
      .then(() => {
        checkTime(deadline)
        return work()
      })
      .finally(() => {
        count--
      })
    tail = job.catch(() => {})
    return job
  }
}

// RqUID is a correlation id, not a secret. V8 isolates do not promise Web Crypto.
export function correlationId() {
  if (typeof globalThis.crypto?.randomUUID === 'function') return globalThis.crypto.randomUUID()
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const digit = Math.floor(Math.random() * 16)
    return (c === 'x' ? digit : (digit & 3) | 8).toString(16)
  })
}

export async function post(fetcher, url, headers, body, deadline) {
  checkTime(deadline)
  try {
    const response = await fetcher(
      url,
      { method: 'POST', headers: { Accept: 'application/json', ...headers }, body },
      deadline,
    )
    checkTime(deadline)
    if (response.status === 401) throw new AIError('AI_AUTH')
    if (response.status === 429) {
      const retry = Number(response.headers?.get('retry-after'))
      const err = new AIError('AI_BUSY')
      err.retryAfter = retry > 0 ? Math.max(1, Math.min(300, Math.ceil(retry))) : 10
      throw err
    }
    if ([408, 504].includes(response.status)) throw new AIError('AI_TIMEOUT')
    if (!response.ok) throw new AIError('AI_UNAVAILABLE')
    let data
    try {
      data = await response.json()
    } catch (error) {
      checkTime(deadline)
      if (error?.name === 'SyntaxError') throw new AIError('AI_RESPONSE')
      throw error
    }
    checkTime(deadline)
    return data
  } catch (error) {
    if (error instanceof AIError) throw error
    if (error?.name === 'TimeoutError' || error?.name === 'AbortError' || Date.now() >= deadline)
      throw new AIError('AI_TIMEOUT')
    throw new AIError('AI_UNAVAILABLE')
  }
}
export async function complete(fetcher, cache, config, body, deadline) {
  if (config.provider === 'cloudru') {
    return post(
      fetcher,
      foundation,
      { 'Content-Type': 'application/json', Authorization: 'Bearer ' + config.apiKey },
      body,
      deadline,
    )
  }
  const name = 'giga.token.' + config.version
  let token = await cache.get(name)
  for (let attempt = 0; attempt < 2; attempt++) {
    if (!token || token.until <= Date.now()) {
      const auth = await post(
        fetcher,
        oauth,
        {
          'Content-Type': 'application/x-www-form-urlencoded',
          Authorization: 'Basic ' + config.key,
          RqUID: correlationId(),
        },
        'scope=' + config.scope,
        deadline,
      )
      const expiry = Number(auth?.expires_at)
      const until = Math.min(expiry < 1e12 ? expiry * 1000 : expiry, Date.now() + 1800000) - 60000
      if (
        typeof auth?.access_token !== 'string' ||
        !/^[A-Za-z0-9._~+\/=\-]+$/.test(auth.access_token) ||
        !(until > Date.now())
      )
        throw new AIError('AI_AUTH')
      token = { value: auth.access_token, until }
      await cache.set(name, token, { ttl: Math.max(1, Math.floor((until - Date.now()) / 1000)) })
    }
    try {
      return await post(
        fetcher,
        chat,
        { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token.value },
        body,
        deadline,
      )
    } catch (error) {
      if (error.message !== 'AI_AUTH') throw error
      await cache.delete(name)
      token = null
    }
  }
  throw new AIError('AI_AUTH')
}

export function validConfig(cfg) {
  if (
    !cfg ||
    !Number.isInteger(cfg.dailyLimit) ||
    cfg.dailyLimit < 1 ||
    cfg.dailyLimit > 1000 ||
    typeof cfg.version !== 'string' ||
    !/^[0-9a-z-]{1,40}$/i.test(cfg.version)
  )
    return false
  if (cfg.provider === 'cloudru')
    return (
      !cfg.relay &&
      !cfg.token &&
      !cfg.key &&
      !cfg.scope &&
      cloudModels.has(cfg.model) &&
      typeof cfg.apiKey === 'string' &&
      /^[!-~]{8,4096}$/.test(cfg.apiKey)
    )
  if ((cfg.provider !== undefined && cfg.provider !== 'sber') || cfg.model || cfg.apiKey) return false
  if (cfg.relay)
    return (
      !cfg.key &&
      typeof cfg.relay === 'string' &&
      typeof cfg.token === 'string' &&
      /^https:\/\/[A-Za-z0-9.-]+(?:\/[a-zA-Z0-9_-]+)*\/v1\/chat\/completions$/.test(cfg.relay) &&
      /^[a-zA-Z0-9_-]{32,256}$/.test(cfg.token)
    )
  return (
    scopes.includes(cfg.scope) && typeof cfg.key === 'string' && /^[a-zA-Z0-9+/=_-]{8,4096}$/.test(cfg.key)
  )
}
