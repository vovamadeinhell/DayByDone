import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
await mkdir('output/playwright', { recursive: true })
const url = process.env.DAYBYDONE_URL || 'http://localhost:5173/'
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined })
try {
  const page = await browser.newPage({
    viewport: { width: 375, height: 812 },
    reducedMotion: 'reduce',
    locale: 'ru-RU',
  })
  page.setDefaultTimeout(3000)
  const errors = []
  page.on('console', (m) => {
    if (['error'].includes(m.type())) errors.push(m.text())
  })
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(url)
  await page.waitForLoadState('networkidle')

  const check = async (name) => {
    await page.waitForTimeout(200)
    const over = await page.evaluate(() =>
      [...document.querySelectorAll('body,.sheet-body,.jd-details,.jd-editor,.jd-feed,.jd-footer')]
        .map((e) => [e.className, e.scrollWidth, e.clientWidth])
        .filter(([k, w, c]) => w > c + 1),
    )
    assert.deepEqual(over, [], name)
    await page.screenshot({ path: 'output/playwright/journal-' + name + '.png' })
  }
  const dialog = page.locator('dialog[open]').last()
  const click = (label, scope = dialog) => scope.getByRole('button', { name: label, exact: true }).click()
  const close = () => click('Закрыть')
  const textArea = dialog.locator('.jd-main-text')
  const state = () =>
    page.evaluate(() =>
      navigator.locks.request('daybydone.v1.write', () =>
        JSON.parse(localStorage.getItem('daybydone.v1.demo')),
      ),
    )
  const tab = () => page.getByRole('button', { name: 'Дневник', exact: true }).click()
  const skip = page.getByText('Пропустить', { exact: true })
  if (await skip.isVisible()) await skip.click()
  await tab()
  await page.locator('.jd-preview').first().waitFor()
  for (const [width, height] of [
    [320, 568],
    [375, 812],
    [390, 844],
    [430, 932],
    [1240, 900],
  ]) {
    await page.setViewportSize({ width, height })
    await check(width)
    await click('Календарь', page)
    await check(width + 'calendar')
    await click('Список', page)
  }
  await page.setViewportSize({ width: 320, height: 568 })
  await click('Фильтры', page)
  await check('filters')
  await click('Избранное', page)
  assert((await page.locator('.jd-preview').count()) > 0)
  await click('Сбросить фильтры', page)
  await click('Фильтры', page)
  await page.locator('.jd-day .icon-btn').first().click()
  await textArea.waitFor()
  await check('edit')
  await textArea.fill(
    'Сделал отчёт. Впервые представил доклад на конференции. Не успел протестировать ссылку. Завтра проверю её.',
  )
  await click('Навыки, время, настроение и ссылки')
  await dialog.getByLabel('Ссылки на результат').fill('bad')
  await click('Сохранить без AI')
  assert.match(await dialog.getByRole('alert').innerText(), /Ссылка/)
  await close()
  await page.reload()
  await tab()
  await page.locator('.jd-draft').first().click()
  assert.match(await textArea.inputValue(), /Сделал отчёт/)
  await dialog.getByLabel('Ссылки на результат').fill('https://example.test/demo')
  await dialog.getByPlaceholder('Выбрать или создать').fill('Отчёт' + 'ы'.repeat(140))
  await dialog.getByPlaceholder('Перечисли через запятую').fill('Выступления,Риторика')
  await click('Разобрать с AI')
  await check('review')
  await dialog.locator('.jd-edit-line textarea').first().fill('Сделал отчёт за год')
  await dialog.locator('input[type=checkbox]').check()
  await click('Подтвердить и сохранить')
  await check('day')
  assert.equal(
    (await state()).entries.find((e) => e.text.startsWith('Сделал отчёт')).tasks[0],
    'Сделал отчёт за год',
  )
  await close()
  await page.getByPlaceholder('Поиск по дневнику').fill('Сделал отчёт')
  await check('search')
  await page.locator('.jd-preview>button').first().click()
  await check('details')
  await click('Выделить достижение')
  await click('Добавить достижение')
  await dialog.getByRole('button', { name: 'Закрепить достижение' }).last().click()
  await click('В избранное')
  await click('Редактировать')
  await textArea.fill('Новый текст для проверки')
  await click('Проверить итоги')
  await click('Подтвердить и сохранить')
  await dialog.getByText('Новый текст для проверки', { exact: true }).first().waitFor()
  assert.match(await dialog.innerText(), /Новый текст для проверки/)
  page.once('dialog', (d) => d.accept())
  await click('Удалить запись')
  assert.equal(
    (await state()).entries.some((e) => e.text.startsWith('Новый текст для проверки')),
    false,
  )
  if (await page.locator('.jd-reset').isVisible()) await click('Сбросить фильтры', page)
  await page.locator('.jd-day .icon-btn').first().click()
  await click('Помоги вспомнить')
  await check('recall')
  await dialog.locator('textarea').fill('Читал')
  await click('Далее')
  await dialog.locator('textarea').fill('Написал заметку')
  await click('Далее')
  await click('Пропустить')
  await click('Назад')
  await click('Завершить')
  assert.equal(await textArea.inputValue(), 'Читал\nНаписал заметку')
  await click('Проверить итоги')
  await click('Подтвердить и сохранить')
  assert((await state()).entries.some((e) => e.tasks.includes('Написал заметку')))
  await page.setViewportSize({ width: 390, height: 844 })
  await page.locator('.new-action').click()
  await check('compose')
  await textArea.fill('Провёл встречу и отдохнул.')
  await click('Сохранить без AI')
  await click('Главная', page)
  await page.locator('.new-action').click()
  await textArea.fill('Опубликовал QA-проект.')
  await click('Разобрать с AI')
  assert.match(await dialog.getByLabel('Достижения 1', { exact: true }).inputValue(), /QA-проект/)
  await dialog.getByLabel('Выполненные задачи 1', { exact: true }).fill('Собственный пункт QA')
  await click('К тексту')
  await textArea.fill('Изучил TypeScript для проверки.')
  await click('Разобрать с AI')
  assert.equal(await dialog.getByLabel('Достижения 1', { exact: true }).count(), 0)
  await click('Подтвердить и сохранить')
  await dialog.waitFor({ state: 'hidden' })
  await page.reload()
  const reviewed = (await state()).entries.find((e) => e.text === 'Изучил TypeScript для проверки.')
  assert.deepEqual(reviewed.achievements, [])
  assert.deepEqual(reviewed.tasks, ['Собственный пункт QA'])
  assert.ok(reviewed.skills.includes('TypeScript'))
  await click('Добавить достижение', page)
  await dialog.locator('textarea').first().fill('Первое достижение')
  await check('add-award')
  await click('Сохранить достижение')
  assert((await state()).entries.some((e) => e.achievements.includes('Первое достижение')))
  await page.evaluate(() => localStorage.setItem('daybydone.v1.theme', 'light'))
  await page.reload()
  await tab()
  await page.locator('.jd-preview').first().waitFor()
  await check('light')
  await page.locator('.new-action').click()
  await check('light-edit')
  assert.deepEqual(errors, [])
  console.log('Journal OK')
} finally {
  await browser.close()
}
