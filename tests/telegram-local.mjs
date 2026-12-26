// Run after build:bot. Only the Telegram client SDK and outbound Bot API are simulated.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHmac } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright'

const token = '123456789:local-test-only'
const user = { id: 333444555, first_name: 'Алиса', is_bot: false }
const bot = { id: 123456789, username: 'DemoDiaryBot' }
const sent = []
const api = {
  async getMe() {
    return bot
  },
  async sendMessage(data) {
    sent.push(data)
    return true
  },
}
const fields = new URLSearchParams({
  auth_date: String(Math.floor(Date.now() / 1000)),
  start_param: 'home',
  user: JSON.stringify(user),
})
const unsigned = fields.toString()
const key = createHmac('sha256', 'WebAppData').update(token).digest()
const check = Array.from(fields, ([k, v]) => k + '=' + v).join('\n')
fields.append('hash', createHmac('sha256', key).update(check).digest('hex'))
const signed = fields.toString()
const menuData = new URLSearchParams(unsigned)
menuData.delete('start_param')
const menuCheck = Array.from(menuData, ([k, v]) => k + '=' + v).join('\n')
menuData.append('hash', createHmac('sha256', key).update(menuCheck).digest('hex'))

const dir = await mkdtemp(join(tmpdir(), 'daybydone-e2e-'))
const bothost = process.argv.includes('--bothost')
process.env.DAYBYDONE_DB = join(dir, 'diary.sqlite')
let runtime, server, browser
try {
  const root = bothost ? join(dir, 'release') : resolve('.')
  if (bothost) {
    execFileSync('unzip', ['-q', 'output/DayByDone-Bothost.zip', '-d', root])
    process.env.DAYBYDONE_SQLITE_JOURNAL = 'delete'
  }
  const { loadRuntime } = await import(join(root, 'server/runtime.mjs'))
  runtime = await loadRuntime({ api, origin: 'https://example.org', bot })
  const { createWebServer } = await import(join(root, 'server/web.mjs'))
  const origin = () => 'http://127.0.0.1:' + server.address().port
  const dist = bothost ? undefined : process.env.DAYBYDONE_TEST_DIST || undefined
  server = createWebServer({ token, origin, endpoints: runtime.endpoints, dist })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = origin()
  for (const path of ['/telegram.token', '/diary.sqlite', '/server/runtime.mjs', '/.tgcloud/credentials']) {
    const res = await fetch(base + path, { redirect: 'error' })
    assert.ok([403, 404].includes(res.status), path)
  }
  const open = (initData, from = base) =>
    fetch(base + '/api/openDiary', {
      method: 'POST',
      redirect: 'error',
      headers: { 'Content-Type': 'application/json', Origin: from },
      body: JSON.stringify({ initData, input: {} }),
    })
  assert.equal((await open(signed, 'https://example.invalid')).status, 403)
  for (const initData of [unsigned, signed.replace('home', 'journal')]) {
    assert.equal((await open(initData)).status, 401)
  }
  assert.equal((await open(signed)).status, 200)
  const firstLoad = await fetch(base, { headers: { 'Accept-Encoding': 'br' } })
  assert.equal(firstLoad.headers.get('content-encoding'), 'br')
  const html = await firstLoad.text()
  if (bothost) {
    assert.doesNotMatch(html, /quick-start/)
    const { checkPublicSite } = await import(join(root, 'server/tunnel.mjs'))
    await checkPublicSite(base, html, AbortSignal.timeout(7000))
  } else assert.match(html, /id="opening"/)

  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined })
  const page = await browser.newPage({ viewport: { width: 375, height: 810 }, serviceWorkers: 'block' })
  page.setDefaultTimeout(9000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.name))
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text().slice(0, 100))
  })
  let initData = signed
  await page.route('**/*', (route) => {
    const url = route.request().url()
    if (url === 'https://telegram.org/js/telegram-web-app.js?65') {
      return route.fulfill({
        contentType: 'application/javascript',
        body: `window.Telegram={WebApp:{
          initData:${JSON.stringify(initData)},isVersionAtLeast:()=>true,ready(){},expand(){},
          enableClosingConfirmation(){},disableClosingConfirmation(){},
          BackButton:{show(){},hide(){},onClick(){},offClick(){}}
        }}`,
      })
    }
    if (url.startsWith(base + '/')) return route.continue()
    errors.push('Unexpected network request')
    return route.abort()
  })
  const note = 'Проверила приложение и записала идеи для следующего проекта.'
  await page.goto(base)
  await page.locator('.new-action').click()
  if (bothost) {
    const viewport = page.viewportSize()
    const fields = page.locator('.jd-fields:has(input[type="date"])')
    await fields.waitFor()
    await page.evaluate(() => document.fonts.ready)
    try {
      for (const width of [320, 375, 390, 430, 491, 492, 768]) {
        await page.setViewportSize({ ...viewport, width })
        const { row, date, project, overflow } = await fields.evaluate((el) => {
          const sheet = el.closest('.sheet-body')
          return {
            row: el.getBoundingClientRect().toJSON(),
            date: el.querySelector('input[type="date"]').getBoundingClientRect().toJSON(),
            project: el.querySelector('input[list]').getBoundingClientRect().toJSON(),
            overflow: sheet.scrollWidth - sheet.clientWidth,
          }
        })
        assert.ok(overflow <= 1, `Горизонтальная прокрутка формы при ${width} px`)
        assert.ok(Math.abs(date.height - project.height) < 0.5, `Разная высота полей при ${width} px`)
        for (const input of [date, project]) {
          assert.ok(
            input.width > 0 &&
              input.height > 0 &&
              input.left >= row.left - 0.5 &&
              input.right <= row.right + 0.5 &&
              input.top >= row.top - 0.5 &&
              input.bottom <= row.bottom + 0.5,
            `Поле за границей строки при ${width} px`,
          )
        }
        if (width < 492) {
          assert.ok(project.top > date.bottom, `Проект должен быть ниже даты при ${width} px`)
          for (const edge of ['left', 'right']) {
            assert.ok(Math.abs(date[edge] - project[edge]) < 0.5, `Разные края полей при ${width} px`)
          }
        } else
          assert.ok(
            project.left > date.right && project.top < date.bottom,
            'На широком экране нужен зазор между полями в одной строке',
          )
      }
      // Reproduce the 26px excess seen on iOS when padding and borders are added to 100%.
      await page.setViewportSize({ ...viewport, width: 430 })
      const dateInput = fields.locator('input[type="date"]')
      await dateInput.evaluate((input) => (input.style.boxSizing = 'content-box'))
      const date = await dateInput.boundingBox()
      const project = await fields.locator('input[list]').boundingBox()
      assert.equal(date.width, project.width, 'Отступы даты не должны расширять поле на iOS')
      assert.equal(date.height, project.height, 'Поля должны оставаться одной высоты на iOS')
      await dateInput.evaluate((input) => input.style.removeProperty('box-sizing'))
    } finally {
      await page.setViewportSize(viewport)
    }
  }
  await page.locator('.jd-main-text').fill(note)
  const saved = page.waitForResponse(
    (r) => r.url() === base + '/api/saveDiary' && r.request().postDataJSON().input.patch.upsert?.length > 0,
  )
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click()
  assert.ok((await saved).ok())
  await page.locator('.cloud-progress').waitFor({ state: 'hidden' })
  await page.reload()
  await page.getByRole('button', { name: 'Дневник', exact: true }).click()
  await page.getByText(note, { exact: true }).first().waitFor()
  if (bothost) {
    for (const [name, heading] of [
      ['Путь', 'Путь развития'],
      ['Аналитика', 'Аналитика'],
    ]) {
      await page.getByRole('button', { name, exact: true }).click()
      await page.getByRole('heading', { name: heading, exact: true, level: 1 }).waitFor()
    }
    await page.getByRole('button', { name: 'Настройки', exact: true }).first().click()
    await page.getByText(/на сервере Bothost/).waitFor()
    await page.getByText(/Сервис пока не подключён/).waitFor()
    assert.equal(await page.getByText(/компьютере владельца/).count(), 0)

    // Reopen a draft from the previous release without calling the model again.
    const ctx = { initData: { user } }
    const { data, revision } = await runtime.endpoints.get('openDiary')({}, ctx)
    const draft = {
      ...data.entries[0],
      id: 'old_draft',
      text: 'Изучил Figma и сделал макет',
      tasks: ['{"task": "Создание макета", "status": "выполнено"}'],
      knowledge: ['{"topic": "Figma", "description": "Изучил основы работы в Figma"}'],
      skills: ['{"skill": "Работа в Figma", "level": "базовый"}'],
    }
    await runtime.endpoints.get('saveDiary')(
      { revision, requestId: 'restore_draft', patch: { drafts: { new: draft } } },
      ctx,
    )
    await page.reload()
    await page.locator('.new-action').click()
    assert.equal(await page.locator('.jd-main-text').inputValue(), draft.text)
    await page.getByRole('button', { name: 'Проверить итоги', exact: true }).click()
    for (const [label, value] of [
      ['Выполненные задачи 1', 'Создание макета'],
      ['Новые знания 1', 'Изучил основы работы в Figma'],
      ['Навыки 1', 'Работа в Figma'],
    ]) {
      assert.equal(await page.getByLabel(label, { exact: true }).inputValue(), value)
    }
  }
  const message = { from: user, chat: { id: user.id, type: 'private' }, text: '/journal', message_id: 1 }
  await runtime.message(message, { update: { update_id: 1, message } })
  assert.ok(sent.some((m) => m.chat_id === user.id && m.text.includes(note)))
  assert.ok(
    sent.some((m) =>
      m.reply_markup.inline_keyboard
        .flat()
        .some((b) => b.web_app?.url === 'https://example.org/?screen=journal'),
    ),
  )
  initData = ''
  await page.reload()
  await page.getByRole('alert').waitFor()
  assert.equal(await page.locator('.new-action').count(), 0)
  assert.deepEqual(errors, [])
  if (!bothost) {
    // Even if the external SDK never responds, the signed Telegram fragment
    // can be forwarded for validation. Simulate a slow main chunk as well.
    const slow = await browser.newPage({ viewport: { width: 375, height: 810 }, serviceWorkers: 'block' })
    slow.setDefaultTimeout(10000)
    slow.on('pageerror', (error) => errors.push(error.name))
    let release
    const delayed = new Promise((resolve) => {
      release = resolve
    })
    const isMain = (url) => url.includes('/assets/index-') && url.endsWith('.js')
    const waitingForMain = slow.waitForRequest((request) => isMain(request.url()))
    await slow.route('**/*', async (route) => {
      const url = route.request().url()
      if (url.startsWith('https://telegram.org/')) return route.abort()
      if (!url.startsWith(base + '/')) return route.abort()
      if (isMain(url)) await delayed
      return route.continue()
    })
    await slow.goto(base + '/?screen=journal#tgWebAppData=' + encodeURIComponent(menuData.toString()), {
      waitUntil: 'commit',
    })
    const recent = slow.locator('#quick-entries')
    const editor = slow.locator('#quick-note')
    const full = slow.locator('#quick-full')
    const quickNote = 'Сохранила идею, пока загружались остальные разделы.'
    const nextNote = 'Проверила, что текст остался на месте.'
    const saveQuick = async (text) => {
      const response = slow.waitForResponse(
        (r) =>
          r.url() === base + '/api/saveDiary' &&
          r.request().postDataJSON().input.patch.upsert[0].text === text,
      )
      await slow.locator('#quick-save').click()
      assert.ok((await response).ok())
      await recent.getByText(text, { exact: true }).waitFor()
    }
    try {
      await waitingForMain
      await recent.getByText(note, { exact: true }).waitFor()
      await slow.locator('#quick-new').click()
      await editor.fill(quickNote)
      await saveQuick(quickNote)
      assert.ok(await full.isHidden())
      const journal = { ...message, message_id: 2 }
      await runtime.message(journal, { update: { update_id: 2, message: journal } })
      assert.ok(sent.some((m) => m.chat_id === user.id && m.text.includes(quickNote)))
      await slow.locator('#quick-new').click()
      await editor.fill(nextNote)
    } finally {
      release()
    }
    await full.waitFor()
    assert.ok(await full.isDisabled())
    assert.equal(await editor.inputValue(), nextNote)
    await saveQuick(nextNote)
    await full.click()
    await slow.locator('#opening').waitFor({ state: 'detached' })
    await slow.locator('.new-action').waitFor()
    for (const text of [note, quickNote, nextNote]) {
      await slow.getByText(text, { exact: true }).first().waitFor()
    }
    assert.deepEqual(errors, [])
    await slow.close()
  }
  console.log(
    'OK · Mini App, проверка подписи, запись в SQLite, перезагрузка, чтение из чата и отказ без авторизации',
  )
} finally {
  await browser?.close()
  if (server?.listening) await new Promise((resolve) => server.close(resolve))
  await runtime?.close()
  await rm(dir, { recursive: true, force: true })
}
