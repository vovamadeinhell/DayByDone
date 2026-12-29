import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
await mkdir('output/playwright', { recursive: true })
const url = process.env.DAYBYDONE_URL || 'http://localhost:5173/'
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined })
const errors = []
try {
  const page = await browser.newPage({
    viewport: { width: 375, height: 812 },
    reducedMotion: 'no-preference',
  })
  page.setDefaultTimeout(5000)
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (['error', 'warning'].includes(m.type())) errors.push(m.text())
  })
  const click = (name) => page.getByRole('button', { name, exact: true }).click()
  const capture = async (id, fullPage = false) => {
    await page.waitForTimeout(620)
    await page.screenshot({ path: 'output/playwright/an-' + id + '.png', fullPage })
    const width = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    assert.equal(width, 0, 'Horizontal overflow at ' + id)
  }
  await page.goto(url, { waitUntil: 'domcontentloaded' })
  await page.evaluate(() => localStorage.setItem('daybydone.v1.theme', 'dark'))
  await page.reload()
  await click('Аналитика')
  await page.locator('.an-heat').waitFor()
  await page.evaluate(() => document.fonts.ready)
  for (const width of [320, 375, 390, 430, 1280]) {
    await page.setViewportSize({ width, height: width > 500 ? 900 : 812 })
    await capture(width, true)
    const heat = page.locator('.an-heat')
    await heat.scrollIntoViewIfNeeded()
    const targets = await heat.locator('button').evaluateAll((buttons) =>
      buttons.every((button) => {
        const r = button.getBoundingClientRect()
        const center = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
        return r.width >= 24 && r.height >= 24 && center === button
      }),
    )
    assert.ok(targets, 'Недоступный день при ширине ' + width)
  }
  await page.setViewportSize({ width: 320, height: 568 })
  for (const name of ['Неделя', 'Месяц', 'Год', 'Всё время', 'Свой период', '3 месяца']) {
    await click(name)
    await page.locator('.an-heat').waitFor()
    if (name === 'Неделя' || name === 'Месяц' || name === 'Год') await capture(name)
    if (name === 'Год') {
      const first = await page.locator('.an-heat button').first().getAttribute('aria-label')
      await click('Раньше')
      assert.notEqual(first, await page.locator('.an-heat button').first().getAttribute('aria-label'))
      await click('Позже')
      assert.equal(first, await page.locator('.an-heat button').first().getAttribute('aria-label'))
    }
    if (name === 'Месяц') {
      await click('Сравнить')
      assert.ok((await page.locator('.an-numbers dd small').count()) === 6)
    }
  }
  const cells = page.locator('.an-heat button')
  const pair = await cells.evaluateAll((buttons) =>
    buttons.findIndex((button, i) => {
      const next = buttons[i + 1]
      return (
        next &&
        next.style.gridColumn === button.style.gridColumn &&
        !button.classList.contains('level-0') &&
        !next.classList.contains('level-0')
      )
    }),
  )
  assert.notEqual(pair, -1)
  for (const i of [pair, pair + 1]) {
    const cell = cells.nth(i)
    const day = (await cell.getAttribute('aria-label')).split(' · ')[0]
    await cell.click()
    const opened = await page.getByRole('dialog').locator('.sheet-head h2').innerText()
    assert.ok(opened.startsWith(day + ' '), 'Открылся соседний день вместо ' + day)
    await click('Закрыть')
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await click('Время')
  await page.locator('.an-month-open').click()
  await page.locator('.story-view').waitFor()
  await capture('story0')
  for (let i = 1; i < 8; i++) {
    await click('Следующая история')
    await capture('story' + i)
  }
  await click('Предыдущая история')
  await click('Предпросмотр PNG')
  await capture('preview')
  const [png] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('link', { name: 'Сохранить PNG' }).click(),
  ])
  assert.ok(png.suggestedFilename().endsWith('.png'))
  await click('Назад')
  await click('Закрыть')
  await page.locator('.an-collect').click()
  await capture('portfolio')
  const includeSources = page.getByRole('checkbox', { name: /Включить источники/ })
  assert.equal(await includeSources.isChecked(), false)
  await click('Описание проекта для портфолио')
  await click('Собрать текст')
  await capture('edit')
  const area = page.getByRole('textbox', { name: 'Текст для портфолио' })
  const text = await area.inputValue()
  assert.ok(text.includes('Подтверждённый результат'))
  assert.ok(!text.includes('## Источники'))
  await click('Назад')
  await includeSources.check()
  await click('Собрать текст')
  const edited = 'Мой комментарий\n' + (await area.inputValue())
  assert.ok(edited.includes('## Источники\n\n1. '))
  await area.fill(edited)
  for (const exit of [
    () => click('Назад'),
    () => click('Закрыть'),
    () => page.keyboard.press('Escape'),
    () => page.mouse.click(3, 2),
  ]) {
    const [message] = await Promise.all([
      page.waitForEvent('dialog').then(async (dialog) => {
        await dialog.dismiss()
        return dialog.message()
      }),
      exit(),
    ])
    assert.match(message, /Правки в тексте будут потеряны/)
    assert.equal(await area.inputValue(), edited)
  }
  // Keep the test out of the user's clipboard.
  await page.evaluate(() => {
    let value = ''
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        async writeText(text) {
          value = text
        },
        async readText() {
          return value
        },
      },
    })
  })
  await click('Копировать')
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), edited)
  const [md] = await Promise.all([page.waitForEvent('download'), click('Markdown')])
  assert.ok(md.suggestedFilename().endsWith('.md'))
  assert.equal(await readFile(await md.path(), 'utf8'), edited)
  page.once('dialog', (dialog) => dialog.accept())
  await click('Закрыть')
  await area.waitFor({ state: 'detached' })
  // Two projects in different months, followed by a month with a solution only.
  await page.evaluate(() => {
    const key = 'daybydone.v1.demo'
    const state = JSON.parse(localStorage.getItem(key))
    const make = (project, date) => ({
      ...state.entries[0],
      project,
      id: project,
      date,
      tasks: ['Задача ' + project],
      achievements: [],
      solutions: [],
      pinned: [],
      skills: [],
      questions: [],
      next: ['Купить домен'],
    })
    state.entries = [
      make('Бета', '2024-02-04'),
      { ...make('Альфа', '2024-01-31'), questions: ['Как выгрузить?'] },
    ]
    state.issues = {
      [JSON.stringify(['Альфа', 'Как выгрузить?'])]: {
        status: 'solved',
        solvedAt: '2024-03-01',
        solution: 'Добавил CSV',
      },
    }
    state.dismissed = ['Купить домен']
    state.projects = []
    state.profile.start = '2024-01-01'
    localStorage.setItem(key, JSON.stringify(state))
  })
  await page.reload()
  await click('Аналитика')
  await page.locator('.an-collect').click()
  await click('Альфа')
  await page.getByRole('dialog').getByRole('button', { name: 'Свой период', exact: true }).click()
  const dates = page.locator('.an-portfolio input[type=date]')
  await dates.first().fill('2024-02-01')
  await dates.last().fill('2024-02-29')
  const portfolio = page.locator('.an-portfolio')
  assert.equal(await portfolio.getByRole('button', { name: 'Альфа' }).getAttribute('aria-pressed'), 'true')
  assert.equal(
    await portfolio.getByRole('button', { name: 'Все', exact: true }).getAttribute('aria-pressed'),
    'false',
  )
  assert.equal(await page.getByRole('button', { name: 'Собрать текст' }).isDisabled(), true)
  await dates.last().fill('2024-03-31')
  await dates.first().fill('2024-03-01')
  await click('Отчёт для руководителя')
  await click('Собрать текст')
  const solved = await area.inputValue()
  assert.ok(solved.includes('Добавил CSV'))
  assert.doesNotMatch(solved, /Задача Альфа|Задача Бета|Купить домен/)
  await portfolio.locator('summary').click()
  assert.match(await portfolio.locator('.an-source').innerText(), /31 января 2024[\s\S]*1 марта 2024/)
  await click('Закрыть')
  assert.deepEqual(errors, [])
  console.log('Analytics OK')
} finally {
  console.log('Console errors/warnings:', errors)
  await browser.close()
}
