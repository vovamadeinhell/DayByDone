import { beforeEach, describe, it, expect, vi } from 'vitest'
import { cache, kv, fetch, resetSdk } from 'sdk'
import { analyze, ask, suggest, available, provider } from '../tgcloud/lib/intelligence.js'
import { createRelay } from '../scripts/gigachat-relay.mjs'
import { serialQueue } from '../tgcloud/lib/gigaTransport.js'
import { readAIConsent, recordUsage, refundUsage } from '../tgcloud/lib/repository.js'

vi.mock('../tgcloud/lib/repository.js', () => ({
  readAIConsent: vi.fn(),
  recordUsage: vi.fn(),
  refundUsage: vi.fn(),
}))

const user = { id: 123456, first_name: 'Имя не показывать' }
const profile = { ai: true, ideas: true }
const context = { entries: [{ id: 'entry-1', text: 'Впервые сделал прототип.' }] }
const config = { version: 'test', key: 'unitTestKey', scope: 'GIGACHAT_API_PERS', dailyLimit: 5 }
const entry = {
  tasks: ['Сделал прототип'],
  achievements: [],
  knowledge: [],
  skills: ['Figma'],
  difficulties: [],
  solutions: [],
  questions: [],
  next: ['Показать макет'],
}
const answer = (data) => ({
  choices: [{ message: { content: JSON.stringify(data) }, finish_reason: 'stop' }],
})
const ok = (data, status = 200) => ({ status, ok: status === 200, json: async () => data })
const auth = (id = 'testToken') => ok({ access_token: id, expires_at: Date.now() + 1800000 })
const call = (id) => analyze(user, 'Сделал прототип', profile, id)
beforeEach(async () => {
  resetSdk()
  fetch.mockReset().mockRejectedValue(Error('Внешние вызовы запрещены'))
  recordUsage.mockReset().mockResolvedValue(true)
  readAIConsent.mockReset().mockImplementation(async () => ({
    revision: 1,
    profile: { ...profile, aiProvider: await provider() },
  }))
  refundUsage.mockReset()
  await kv.set('gigachat.config', config)
})

