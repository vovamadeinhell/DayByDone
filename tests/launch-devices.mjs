// Run after npm run build:bothost. Emulated devices and synthetic identities only.
// Both browsers share the same disposable server and SQLite database.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHmac } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, webkit, devices } from 'playwright'

const bot = { id: 123456789, username: 'DayByDoneTestBot' }
const token = bot.id + ':synthetic-local-test-only'
const fixture = [
  {
    engine: webkit,
    device: 'iPhone 13',
    user: { id: 101, first_name: 'Ирина' },
    note: 'Собрала прототип экрана.',
  },
  {
    engine: chromium,
    device: 'Pixel 7',
    user: { id: 202, first_name: 'Максим' },
    note: 'Сделал макет для печати.',
  },
]
const errors = []
const browsers = []
const sent = []
const api = {
  async getMe() {
    return bot
  },
  async sendMessage(message) {
    sent.push(message)
    return true
  },
}
const dir = await mkdtemp(join(tmpdir(), 'daybydone-devices-'))
const root = join(dir, 'release')
const sdkOrigin = 'https://example.invalid'
let runtime,
  server,
  base,
  update = 0

function signedLaunch(user) {
  const fields = new URLSearchParams({
    auth_date: String(Math.floor(Date.now() / 1000)),
    start_param: 'home',
    user: JSON.stringify(user),
  })
  const check = Array.from(fields, ([k, v]) => k + '=' + v).join('\n')
  const key = createHmac('sha256', 'WebAppData').update(token).digest()
  fields.append('hash', createHmac('sha256', key).update(check).digest('hex'))
  return fields.toString()
}

