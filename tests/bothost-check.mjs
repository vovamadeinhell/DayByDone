// Run with node in its own process. Only the temporary SQLite DB and timers are real.
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'

const dir = await mkdtemp(join(tmpdir(), 'daybydone-check-'))
process.argv.push('--hosted')
Object.assign(process.env, {
  DAYBYDONE_DB: join(dir, 'test.sqlite'),
  DAYBYDONE_SQLITE_JOURNAL: 'delete',
  DAYBYDONE_ACTIVE: '1',
  DAYBYDONE_CONTAINER: '1',
  CLOUDRU_API_KEY: 'local-test-only-cloud-key',
  CLOUDRU_MODEL: 'GigaChat/GigaChat-4-708B-A41',
  GIGACHAT_DAILY_LIMIT: '5',
  GIGACHAT_GLOBAL_DAILY_LIMIT: '5',
})

const from = { id: 707, first_name: 'Тест' }
const chat = { type: 'private', id: from.id }
const sample = 'В Figma собрал макет формы входа и настроил автолейаут.'
const entryText = 'Существующая запись для проверки сохранности данных'
const draftText = 'Незаконченный черновик для проверки сохранности данных'
const answer = {
  tasks: ['Собрал форму авторизации'],
  achievements: [],
  knowledge: [],
  skills: ['Работа с автолейаутом'],
  difficulties: [],
  solutions: [],
  questions: [],
  next: [],
}
const requests = []
const replies = []
const originalFetch = globalThis.fetch
globalThis.fetch = async (url, options) => {
  requests.push({ url, body: JSON.parse(options.body) })
  return Response.json({
    choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(answer) } }],
  })
}

let runtime
try {
  const { loadRuntime } = await import('../server/runtime.mjs')
  runtime = await loadRuntime({
    bot: { id: 123456, username: 'DayByDoneTestBot' },
    api: {
      answerCallbackQuery: async () => true,
      async sendMessage(message) {
        const reply = { ...message, chat, message_id: replies.length + 1, at: performance.now() }
        replies.push(reply)
        return reply
      },
    },
  })
  const { tasks } = await import('../server/sdk.mjs')
  const enqueue = tasks.enqueue
  const scheduled = []
  tasks.enqueue = async (task, input, options) => {
    scheduled.push({ task, delay: options?.delay })
    return enqueue(task, input, options)
  }
  const call = (name, input = {}) => runtime.endpoints.get(name)(input, { initData: { user: from } })
  let update = 0
  async function say(text) {
    const message = { text, from, chat }
    await runtime.message(message, { update: { update_id: ++update, message } })
    return replies.at(-1)
  }
  async function tap(message, text) {
    const data = message.reply_markup?.inline_keyboard
      .flat()
      .find((item) => item.text === text)?.callback_data
    assert.ok(data, 'Нет кнопки «' + text + '»')
    const callback_query = { id: String(++update), from, message, data }
    await runtime.callback(callback_query, { update: { update_id: update, callback_query } })
  }

  // Keep both a saved entry and an unfinished draft. Neither may be sent to the model.
  await call('openDiary')
  await tap(await say(entryText), 'Сохранить')
  await say(draftText)
  const opened = await call('openDiary')
  assert.equal(opened.data.entries[0].text, entryText)
  assert.equal(opened.data.drafts.bot.text, draftText)
  const profile = { ...opened.data.profile, ai: true, aiProvider: 'cloudru', notifications: false }
  await call('saveDiary', {
    revision: opened.revision,
    requestId: 'check_consent',
    patch: { profile },
    consent: 'cloudru-v1',
  })
  const before = await call('openDiary')
  const menu = await say('/check')
  assert.equal(requests.length, 0)
  assert.deepEqual(scheduled, [])
  await tap(menu, 'Проверить GigaChat')
  assert.equal(requests.length, 1)
  const [{ url, body }] = requests
  assert.equal(String(url), 'https://foundation-models.api.cloud.ru/v1/chat/completions')
  assert.deepEqual(JSON.parse(body.messages[1].content), { text: sample })
  assert.ok(!JSON.stringify(body).includes(entryText) && !JSON.stringify(body).includes(draftText))
  assert.ok(replies.at(-1).text.includes(answer.tasks[0]))
  assert.ok(replies.at(-1).text.includes(answer.skills[0]))
  await tap(menu, 'Проверить GigaChat')
  assert.equal(requests.length, 1)

  const reminders = () => replies.filter(({ text }) => text.includes('Тестовое напоминание'))
  const start = performance.now()
  const count = replies.length
  await tap(menu, 'Напоминание через 15 с')
  assert.equal(replies.length, count + 1)
  assert.match(replies.at(-1).text, /15/)
  assert.ok(replies.at(-1).at - start < 2000)
  await tap(menu, 'Напоминание через 15 с')
  assert.deepEqual(scheduled, [{ task: 'reminders', delay: 15 }])
  assert.equal(reminders().length, 0)
  await wait(15500)
  assert.equal(reminders().length, 1)
  assert.ok(reminders()[0].at - start >= 14950)
  assert.ok(replies.every(({ chat_id }) => chat_id === from.id))
  assert.equal(requests.length, 1)
  assert.deepEqual(await call('openDiary'), before)
  console.log(
    'OK · /check, GigaChat на вымышленном тексте, одно напоминание через 15 с, дневник без изменений',
  )
} finally {
  globalThis.fetch = originalFetch
  runtime?.close()
  await rm(dir, { recursive: true, force: true })
}