describe('GigaChat', () => {
  it('отклоняет шлюз без HTTPS и неподходящие параметры до отправки данных', async () => {
    const token = 'test'.repeat(8)
    for (const settings of [
      { version: 'test', relay: 'http://example.test/v1/chat/completions', token, dailyLimit: 3 },
      { ...config, dailyLimit: 0 },
      { ...config, key: 123456789 },
      { ...config, scope: 'unknown' },
    ]) {
      await kv.set('gigachat.config', settings)
      expect(await available()).toBe(false)
      await expect(call('invalid')).rejects.toThrow('AI_UNAVAILABLE')
    }
    expect(fetch).not.toHaveBeenCalled()
    expect(recordUsage).not.toHaveBeenCalled()
  })
  it('не обращается к API без согласия, контекста или ключа', async () => {
    await expect(analyze(user, 'Текст', { ai: false }, '1')).rejects.toThrow('AI_DISABLED')
    await expect(suggest(user, context, { ai: true, ideas: false }, '2')).rejects.toThrow('AI_DISABLED')
    expect(await suggest(user, { entries: [] }, profile, '3')).toEqual([])
    expect((await ask(user, 'Что нового?', { entries: [] }, profile, '4')).sourceIds).toEqual([])
    expect(await available()).toBe(true)
    await kv.delete('gigachat.config')
    expect(await available()).toBe(false)
    await expect(call('5')).rejects.toThrow('AI_UNAVAILABLE')
    expect(fetch).not.toHaveBeenCalled()
    expect(recordUsage).not.toHaveBeenCalled()
  })
  it('при отзыве согласия во время OAuth возвращает лимит и не отправляет запись', async () => {
    fetch.mockImplementationOnce(async () => {
      readAIConsent.mockResolvedValue({ revision: 2, profile: { ai: false } })
      return auth()
    })
    await expect(call('revoke')).rejects.toThrow('AI_DISABLED')
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(fetch.mock.calls[0][0]).toContain('/oauth')
    expect(refundUsage).toHaveBeenCalledWith(user.id, 'analyze', expect.any(String))
  })
  it('запрашивает OAuth, кеширует токен и обновляет его при 401', async () => {
    fetch
      .mockResolvedValueOnce(auth())
      .mockResolvedValueOnce(ok(answer(entry)))
      .mockResolvedValueOnce(ok({}, 401))
      .mockResolvedValueOnce(auth('second'))
      .mockResolvedValueOnce(ok(answer(entry)))
    expect(await call('one')).toEqual(entry)
    expect(await call('two')).toEqual(entry)
    const calls = fetch.mock.calls
    expect(calls).toHaveLength(5)
    expect(calls[0][0]).toBe('https://ngw.devices.sberbank.ru:9443/api/v2/oauth')
    expect(calls[0][1].headers.RqUID).toMatch(
      /^[0-9a-f]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/,
    )
    expect(calls[0][1].body).toBe('scope=GIGACHAT_API_PERS')
    expect(calls[0][1].headers.Authorization).toBe('Basic ' + config.key)
    expect(calls[1][0]).toBe('https://api.giga.chat/v1/chat/completions')
    const body = JSON.parse(calls[1][1].body)
    expect(body.model).toBe('GigaChat-2')
    expect(body.response_format.type).toBe('json_schema')
    expect(body.messages.map((m) => m.role)).toEqual(['system', 'user'])
    expect(body.messages[0].content).not.toContain('Сделал прототип')
    expect(body.messages[1].content).not.toContain(user.first_name)
    expect(calls[2][1].headers.Authorization).toBe('Bearer testToken')
    expect(calls[4][1].headers.Authorization).toBe('Bearer second')
    expect(recordUsage).toHaveBeenCalledTimes(2)
    await expect(call('one')).rejects.toThrow('AI_REPLAY')
  })
  it('заново получает токен перед истечением срока действия', async () => {
    const now = Date.now()
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now)
    try {
      fetch
        .mockResolvedValueOnce(auth())
        .mockResolvedValueOnce(ok(answer(entry)))
        .mockResolvedValueOnce(ok({ access_token: 'new', expires_at: Math.floor(now / 1000) + 3600 }))
        .mockResolvedValueOnce(ok(answer(entry)))
      await call('one')
      clock.mockReturnValue(now + 1741000)
      await call('two')
      expect(fetch.mock.calls[3][1].headers.Authorization).toBe('Bearer new')
    } finally {
      clock.mockRestore()
    }
  })
  it('обрабатывает лимиты, таймауты и ошибки TLS без раскрытия текста', async () => {
    recordUsage.mockResolvedValueOnce(false)
    await expect(call('1')).rejects.toThrow('AI_LIMIT')
    expect(fetch).not.toHaveBeenCalled()
    fetch
      .mockRejectedValueOnce(Error('Секрет'))
      .mockRejectedValueOnce({ name: 'TimeoutError' })
      .mockResolvedValueOnce(ok({}, 429))
    await expect(call('2')).rejects.toThrow(/^AI_UNAVAILABLE$/)
    await expect(call('3')).rejects.toThrow(/^AI_TIMEOUT$/)
    await expect(call('4')).rejects.toThrow('AI_BUSY')
    await expect(call('5')).rejects.toThrow('AI_BUSY')
    expect(fetch).toHaveBeenCalledTimes(3)
  })
  it('отклоняет неверную схему, неподтверждённые ID и лишние действия', async () => {
    fetch
      .mockResolvedValueOnce(auth())
      .mockResolvedValueOnce(ok(answer({ ...entry, actions: ['delete'] })))
      .mockResolvedValueOnce(ok(answer({ ...entry, skills: 'Figma' })))
      .mockResolvedValueOnce(ok(answer({ text: 'Ответ', sourceIds: ['чужой-id'] })))
      .mockResolvedValueOnce(
        ok(answer({ ideas: [{ title: 'Идея', minutes: 0, reason: 'Тест', source: '' }] })),
      )
    await expect(call('1')).rejects.toThrow('AI_RESPONSE')
    await expect(call('2')).rejects.toThrow('AI_RESPONSE')
    await expect(ask(user, 'Вопрос', context, profile, '3')).rejects.toThrow('AI_RESPONSE')
    await expect(suggest(user, context, profile, '4')).rejects.toThrow('AI_RESPONSE')
  })
  it('сохраняет ссылки на источники и соблюдает отключение рекомендаций', async () => {
    const reply = { text: 'Сделан прототип', sourceIds: ['entry-1'] }
    const idea = { title: 'Проверить прототип', reason: 'Прототип готов', minutes: 10, source: 'entry-1' }
    fetch
      .mockResolvedValueOnce(auth())
      .mockResolvedValueOnce(ok(answer(reply)))
      .mockResolvedValueOnce(ok(answer({ ideas: [idea] })))
      .mockResolvedValueOnce(ok(answer(entry)))
    expect(await ask(user, 'Чем я занимался?', context, profile, '1')).toEqual(reply)
    expect(await suggest(user, context, profile, '2')).toEqual([idea])
    expect((await analyze(user, 'Текст', { ai: true, ideas: false }, '3')).next).toEqual([])
  })
  it('ограничивает очередь, отменяет просроченные задачи и работает по одной', async () => {
    const queue = serialQueue(2)
    const order = []
    const run = async (id) => {
      order.push(id)
      await Promise.resolve()
      order.push(-id)
    }
    const first = queue(() => run(1), Date.now() + 1000)
    const second = queue(() => run(2), Date.now() + 1000)
    await expect(queue(() => run(3), Date.now() + 1000)).rejects.toThrow('AI_BUSY')
    await Promise.all([first, second])
    await expect(queue(() => run(4), Date.now() - 1000)).rejects.toThrow('AI_TIMEOUT')
    expect(order).toEqual([1, -1, 2, -2])
    await kv.set('giga.lock', 'other')
    await expect(call('locked')).rejects.toThrow('AI_BUSY')
    expect(fetch).not.toHaveBeenCalled()
  })
  it('передаёт запрос через разрешённый шлюз. Ключ Сбера остаётся на шлюзе', async () => {
    const token = 'test'.repeat(8)
    const relay = 'https://example.test/v1/chat/completions'
    await kv.set('gigachat.config', { relay, token, version: 'test', dailyLimit: 3 })
    const upstream = vi
      .fn()
      .mockResolvedValueOnce(auth())
      .mockResolvedValueOnce(ok(answer(entry)))
    const server = createRelay({ GIGACHAT_RELAY_TOKEN: token, GIGACHAT_AUTH_KEY: config.key }, upstream)
    function request(credentials, body) {
      return new Promise((resolve) => {
        const req = {
          method: 'POST',
          url: '/v1/chat/completions',
          headers: { authorization: credentials, 'content-type': 'application/json' },
          async *[Symbol.asyncIterator]() {
            yield Buffer.from(body)
          },
        }
        let status
        server.emit('request', req, {
          writeHead(code) {
            status = code
          },
          end(text) {
            resolve(ok(JSON.parse(text), status))
          },
        })
      })
    }
    expect((await request('Bearer wrong', '{}')).status).toBe(401)
    expect((await request('Bearer ' + token, '{}')).status).toBe(400)
    expect(upstream).not.toHaveBeenCalled()
    fetch.mockImplementationOnce((url, options) => request(options.headers.Authorization, options.body))
    expect(await call('relay')).toEqual(entry)
    expect(fetch.mock.calls[0][0]).toBe(relay)
    expect(JSON.stringify(fetch.mock.calls)).not.toContain(config.key)
    expect(upstream).toHaveBeenCalledTimes(2)
  })
})

