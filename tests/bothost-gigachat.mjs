// Standalone Node test. Both external services are simulated.
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = await mkdtemp(join(tmpdir(), 'daybydone-ai-'))
const file = join(dir, 'diary.sqlite')
const apiKey = 'local-test-only-cloud-key'
const model = 'GigaChat/GigaChat-4-708B-A41'
process.argv.push('--hosted')
Object.assign(process.env, {
  DAYBYDONE_DB: file,
  DAYBYDONE_SQLITE_JOURNAL: 'delete',
  DAYBYDONE_ACTIVE: '1',
  DAYBYDONE_CONTAINER: '1',
  CLOUDRU_API_KEY: apiKey,
  CLOUDRU_MODEL: model,
  GIGACHAT_DAILY_LIMIT: '2',
  GIGACHAT_GLOBAL_DAILY_LIMIT: '5',
})
const answer = {
  tasks: ['Собрала прототип'],
  achievements: [],
  knowledge: [],
  skills: [],
  difficulties: [],
  solutions: [],
  questions: [],
  next: [],
}
const requests = []
const replies = []
let malformed = false
const originalFetch = globalThis.fetch
globalThis.fetch = async (url, options) => {
  requests.push({ url, options })
  if (malformed) return new Response('invalid JSON')
  return Response.json({
    choices: [
      {
        finish_reason: 'stop',
        message: {
          content: JSON.stringify({
            ...answer,
            tasks: [JSON.stringify({ task: answer.tasks[0], status: 'выполнено' })],
          }),
        },
      },
    ],
  })
}

let runtime
try {
  const { loadRuntime } = await import('../server/runtime.mjs')
  runtime = await loadRuntime({
    api: { sendMessage: async (message) => replies.push(message), answerCallbackQuery: async () => true },
    origin: 'https://example.org',
    bot: { id: 123456, username: 'DemoDiaryBot' },
  })
  const call = (id, name, input = {}) =>
    runtime.endpoints.get(name)(input, { initData: { user: { id, first_name: 'Тест' } } })
  const failure = (code) => ({ type: 'ENDPOINT_ERROR', parameters: { code } })
  const analyze = (id, requestId) =>
    call(id, 'assistant', { requestId, action: 'analyze', text: 'Собрала прототип ' + id })
  async function draft(id, expectedNotice, tasks) {
    const text = 'Собрала прототип ' + id
    const message = { from: { id, first_name: 'Тест' }, chat: { id, type: 'private' }, text }
    await runtime.message(message, { update: { update_id: id, message } })
    assert.equal(replies.at(-1)?.chat_id, id)
    assert.match(replies.at(-1).text, expectedNotice)
    const { data } = await call(id, 'openDiary')
    assert.equal(data.drafts.bot.text, text)
    assert.deepEqual(data.drafts.bot.tasks, tasks)
    assert.deepEqual(data.entries, [])
  }
  async function enable(id) {
    const opened = await call(id, 'openDiary')
    assert.equal(opened.aiAvailable, true)
    assert.equal(opened.aiProvider, 'cloudru')
    assert.equal(opened.data.profile.ai, false)
    assert.ok(!JSON.stringify(opened).includes(apiKey))
    const profile = { ...opened.data.profile, ai: true, aiProvider: 'cloudru' }
    const update = { revision: opened.revision, requestId: 'profile_1', patch: { profile } }
    await assert.rejects(analyze(id, 'no_consent'), failure('AI_DISABLED'))
    await assert.rejects(
      call(id, 'saveDiary', { ...update, consent: 'gigachat-v1' }),
      failure('INVALID_INPUT'),
    )
    await call(id, 'saveDiary', { ...update, consent: 'cloudru-v1' })
  }
  await enable(101)
  await draft(404, /Разбор ИИ отключён/, [])
  assert.equal(requests.length, 0)
  assert.deepEqual(await analyze(101, 'analysis_1'), answer)
  assert.deepEqual(await analyze(101, 'analysis_2'), answer)
  await assert.rejects(analyze(101, 'analysis_3'), failure('AI_LIMIT'))
  const { revision, data } = await call(101, 'openDiary')
  await call(101, 'saveDiary', {
    revision,
    requestId: 'profile_2',
    patch: { profile: { ...data.profile, ai: false } },
  })
  await assert.rejects(analyze(101, 'after_revoke'), failure('AI_DISABLED'))
  await enable(202)
  await draft(202, /Разбор GigaChat/, answer.tasks)
  const button = (text) =>
    replies
      .at(-1)
      .reply_markup.inline_keyboard.flat()
      .find((b) => b.text === text)?.callback_data
  async function tap(data, update_id) {
    const from = { id: 606, first_name: 'Тест' }
    const message = { chat: { id: from.id, type: 'private' } }
    await runtime.callback({ id: String(update_id), from, message, data }, { update: { update_id } })
  }
  await enable(606)
  malformed = true
  await draft(606, /разобрать ответ GigaChat/, [])
  const retry = button('Повторить разбор')
  assert.ok(retry)
  assert.equal(requests.length, 4)
  malformed = false
  await tap(retry, 607)
  assert.match(replies.at(-1).text, /Разбор GigaChat/)
  const save = button('Сохранить')
  assert.ok(save)
  assert.deepEqual((await call(606, 'openDiary')).data.drafts.bot.tasks, answer.tasks)
  await tap(retry, 608)
  assert.match(replies.at(-1).text, /устарела/)
  await tap(save, 609)
  const saved = (await call(606, 'openDiary')).data
  assert.equal(saved.entries.length, 1)
  assert.equal(saved.entries[0].text, 'Собрала прототип 606')
  assert.deepEqual(saved.entries[0].tasks, answer.tasks)
  assert.deepEqual(saved.drafts, {})
  await enable(303)
  await assert.rejects(analyze(303, 'analysis_1'), failure('AI_LIMIT'))
  await enable(505)
  await draft(505, /суточный лимит/, [])
  assert.equal(button('Повторить разбор'), undefined)
  assert.ok(!JSON.stringify(replies).includes(apiKey))
  assert.equal(requests.length, 5)
  for (const [i, { url, options }] of requests.entries()) {
    assert.equal(String(url), 'https://foundation-models.api.cloud.ru/v1/chat/completions')
    assert.equal(options.method, 'POST')
    assert.equal(options.redirect, 'error')
    assert.equal(new Headers(options.headers).get('authorization'), 'Bearer ' + apiKey)
    const body = JSON.parse(options.body)
    assert.equal(body.model, model)
    assert.equal(body.response_format.json_schema.name, 'analyze')
    assert.deepEqual(JSON.parse(body.messages[1].content), {
      text: 'Собрала прототип ' + [101, 101, 202, 606, 606][i],
    })
  }
  runtime.close()
  runtime = undefined
  assert.ok(!(await readFile(file)).includes(apiKey))
  console.log('OK · Bothost, GigaChat, согласие, изоляция пользователей и суточные лимиты')
} finally {
  globalThis.fetch = originalFetch
  runtime?.close()
  await rm(dir, { recursive: true, force: true })
}
