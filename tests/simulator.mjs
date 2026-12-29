// Use a disposable SQLite database and the production Telegram build. Never touch the user's demo.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { readFile, mkdir } from 'node:fs/promises'
import { chromium } from 'playwright'

const port = String(process.env.SIM_TEST_PORT || 5193)
const base = 'http://127.0.0.1:' + port
const server = spawn(process.execPath, ['scripts/simulator.mjs'], {
  env: { ...process.env, SIM_PORT: port },
  stdio: ['ignore', 'pipe', 'inherit'],
})
let browser
try {
  await Promise.race([
    once(server.stdout, 'data'),
    once(server, 'exit').then(() => {
      throw Error('Симулятор не запущен')
    }),
  ])
  await mkdir('output/playwright', { recursive: true })
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined })
  const p = await browser.newPage({ viewport: { width: 1280, height: 890 } })
  p.setDefaultTimeout(6800)
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text().slice(0, 100))
  })
  p.on('request', (req) => {
    if (/^https?:/.test(req.url()) && !req.url().startsWith(base + '/')) errors.push('External request')
  })
  p.on('dialog', (d) => d.accept())
  const app = p.frameLocator('iframe')
  const btn = (name) => app.getByRole('button', { name, exact: true }).last()
  const toggle = (name) => app.getByRole('switch', { name, exact: true })
  const chatButton = (name) => p.locator('#log').getByRole('button', { name, exact: true }).last()
  async function waitSaved() {
    await app.locator('.cloud-progress').first().waitFor({ state: 'hidden' })
    await p.waitForFunction(
      () =>
        document.querySelector('iframe').contentWindow.Telegram?.WebApp.isClosingConfirmationEnabled ===
        false,
    )
    assert.equal(await app.locator('.cloud-error').count(), 0)
  }
  const shellBack = () => p.locator('#back').click()
  async function message(text) {
    await p.locator('textarea').fill(text)
    await p.locator('#send').click()
    await p.waitForFunction(() => document.querySelector('textarea').value === '')
  }
  async function layout() {
    const overflow = await p.evaluate(() => {
      const contents = document.querySelector('iframe').contentDocument
      return [
        document.documentElement,
        contents.documentElement,
        ...contents.querySelectorAll('.sheet-body,.sheet-panel'),
      ]
        .filter((x) => x.scrollWidth > x.clientWidth + 1)
        .map((x) => [x.className, x.clientWidth, x.scrollWidth])
    })
    assert.deepEqual(overflow, [])
  }
  const shot = async (file) => {
    await p.waitForTimeout(500)
    await layout()
    await p.screenshot({ path: 'output/playwright/' + file + '.png' })
  }
  const status = await fetch(base + '/call', {
    method: 'POST',
    headers: {
      Origin: 'https://example.invalid',
      'Content-Type': 'application/json',
      'X-DayByDone-Simulator': '1',
    },
    body: '{}',
  })
  assert.equal(status.status, 403)
  await p.goto(base + '/')
  await app.locator('.home').waitFor()
  await chatButton('Помоги вспомнить').waitFor()
  await shot('telegram')
  const first = 'Собрал прототип дневника и проверил его на телефоне.'
  await message(first)
  await chatButton('Сохранить').click()
  await p
    .getByText(/Запись сохранена/)
    .last()
    .waitFor()
  await app.locator('.stats button strong').first().getByText('1', { exact: true }).waitFor()
  await chatButton('Открыть приложение').click()
  await app.getByText(first).first().waitFor()
  await shot('telegram-journal')
  await shellBack()
  await app.locator('.home').waitFor()
  await message('Проверил форму на маленьком экране.')
  await chatButton('Открыть приложение').click()
  const editor = app.locator('.jd-main-text')
  await editor.waitFor()
  assert.equal(await editor.inputValue(), 'Проверил форму на маленьком экране.')
  const revised = 'Впервые протестировал длинный текст на телефоне. ' + 'Подробности проверки. '.repeat(120)
  await editor.fill(revised)
  await waitSaved()
  await p.locator('#reload').click()
  await p.waitForFunction(
    () =>
      document.querySelector('iframe').contentDocument?.querySelector('textarea.jd-main-text')?.value.length >
      2200,
  )
  await btn('Сохранить').click()
  await waitSaved()
  await p.getByRole('button', { name: '/stats', exact: true }).last().click()
  await p
    .getByText(/Записей — 2/)
    .last()
    .waitFor()
  await btn('Настройки').click()
  await toggle('Разрешить уведомления').click()
  await toggle('Напоминать о записи').click()
  await toggle('Тихие часы').click()
  await toggle('Итоги недели · Пн, 10:00').click()
  await toggle('Итоги месяца · 1-го числа, 10:00').click()
  await waitSaved()
  assert.equal(await toggle('Разбор записей и вопросы').isDisabled(), true)
  for (const width of [320, 375, 390, 430]) {
    await p.setViewportSize({ width, height: 810 })
    await p.locator('#chatTab').click()
    await shot('telegram-chat-' + width)
    await p.locator('#appTab').click()
    await toggle('Тихие часы').scrollIntoViewIfNeeded()
    await shot('telegram-settings-' + width)
  }
  await btn('Светлая').click()
  await shot('telegram-light')
  const download = p.waitForEvent('download')
  await btn('Экспорт данных в JSON').click()
  const saved = JSON.parse(await readFile(await (await download).path(), 'utf-8'))
  assert.equal(saved.entries.length, 2)
  assert.ok(saved.entries.some((e) => e.text === revised.trim()))
  assert.equal(saved.profile.monthly, true)
  assert.equal(saved.profile.weekly, true)
  assert.equal(saved.profile.quiet, true)
  assert.equal(saved.profile.ai, false)
  await shellBack()
  await app.locator('dialog').waitFor({ state: 'hidden' })
  await p.reload()
  await p.locator('#appTab').click()
  await btn('Настройки').click()
  assert.equal(await toggle('Тихие часы').getAttribute('aria-checked'), 'true')
  assert.equal(await app.locator('html').getAttribute('data-theme'), 'light')
  assert.deepEqual(
    await app
      .locator('html')
      .evaluate(() =>
        Object.keys(localStorage).filter((k) => k.startsWith('daybydone.v1.') && !k.endsWith('theme')),
      ),
    [],
  )
  await btn('Удалить аккаунт и дневник').click()
  await app.getByText('Дневник удалён').waitFor()
  await btn('Закрыть').click()
  await p.locator('#appTab').click()
  await app.locator('.stats button strong').first().getByText('0', { exact: true }).waitFor()
  // Playwright intercepts only AI calls for this separate UI test. Never send data to any model.
  const calls = []
  let consent
  let source
  let attempt = 0
  await p.route(base + '/call', async (route) => {
    const { name, input } = route.request().postDataJSON()
    if (name === 'assistant') {
      calls.push(input.action)
      if (input.action === 'analyze' && !attempt++)
        return route.fulfill({ json: { error: { parameters: { code: 'AI_TIMEOUT' } } } })
      const result =
        input.action === 'analyze'
          ? {
              tasks: [attempt === 2 ? 'Проверить интерфейс' : 'Проверить типы'],
              achievements: [],
              skills: ['Figma'],
              next: [],
              questions: [],
              solutions: [],
              difficulties: [],
              knowledge: [],
            }
          : input.action === 'ask'
            ? { text: 'Проверка интерфейса', sourceIds: [source] }
            : [{ title: 'Показать прототип', reason: 'Проверка закончена', minutes: 15, source }]
      return route.fulfill({ json: { result } })
    }
    if (name === 'saveDiary') {
      if (input.consent) consent = input.consent
      if (input.patch.upsert?.length) source = input.patch.upsert[0].id
    }
    if (name !== 'openDiary') return route.continue()
    const response = await route.fetch()
    const json = await response.json()
    json.result.aiAvailable = true
    return route.fulfill({ response, json })
  })
  await p.setViewportSize({ width: 1250, height: 860 })
  await p.reload()
  await btn('Настройки').click()
  const ai = toggle('Разбор записей и вопросы')
  await ai.click()
  assert.equal(await ai.getAttribute('aria-checked'), 'false')
  assert.equal(consent, undefined)
  await btn('Разрешить передачу в GigaChat (Сбер)').click()
  await waitSaved()
  await toggle('Предлагать идеи на завтра').click()
  await waitSaved()
  assert.equal(consent, 'gigachat-v1')
  assert.deepEqual(calls, [])
  await shellBack()
  await btn('Добавить запись').click()
  await editor.fill('Проверил интерфейс в Figma')
  await btn('Разобрать с GigaChat').click()
  await app.getByText(/GigaChat не успел ответить/).waitFor()
  assert.equal(await editor.inputValue(), 'Проверил интерфейс в Figma')
  await btn('Разобрать с GigaChat').click()
  const task = app.getByLabel('Выполненные задачи 1', { exact: true })
  await task.waitFor()
  assert.equal(await task.inputValue(), 'Проверить интерфейс')
  await btn('Добавить в раздел «Выполненные задачи»').click()
  await app.getByLabel('Выполненные задачи 2', { exact: true }).fill('Вручную')
  await btn('К тексту').click()
  await editor.fill('Проверил типы в проекте')
  await btn('Разобрать с GigaChat').click()
  await task.waitFor()
  assert.equal(await task.inputValue(), 'Вручную')
  assert.equal(await app.getByLabel('Выполненные задачи 2', { exact: true }).inputValue(), 'Проверить типы')
  await btn('Подтвердить и сохранить').click()
  await waitSaved()
  assert.ok(source)
  await btn('ИИ-ассистент').click()
  await app.getByLabel('Вопрос', { exact: true }).fill('Что я сделал?')
  await btn('Отправить вопрос').click()
  await app.getByText('Проверка интерфейса', { exact: true }).waitFor()
  await shellBack()
  await btn('Идеи на завтра').click()
  await btn('Предложить с GigaChat').click()
  await app.getByText('Показать прототип', { exact: true }).waitFor()
  await app.getByText('Мой план · 0').waitFor()
  await btn('Добавить в мой план').click()
  await waitSaved()
  assert.deepEqual(calls, ['analyze', 'analyze', 'analyze', 'ask', 'suggest'])
  await p.reload()
  await btn('Настройки').click()
  const latest = p.waitForEvent('download')
  await btn('Экспорт данных в JSON').click()
  const copy = JSON.parse(await readFile(await (await latest).path(), 'utf-8'))
  assert.deepEqual(copy.planSources, [{ title: 'Показать прототип', entryId: source }])
  assert.deepEqual(copy.entries[0].skills, ['Figma'])
  assert.deepEqual(copy.entries[0].tasks, ['Вручную', 'Проверить типы'])
  assert.equal(copy.entries[0].text, 'Проверил типы в проекте')
  assert.equal(Object.hasOwn(copy.entries[0], 'suggested'), false)
  console.log('OK · Тестовый ответ ИИ · согласие, таймаут, повтор, вопрос, источник и подтверждение плана')
  assert.deepEqual(errors, [])
  console.log(
    'OK · Telegram · чат, черновик, синхронизация, переходы, экспорт, настройки, удаление, четыре ширины, обе темы',
  )
} finally {
  await browser?.close()
  server.kill()
}
