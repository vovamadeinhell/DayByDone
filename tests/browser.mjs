import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium } from 'playwright'
const base = process.env.DAYBYDONE_URL || 'http://localhost:5173/'
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined })
const p = await browser.newPage({ viewport: { width: 1366, height: 940 } })
const errors = []
p.setDefaultTimeout(7000)
p.on('pageerror', (e) => errors.push(e.message))
p.on('console', (m) => {
  if (m.type() === 'error') errors.push(m.text())
})
p.on('dialog', (d) => d.accept())
const role = (name, role = 'button') => p.getByRole(role, { name, exact: true }).last()
const click = (name) => role(name).click()
const close = () => click('Закрыть')
const check = async (name) => {
  const overflow = await p.evaluate(() =>
    [document.documentElement, ...document.querySelectorAll('dialog[open] .sheet-body')]
      .filter((x) => x.scrollWidth > x.clientWidth + 1)
      .map((x) => [x.className, x.scrollWidth, x.clientWidth]),
  )
  assert.deepEqual(overflow, [], name)
}
const resize = (width, height = 850) => p.setViewportSize({ width, height })
const shot = async (name) => {
  await p.waitForTimeout(600)
  await check(name)
  await p.screenshot({ path: 'output/playwright/' + name + '.png' })
}
const read = () =>
  p.evaluate(() =>
    navigator.locks.request('daybydone.v1.write', () =>
      JSON.parse(
        localStorage.getItem('daybydone.v1.' + (localStorage.getItem('daybydone.v1.mode') || 'demo')),
      ),
    ),
  )
try {
  await mkdir('output/playwright', { recursive: true })
  await p.goto(base)
  await p.waitForSelector('.home')
  await p.evaluate(() => document.fonts.ready)
  await p.waitForTimeout(1250)
  await shot('desktop')
  for (const width of [320, 375, 390, 430]) {
    await resize(width)
    await shot('mobile-' + width)
  }
  await resize(320, 680)
  await click('Далее')
  await shot('intro')
  await click('Дизайнер')
  await click('Далее')
  await p.getByLabel('Отслеживать прогресс').check()
  await click('Далее')
  await role('Напоминать о записи', 'switch').click()
  await check('reminder')
  await click('Далее')
  await click('Записать день')
  await p.waitForSelector('.jd-main-text')
  await check('editor')
  await close()
  assert.equal((await read()).profile.profession, 'Дизайнер')
  assert.equal((await read()).profile.reminder, true)
  await click('К итогам')
  await click('Предыдущая неделя')
  await shot('weekly')
  await close()
  await p.locator('.idea-preview button').click()
  await click('Почему это предложено?')
  await shot('idea')
  await click('Другая идея')
  assert.deepEqual((await read()).plan, [])
  await click('Добавить в мой план')
  assert.equal((await read()).plan.length, 1)
  await click('ИИ-ассистент')
  await click('Что можно добавить в портфолио?')
  await p.locator('.chat-line .chip').first().click()
  await check('source')
  await close()
  await p.getByPlaceholder('Спроси о дневнике').fill('Расскажи про Figma')
  await click('Отправить вопрос')
  await shot('assistant')
  await close()
  await click('Профиль')
  await click('Мои цели')
  await p.getByPlaceholder('Чего хочешь достичь?').fill('Новая цель')
  await click('Добавить цель')
  await click('Новая цель')
  assert.ok((await read()).profile.goals.at(-1).done)
  await close()
  await close()
  await resize(1366, 940)
  await p.reload()
  await p.waitForSelector('.home')
  await p.waitForTimeout(1200)
  await shot('after-intro')
  for (const theme of ['Тёмная', 'Светлая']) {
    await click('Настройки')
    await click(theme)
    await shot('settings-' + theme)
    await close()
    for (const width of [320, 375, 390, 430, 1280]) {
      await resize(width, 880)
      for (const tab of ['Главная', 'Дневник', 'Путь', 'Аналитика']) {
        await click(tab)
        await p
          .locator(
            { Главная: '.home', Дневник: '.jd-heading', Путь: '.jy-track', Аналитика: '.an-heat' }[tab],
          )
          .first()
          .waitFor()
        await check(tab + ' ' + width + ' ' + theme)
        if (width === 390 || width === 1280) await shot(tab + '-' + theme + '-' + width)
      }
    }
  }
  console.log('Views, week, ideas, chat and goals OK')
  await resize(375)
  await click('Настройки')
  await role('Демо-ассистент', 'switch').click()
  const [download] = await Promise.all([p.waitForEvent('download'), click('Экспорт данных в JSON')])
  assert.ok(download.suggestedFilename().endsWith('.json'))
  await click('Начать с пустого дневника')
  await click('Пропустить')
  assert.equal((await read()).entries.length, 0)
  for (const tab of ['Дневник', 'Путь', 'Аналитика', 'Главная']) {
    await click(tab)
    await p.waitForSelector('h1')
    await check('empty ' + tab)
  }
  await click('Добавить запись')
  const note = 'Написала статью. Научилась оформлять ссылки. Завтра проверю текст.'
  await p.locator('.jd-main-text').fill(note)
  await p.locator('.jd-saved').waitFor()
  await p.reload()
  await click('Открыть черновик')
  assert.equal(await p.locator('.jd-main-text').inputValue(), note)
  await click('Разобрать с AI')
  assert.equal((await read()).entries.length, 0)
  await click('Подтвердить и сохранить')
  assert.equal((await read()).entries[0].tasks.length, 1)
  await click('Настройки')
  await click('Вернуться к демопрофилю')
  await p.waitForSelector('.demo-mark')
  assert.equal((await read()).entries.length, 68)
  assert.equal(await p.locator('.assistant-launch').count(), 0)
  await click('Настройки')
  await click('Сбросить демонстрационные данные')
  await p.waitForSelector('.assistant-launch')
  assert.equal((await read()).profile.name, 'Александр')
  await click('Настройки')
  await click('Открыть личный дневник')
  assert.equal((await read()).entries[0].text, note)
  await click('Настройки')
  await click('Удалить личные данные')
  await click('Пропустить')
  assert.equal((await read()).entries.length, 0)
  await click('Сегодня отдыхаю')
  await click('Отметить день отдыха')
  assert.ok((await read()).entries[0].rest)
  await p.reload()
  await click('День отдыха отмечен')
  await click('Удалить запись')
  assert.equal((await read()).entries.length, 0)
  assert.deepEqual(errors, [])
  console.log('Export, local persistence, empty profile, isolation and reset OK. No console errors.')
} catch (e) {
  console.log((await p.locator('body').innerText()).slice(-1200), errors)
  await p.screenshot({ path: 'output/playwright/failure.png' })
  throw e
} finally {
  await browser.close()
}
