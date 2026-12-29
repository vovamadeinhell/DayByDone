import assert from 'node:assert/strict'
import { chromium, webkit } from 'playwright'

const url = process.env.DAYBYDONE_URL || 'http://localhost:5173/'
const click = (p, name) => p.getByRole('button', { name, exact: true }).last().click()
const editor = (p) => p.locator('.jd-main-text')
async function save(p) {
  await click(p, 'Сохранить без AI')
  await editor(p).waitFor({ state: 'hidden' })
}

async function check(browser, mode) {
  const ctx = await browser.newContext({ reducedMotion: 'reduce', locale: 'ru-RU' })
  ctx.setDefaultTimeout(6500)
  const errors = []
  const pages = await Promise.all([ctx.newPage(), ctx.newPage()])
  const [a, b] = pages
  const key = 'daybydone.v1.' + mode
  const read = () => a.evaluate((key) => JSON.parse(localStorage.getItem(key)), key)
  const both = (fn) => Promise.all(pages.map(fn))
  try {
    for (const p of pages) p.on('pageerror', (e) => errors.push(e.message))
    await a.goto(url)
    if (mode === 'personal') {
      await click(a, 'Настройки')
      await click(a, 'Начать с пустого дневника')
      await click(a.locator('dialog[open]'), 'Пропустить')
      await a.locator('dialog[open]').waitFor({ state: 'hidden' })
    }
    await b.goto(url)
    // Keep B's form open so it really has the old revision, even with storage events.
    await both((p) => click(p, 'Добавить запись'))
    await editor(a).fill('Запись первой вкладки')
    await save(a)
    await editor(b).fill('Черновик второй вкладки')
    await b.locator('.jd-saved').waitFor()
    await a.reload()
    await a.locator('.home').waitFor()
    const data = await read()
    assert.equal(data.entries.filter((e) => e.text === 'Запись первой вкладки').length, 1)
    assert.equal(data.drafts.new.text, 'Черновик второй вкладки')
    await save(b)
    await both(async (p) => {
      await p.reload()
      await click(p, 'Дневник')
      await p.getByText('Запись первой вкладки', { exact: true }).first().click()
      await click(p, 'Редактировать')
    })
    await editor(a).fill('Новая редакция A')
    await click(a, 'Сохранить изменения')
    await editor(a).waitFor({ state: 'hidden' })
    await editor(b).fill('Конфликтующая правка B')
    await b
      .locator('dialog[open]')
      .last()
      .getByText(/изменился в другой вкладке/)
      .waitFor()
    await click(b, 'Сохранить изменения')
    await b.getByRole('button', { name: 'Сохранить изменения', exact: true }).waitFor()
    assert.equal(await editor(b).inputValue(), 'Конфликтующая правка B')
    const edited = await read()
    assert.equal(edited.entries.find((e) => e.id === data.entries[0].id).text, 'Новая редакция A')
    assert.deepEqual(edited.drafts, {})

    // Independent new entries must both survive concurrent submit from the same snapshot.
    await both((p) => p.reload())
    await both((p) => click(p, 'Добавить запись'))
    await both((p, i) => editor(p).fill('Параллельная запись ' + i))
    await both(save)
    await a.reload()
    await a.locator('.home').waitFor()
    const final = await read()
    for (const text of [
      'Новая редакция A',
      'Черновик второй вкладки',
      'Параллельная запись 0',
      'Параллельная запись 1',
    ])
      assert.equal(final.entries.filter((e) => e.text === text).length, 1, text)
    assert.deepEqual(final.drafts, {})
    // An editor open before a reset must not write its old contents back.
    await click(b, 'Добавить запись')
    await editor(b).waitFor()
    await click(a, 'Настройки')
    a.once('dialog', (dialog) => dialog.accept())
    await click(a, mode === 'demo' ? 'Сбросить демонстрационные данные' : 'Удалить личные данные')
    await a.waitForFunction(
      ([key, generation]) => JSON.parse(localStorage.getItem(key))._generation !== generation,
      [key, final._generation],
    )
    await editor(b).fill('Устаревший текст')
    await b.getByText(/Изменения черновика не сохранены/).waitFor()
    const reset = await read()
    assert.deepEqual(reset.drafts, {})
    assert.equal(reset.entries.length, mode === 'demo' ? data.entries.length - 1 : 0)
    assert.deepEqual(errors, [])
    console.log('Two tabs OK ·', browser.browserType().name(), mode)
  } finally {
    await ctx.close()
  }
}

for (const engine of process.env.DAYBYDONE_WEBKIT ? [chromium, webkit] : [chromium]) {
  const browser = await engine.launch({
    executablePath: engine === chromium ? process.env.CHROMIUM_PATH || undefined : undefined,
  })
  try {
    for (const mode of ['demo', 'personal']) await check(browser, mode)
  } finally {
    await browser.close()
  }
}