describe('Итоги записи GigaChat 4 через Cloud.ru', () => {
  beforeEach(async () => {
    await kv.set('gigachat.config', {
      version: 'test',
      provider: 'cloudru',
      dailyLimit: 5,
      model: 'GigaChat/GigaChat-4-708B-A41',
      apiKey: 'testCloudKey',
    })
  })
  function review(fields, text = 'Изучил Figma и сделал макет') {
    fetch.mockResolvedValueOnce(ok(answer({ ...entry, ...fields })))
    return analyze(user, text, { ...profile, aiProvider: 'cloudru' }, 'review')
  }
  it('пропускает пустые пункты без потери остальных итогов', async () => {
    const result = await review({
      tasks: ['', 'Сделал прототип', '  '],
      achievements: ['\n'],
      skills: ['Figma', ''],
    })
    expect(result).toEqual(entry)
  })
  it('при пустых пунктах и заполнителях возвращает черновик без выдуманных итогов', async () => {
    const result = await review({ tasks: [''], skills: [' ', 'path'], next: ['\t'] }, 'Тест через чат')
    expect(Object.values(result).every((items) => items.length === 0)).toBe(true)
  })
  it('различает ошибки HTTP-ответа, формата и связи без вывода личных данных', async () => {
    const log = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const run = (id) => analyze(user, 'Личная запись', { ...profile, aiProvider: 'cloudru' }, id)
      fetch
        .mockResolvedValueOnce(new Response('Личное'))
        .mockResolvedValueOnce(ok({ choices: [{ finish_reason: 'length', message: { content: 'Личное' } }] }))
        .mockResolvedValueOnce(ok(answer({ private: 'Личное' })))
        .mockRejectedValueOnce(Error('Личное'))
        .mockResolvedValueOnce(ok({}, 504))
      for (const id of ['invalidJSON', 'tooLong', 'schema'])
        await expect(run(id)).rejects.toThrow('AI_RESPONSE')
      await expect(run('network')).rejects.toThrow('AI_UNAVAILABLE')
      await expect(run('timeout')).rejects.toThrow('AI_TIMEOUT')
      expect(log.mock.calls).toEqual([
        [expect.stringMatching(/^GigaChat · analyze · request · AI_RESPONSE · \d+ мс$/)],
        [expect.stringMatching(/^GigaChat · analyze · truncated · AI_RESPONSE · \d+ мс$/)],
        [expect.stringMatching(/^GigaChat · analyze · validation · AI_RESPONSE · \d+ мс$/)],
        [expect.stringMatching(/^GigaChat · analyze · request · AI_UNAVAILABLE · \d+ мс$/)],
        [expect.stringMatching(/^GigaChat · analyze · request · AI_TIMEOUT · \d+ мс$/)],
      ])
    } finally {
      log.mockRestore()
    }
  })
  it('отбрасывает отдельные заполнители схемы, сохраняя осмысленные итоги', async () => {
    const result = await review({
      tasks: ['path', 'Сделал макет'],
      achievements: ['Path.', '"path"'],
      skills: [{ skill: 'path' }, 'Figma'],
      knowledge: ['string', 'Настройка клиппинга через clip-path'],
      difficulties: ['Не сразу настроил автолейаут'],
      next: ['Проверить мобильный макет'],
    })
    expect(result).toEqual({
      ...entry,
      tasks: ['Сделал макет'],
      knowledge: ['Настройка клиппинга через clip-path'],
      difficulties: ['Не сразу настроил автолейаут'],
      next: ['Проверить мобильный макет'],
    })
  })
  it('сохраняет технический термин PATH, указанный в исходной записи', async () => {
    const result = await review({ skills: ['PATH', 'Bash'] }, 'В Bash научился настраивать $PATH')
    expect(result.skills).toEqual(['PATH', 'Bash'])
  })
  it.each(['отзыв', 'смена поставщика', 'повторное согласие', 'удаление профиля'])(
    'отменяет второй запрос из очереди без списания лимита, если произошли %s',
    async (event) => {
      const secondUser = { id: 654321 }
      const enabled = { ...profile, aiProvider: 'cloudru' }
      const granted = { revision: 1, profile: enabled }
      let second = granted
      readAIConsent.mockImplementation(async (id) => (id === secondUser.id ? second : granted))
      const { promise, resolve } = Promise.withResolvers()
      fetch.mockReturnValueOnce(promise)
      const first = analyze(user, 'Один', enabled, 'first', 1)
      await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1), { interval: 1 })
      const queued = analyze(secondUser, 'Два', enabled, 'queued', 1)
      try {
        await vi.waitFor(
          async () => expect(await cache.get('giga.req.' + secondUser.id + ':queued')).toBe(true),
          { interval: 1 },
        )
        if (event === 'отзыв') second = { ...granted, profile: { ...enabled, ai: false } }
        if (event === 'смена поставщика') second = { ...granted, profile }
        if (event === 'повторное согласие') second = { ...granted, revision: 3 }
        if (event === 'удаление профиля') second = null
      } finally {
        resolve(ok(answer(entry)))
      }
      await expect(first).resolves.toEqual(entry)
      await expect(queued).rejects.toThrow('AI_DISABLED')
      expect(fetch).toHaveBeenCalledTimes(1)
      expect(recordUsage).toHaveBeenCalledTimes(1)
      expect(recordUsage.mock.calls[0][0]).toBe(user.id)
    },
  )
  it.each(['строка JSON', 'объект'])(
    'возвращает читаемые итоги без повторов, если элемент — %s',
    async (type) => {
      const item = (value) => (type === 'строка JSON' ? JSON.stringify(value) : value)
      const result = await review({
        tasks: [item({ task: 'Создание макета', status: 'выполнено' }), 'Разобрал JSON {a:1}'],
        knowledge: [item({ topic: 'Figma', description: 'Изучил основы работы в Figma' })],
        skills: [
          item({ skill: 'Работа в Figma', level: 'базовый' }),
          item({ skill: 'Создание макетов', level: 'начальный' }),
          'Работа в Figma',
        ],
      })
      expect(result).toEqual({
        ...entry,
        tasks: ['Создание макета', 'Разобрал JSON {a:1}'],
        knowledge: ['Изучил основы работы в Figma'],
        skills: ['Работа в Figma', 'Создание макетов'],
      })
      expect(fetch).toHaveBeenCalledTimes(1)
    },
  )
  it.each([
    { unknown: 'Figma' },
    '{"unknown":"Figma"}',
    '{"skill":"Figma"',
    { skill: 42 },
    '{"skill":["Figma"]}',
    null,
  ])('отклоняет некорректное значение навыка %j', async (value) => {
    await expect(review({ skills: [value] })).rejects.toThrow('AI_RESPONSE')
    expect(fetch).toHaveBeenCalledTimes(1)
  })
})