async function launch({ device, engine, user, note }) {
  const browser = await engine.launch(
    engine === chromium ? { executablePath: process.env.CHROMIUM_PATH || undefined } : {},
  )
  browsers.push(browser)
  const context = await browser.newContext({
    ...devices[device],
    serviceWorkers: 'block',
    locale: 'ru-RU',
    timezoneId: 'Europe/Moscow',
    reducedMotion: 'reduce',
  })
  const page = await context.newPage()
  page.setDefaultTimeout(12000)
  page.on('pageerror', (e) => errors.push([device, e.name]))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push([device, m.text().slice(0, 120)])
  })
  await context.route('**/*', (route) => {
    const url = route.request().url()
    if (url.startsWith(base + '/')) return route.continue()
    if (url.startsWith('https://telegram.org/js/telegram-web-app.js?'))
      return route.fulfill({
        contentType: 'application/javascript',
        body: `window.Telegram={WebApp:{initData:${JSON.stringify(signedLaunch(user))},
        isVersionAtLeast:()=>true, ready(){}, expand(){}, enableClosingConfirmation(){}, disableClosingConfirmation(){},
        BackButton:{show(){}, hide(){}, onClick(){}, offClick(){}}
      }}`,
      })
    errors.push([device, 'unexpected external request'])
    return route.abort()
  })
  const docs = await context.newPage()
  for (const path of ['/privacy', '/terms', '/consent']) {
    const response = await docs.goto(base + path)
    assert.equal(response.status(), 200)
    assert.match(response.headers()['x-robots-tag'], /noindex/)
    assert.ok(await docs.getByRole('heading', { level: 1 }).isVisible())
    assert.equal(await docs.getByRole('link').count(), 2)
    assert.ok(await docs.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  }
  await docs.close()
  const dialog = page.locator('dialog[open]').last()
  const tap = (name, scope = dialog) => scope.getByRole('button', { name, exact: true }).tap()
  const commit = async (name, field) => {
    const [response] = await Promise.all([
      page.waitForResponse(
        (r) => r.url() === base + '/api/saveDiary' && Boolean(r.request().postDataJSON().input.patch[field]),
      ),
      tap(name),
    ])
    assert.equal(response.status(), 200, device + ' ' + name)
    await page.locator('.cloud-progress').waitFor({ state: 'hidden' })
  }
  const textarea = dialog.locator('.jd-main-text')
  const question = 'Где хранить макет?'
  const answer = 'Сохранили в тестовой папке ' + user.id
  const updated = note + ' Проверено.'
  const name = 'Проект ' + user.id + 'а'.repeat(120)
  const otherDraft = 'Отдельный черновик ' + user.id
  const reopen = async (expected) => {
    const [response] = await Promise.all([
      page.waitForResponse((r) => r.url() === base + '/api/openDiary'),
      page.goto(base),
    ])
    assert.ok(response.ok())
    const { data } = (await response.json()).result
    assert.equal(data.profile.name, user.first_name)
    assert.deepEqual(
      data.entries.map((e) => e.text),
      expected ? [expected] : [],
    )
    await tap('Дневник', page)
    if (expected) await page.locator('.jd-preview').getByText(expected, { exact: true }).first().waitFor()
    else await page.getByPlaceholder('Поиск по дневнику').waitFor()
    assert.equal(await page.locator('.jd-preview').count(), expected ? 1 : 0)
    return data
  }
  async function fromChat(expected) {
    const cursor = sent.length
    const message = {
      from: user,
      chat: { id: user.id, type: 'private' },
      text: '/journal',
      message_id: ++update,
    }
    await runtime.message(message, { update: { update_id: update, message } })
    const replies = sent.slice(cursor).filter((message) => message.chat_id === user.id)
    assert.equal(replies.length, 1, device + ' · /journal')
    const [reply] = replies
    assert.ok(reply.text.includes('Последние записи'))
    assert.equal(reply.text.includes(note), Boolean(expected))
    if (expected) assert.ok(reply.text.includes(expected))
    for (const other of fixture) if (other.user.id !== user.id) assert.ok(!reply.text.includes(other.note))
    assert.ok(
      reply.reply_markup.inline_keyboard
        .flat()
        .some((b) => b.web_app?.url === sdkOrigin + '/?screen=journal'),
    )
  }
  async function checkRecall() {
    await tap('Помоги вспомнить', page)
    const changed = (test) =>
      page.waitForResponse(
        (r) =>
          r.url() === base + '/api/saveDiary' && test(r.request().postDataJSON().input.patch.draftChanges),
      )
    const [created] = await Promise.all([
      changed((diff) => diff?.put?.new?.text === note),
      dialog.getByPlaceholder('Можно ответить парой слов…').fill(note),
    ])
    assert.ok(created.ok())
    await tap('Завершить')
    assert.equal(await textarea.inputValue(), note)
    const [cleared] = await Promise.all([changed((diff) => diff?.drop.includes('new')), textarea.fill('')])
    assert.ok(cleared.ok())
    await tap('Закрыть')
    await page.locator('.actions').getByRole('button', { name: 'Записать день' }).waitFor()
    const data = await reopen(null)
    assert.deepEqual(data.drafts, {})
    assert.equal(await page.locator('.jd-draft').count(), 0)
  }
  async function startProject() {
    await page.locator('.new-action').tap()
    await textarea.fill(otherDraft)
    await tap('Сохранить черновик')
    await tap('Путь', page)
    await page
      .locator('.jy-shortcuts')
      .getByRole('button', { name: /Проекты/ })
      .tap()
    await tap('Новый проект')
    await dialog.getByLabel('Название проекта').fill(name)
    await commit('Создать проект', 'projects')
    await dialog.getByText(name, { exact: true }).tap()
    await tap('Записать день')
    assert.equal(await dialog.getByPlaceholder('Выбрать или создать').inputValue(), name)
    assert.equal(await textarea.inputValue(), '')
  }
  async function create() {
    await page.goto(base)
    const joinButton = page.getByRole('button', { name: 'Создать дневник' })
    await joinButton.waitFor()
    assert.ok(await joinButton.isDisabled())
    assert.equal(await page.locator('.diary-docs a').count(), 3)
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await page.screenshot({
      path: 'output/playwright/portfolio-welcome-' + user.id + '.png',
      fullPage: true,
      scale: 'css',
    })
    await page.getByRole('checkbox').first().tap()
    assert.ok(await joinButton.isDisabled())
    await page.getByRole('checkbox').last().tap()
    await joinButton.tap()
    await checkRecall()
    await startProject()
    await textarea.fill(note)
    const date = await dialog.locator('input[type=date]').boundingBox()
    const project = await dialog.getByPlaceholder('Выбрать или создать').boundingBox()
    assert.ok(
      Math.abs(date.x - project.x) < 1 &&
        Math.abs(date.width - project.width) < 1 &&
        Math.abs(date.height - project.height) < 1,
    )
    assert.ok(date.y + date.height < project.y)
    await tap('Итоги вручную')
    await tap('Добавить в раздел «Навыки»')
    await dialog.getByLabel('Навыки 1', { exact: true }).fill('Работа в Figma')
    await tap('Добавить в раздел «Открытые вопросы»')
    await dialog.getByLabel('Открытые вопросы 1', { exact: true }).fill(question)
    await commit('Подтвердить и сохранить', 'upsert')
    const data = await reopen(note)
    assert.equal(data.entries[0].project, name)
    assert.deepEqual(Object.keys(data.drafts), ['new'])
    assert.equal(data.drafts.new.text, otherDraft)
    assert.equal(data.drafts.new.project, '')
    await fromChat(note)
  }
  async function edit() {
    await tap('Путь', page)
    await page
      .locator('.jy-shortcuts')
      .getByRole('button', { name: /Навыки/ })
      .tap()
    await dialog.getByText('1 день практики', { exact: true }).waitFor()
    await dialog.getByText('Работа в Figma', { exact: true }).tap()
    assert.equal(await dialog.locator('.jy-days strong').textContent(), '1')
    assert.equal(await dialog.locator('.jy-days .muted').textContent(), 'день практики')
    await tap('Закрыть')
    await tap('Закрыть')
    await page
      .locator('.jy-shortcuts')
      .getByRole('button', { name: /Вопросы/ })
      .tap()
    await dialog.getByText(question, { exact: true }).tap()
    await tap('Я решил')
    await dialog.getByLabel('Как ты это решил?').fill(answer)
    await commit('Сохранить решение', 'issues')
    await reopen(note)
    await page.locator('.jd-preview>button').first().tap()
    await tap('Редактировать')
    await textarea.fill(updated)
    const extras = dialog.getByRole('button', { name: 'Навыки, время, настроение и ссылки' })
    if ((await extras.getAttribute('aria-expanded')) === 'false') await extras.tap()
    await dialog.getByLabel('Ссылки на результат').waitFor()
    const scrolled = await dialog.locator('.sheet-body').evaluate((body) => {
      body.scrollTop = body.scrollHeight
      return body.scrollTop
    })
    assert.ok(scrolled > 0, device + ' · форма редактирования должна быть прокручена')
    await tap('Проверить итоги')
    // Measure before interacting with the review. Focusing a field would scroll the sheet again.
    const intro = dialog.locator('.jd-notice p')
    await intro.waitFor()
    const visible = await intro.evaluate(async (p) => {
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      const body = p.closest('.sheet-body')
      const header = p.closest('dialog').querySelector('.sheet-head').getBoundingClientRect()
      const bounds = body.getBoundingClientRect()
      const text = p.getBoundingClientRect()
      return (
        Math.abs(body.scrollTop) < 1 &&
        text.top >= Math.max(header.bottom, bounds.top) &&
        text.bottom <= bounds.bottom
      )
    })
    assert.ok(visible, device + ' · пояснение к итогам должно быть целиком видно под заголовком')
    const renamed = 'Где хранить версии макета?'
    await dialog.getByLabel('Открытые вопросы 1', { exact: true }).fill(renamed)
    await commit('Подтвердить и сохранить', 'upsert')
    const state = await reopen(updated)
    const [entry] = state.entries
    assert.deepEqual(entry.questions, [renamed])
    assert.equal(state.issues[JSON.stringify([entry.id, renamed])]?.solution, answer)
    await fromChat(updated)
  }
  async function remove() {
    await page.locator('.jd-preview>button').first().tap()
    page.once('dialog', async (d) => {
      if (d.type() === 'confirm' && d.message().startsWith('Удалить запись')) await d.accept()
      else {
        errors.push([device, 'Unexpected confirmation'])
        await d.dismiss()
      }
    })
    await commit('Удалить запись', 'remove')
    const state = await reopen(null)
    assert.deepEqual(state.issues, {})
    await fromChat(null)
  }
  return { create, edit, remove, reopen, updated, request: context.request }
}

