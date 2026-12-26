import { EndpointError, cache } from 'sdk'
const messages = {
  UNAUTHORIZED: 'Открой приложение из Telegram.',
  INVALID_INPUT: 'Проверь данные и длину полей.',
  CONFLICT: 'Дневник изменился в другом окне.',
  RATE_LIMIT: 'Слишком много запросов. Попробуй через минуту.',
  AI_DISABLED: 'Для обращения к GigaChat нужно согласие в настройках.',
  AI_LIMIT: 'Лимит обращений к ИИ на сегодня исчерпан.',
  AI_BUSY: 'Сервис занят. Попробуй ещё раз позже.',
  AI_REPLAY: 'Запрос уже обработан.',
  AI_RESPONSE: 'Не удалось разобрать ответ GigaChat.',
  AI_TIMEOUT: 'GigaChat не успел ответить.',
  AI_UNAVAILABLE: 'Сейчас GigaChat недоступен.',
  UNAVAILABLE: 'Сервис временно недоступен.',
}
export function expect(ok) {
  if (!ok) throw Error('INVALID_INPUT')
}
export function requestId(id) {
  expect(typeof id === 'string' && /^[a-zA-Z0-9_-]{8,64}$/.test(id))
  return id
}
export function version(n) {
  expect(Number.isSafeInteger(n) && n > 0)
  return n
}
// All endpoints derive identity exclusively from the platform-verified context.
export function endpoint(name, limit, handler) {
  return async (input, ctx) => {
    try {
      const user = ctx?.initData?.user
      if (!Number.isSafeInteger(user?.id) || user.id <= 0 || user.is_bot) throw Error('UNAUTHORIZED')
      if ((await cache.incr('rate:' + name + ':' + user.id, 1, { ttl: 60 })) > limit)
        throw Error('RATE_LIMIT')
      const body = input ?? {}
      expect(typeof body === 'object' && !Array.isArray(body) && !('user' in body) && !('userId' in body))
      return await handler(user, body, ctx.initData)
    } catch (e) {
      const code = Object.hasOwn(messages, e?.message) ? e.message : 'UNAVAILABLE'
      throw new EndpointError(messages[code], { code })
    }
  }
}
