import { beforeEach, it, expect } from 'vitest'
import { resetSdk, api, kv } from 'sdk'
import { publication } from '../server/public-pages.mjs'
import message from '../tgcloud/handlers/message.js'
import openDiary from '../tgcloud/endpoints/openDiary.js'
import deleteDiary from '../tgcloud/endpoints/deleteDiary.js'
import { loadUser, readUserIfPresent } from '../tgcloud/lib/repository.js'
const site = 'https://example.org'
const user = { id: 9001, first_name: 'Тест' }
const { policy } = publication(site)
const ctx = { initData: { user, policy } }
const accept = { terms: policy.revision, processing: policy.revision }
const receipt = 'enrollment:' + user.id
beforeEach(() => resetSdk())
it('документы доступны без подписи, не используют внешние скрипты, приватную конфигурацию и адрес разработчика по умолчанию', () => {
  const { pages } = publication(site, {
    DAYBYDONE_OFFSITE_PASSWORD: 'never-show',
    BOT_TOKEN: 'never-show',
    CLOUDRU_API_KEY: 'never-show',
  })
  expect([...pages.keys()]).toEqual(['/privacy', '/terms', '/consent'])
  for (const page of pages.values()) {
    expect(page).toContain('личный проект')
    expect(page).not.toMatch(/never-show|<script|<iframe|https:/)
  }
  const custom = publication(site, {
    DAYBYDONE_PUBLIC_AUTHOR: 'Team <script>',
    DAYBYDONE_PUBLIC_CONTACT: 'mail@example.org',
  })
  expect(custom.pages.get('/privacy')).toContain('Team &lt;script&gt;')
  expect(custom.policy.revision).not.toBe(policy.revision)
  expect(publication(site, { DAYBYDONE_OFFSITE: '1' }).pages.get('/privacy')).toContain('зашифрованные копии')
})
it('не создаёт профиль до двух подтверждений и не включает ИИ или оповещения вместе с ними', async () => {
  for (const partial of [
    undefined,
    {},
    { terms: policy.revision },
    { processing: policy.revision },
    { ...accept, terms: 'old' },
  ]) {
    expect(await openDiary({ accept: partial }, ctx)).toMatchObject({
      welcome: { revision: policy.revision },
    })
    expect(await readUserIfPresent(user.id)).toBeNull()
    expect(await kv.get(receipt)).toBeNull()
  }
  const state = await openDiary({ accept }, ctx)
  expect(state.data.profile).toMatchObject({ ai: false, notifications: false })
  expect(await kv.get(receipt)).toMatchObject({ ...accept, at: expect.any(String) })
  expect(await openDiary({ revision: state.revision }, ctx)).toMatchObject({ data: null })
  await deleteDiary({ confirm: 'DELETE', revision: state.revision }, ctx)
  expect(await kv.get(receipt)).toBeNull()
  expect((await openDiary({}, ctx)).welcome).toBeDefined()
  expect(await readUserIfPresent(user.id)).toBeNull()
})
it('режим только для существующих профилей сохраняет доступ владельца и запрещает новые дневники', async () => {
  const closed = { initData: { user, policy: publication(site, { DAYBYDONE_ACCESS: 'existing' }).policy } }
  expect((await openDiary({ accept }, closed)).welcome.existingOnly).toBe(true)
  expect(await readUserIfPresent(user.id)).toBeNull()
  const original = await loadUser(user)
  expect((await openDiary({}, closed)).revision).toBe(original.revision)
  expect(await kv.get(receipt)).toBeNull()
})
it('показывает документы в чате и не добавляет тексты без профиля', async () => {
  let id = 100
  const send = async (text) => {
    const input = { text, chat: { id: user.id, type: 'private' }, from: user }
    await message(input, { policy, update: { update_id: ++id, message: input } })
    return api.sendMessage.mock.calls.at(-1)[0].text
  }
  expect(await send('/start')).toContain('/privacy')
  for (const path of ['/privacy', '/terms', '/consent']) expect(await send(path)).toContain(site + path)
  expect(await send('Черновик до подтверждения')).toContain('создай дневник')
  expect(await readUserIfPresent(user.id)).toBeNull()
  await openDiary({ accept }, ctx)
  expect(await send('/help')).toContain('/terms')
  await send('Только этот текст')
  expect((await readUserIfPresent(user.id)).data.drafts.bot.text).toBe('Только этот текст')
})