try {
  await mkdir('output/playwright', { recursive: true })
  execFileSync('unzip', ['-q', 'output/DayByDone-Bothost.zip', '-d', root])
  process.env.DAYBYDONE_DB = join(dir, 'diary.sqlite')
  process.env.DAYBYDONE_SQLITE_JOURNAL = 'delete'
  globalThis.fetch = async () => {
    throw Error('External requests disabled in the launch check')
  }
  const { loadRuntime } = await import(join(root, 'server/runtime.mjs'))
  const { createWebServer } = await import(join(root, 'server/web.mjs'))
  const { publication } = await import(join(root, 'server/public-pages.mjs'))
  const { policy, pages } = publication(sdkOrigin, { DAYBYDONE_ACCESS: 'consent' })
  runtime = await loadRuntime({ api, origin: sdkOrigin, bot, policy })
  const { createHealth } = await import(join(root, 'server/health.mjs'))
  const health = createHealth({ db: runtime.db, backupFresh: () => true })
  server = createWebServer({
    token,
    origin: () => base,
    endpoints: runtime.endpoints,
    publicPages: pages,
    health,
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  base = 'http://127.0.0.1:' + server.address().port
  const clients = []
  for (const profile of fixture) clients.push(await launch(profile))
  const probe = () => clients[0].request.get(base + '/health')
  assert.equal((await probe()).status(), 503)
  health.pollSuccess()
  const ready = await probe()
  assert.equal(ready.status(), 200)
  assert.deepEqual(await ready.json(), { ok: true })
  for (const step of ['create', 'edit']) {
    const results = await Promise.allSettled(clients.map((c) => c[step]()))
    for (const result of results) if (result.status === 'rejected') throw result.reason
  }
  await clients[0].remove()
  await clients[1].reopen(clients[1].updated)
  await clients[1].remove()
  health.pollStopped()
  assert.equal((await probe()).status(), 503)
  assert.deepEqual(errors, [])
  console.log(
    'OK · WebKit (iPhone 13) и Chromium (Pixel 7) · эмуляция, 2 тестовых профиля, запись, решение, правки, перезагрузка, /journal и удаление',
  )
} finally {
  await Promise.all(browsers.map((b) => b.close()))
  if (server?.listening) await new Promise((resolve) => server.close(resolve))
  runtime?.close()
  await rm(dir, { recursive: true, force: true })
}