it('отдельно проверяет согласие и формат Cloud.ru, не переключается между провайдерами при сбое', async () => {
  const settings = {
    version: 'test',
    provider: 'cloudru',
    dailyLimit: 3,
    model: 'GigaChat/GigaChat-3-Pro',
    apiKey: 'testCloudKey',
  }
  await kv.set('gigachat.config', settings)
  expect(await available()).toBe(true)
  expect(await provider()).toBe('cloudru')
  await expect(call('noConsent')).rejects.toThrow('AI_DISABLED')
  expect(fetch).not.toHaveBeenCalled()
  fetch.mockResolvedValueOnce(ok(answer(entry))).mockResolvedValueOnce(ok({}, 401))
  const request = (id) => analyze(user, 'Сделал прототип', { ...profile, aiProvider: 'cloudru' }, id)
  expect(await request('cloud')).toEqual(entry)
  const [url, opts] = fetch.mock.calls[0]
  expect(url).toBe('https://foundation-models.api.cloud.ru/v1/chat/completions')
  expect(opts.headers.Authorization).toBe('Bearer ' + settings.apiKey)
  expect(JSON.parse(opts.body)).toMatchObject({
    model: settings.model,
    response_format: { type: 'json_schema', json_schema: { strict: true, name: 'analyze' } },
  })
  await expect(request('failure')).rejects.toThrow('AI_UNAVAILABLE')
  expect(fetch).toHaveBeenCalledTimes(2)
  await kv.set('gigachat.config', { ...settings, model: 'unknown' })
  expect(await available()).toBe(false)
  await kv.set('gigachat.config', config)
  expect(await provider()).toBe('sber')
  await expect(request('deny')).rejects.toThrow('AI_DISABLED')
  expect(fetch).toHaveBeenCalledTimes(2)
})
