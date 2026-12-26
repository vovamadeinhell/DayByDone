import { expect, it, vi } from 'vitest'
import { available } from '../scripts/check-availability.mjs'

const origin = 'https://diary.example.org'
it('проверяет только HTTPS /health без токенов и перехода по перенаправлениям', async () => {
  const request = vi.fn(async () => Response.json({ ok: true }))
  expect(await available(origin + '/', request)).toBe(true)
  expect(request).toHaveBeenCalledWith(origin + '/health', {
    redirect: 'error',
    cache: 'no-store',
    credentials: 'omit',
    signal: expect.any(AbortSignal),
  })
  for (const invalid of [
    'http://diary.example.org',
    'https://name:secret@example.org',
    origin + '/other',
    origin + '?key=1',
    origin + '#tag',
    undefined,
  ])
    await expect(available(invalid, request)).rejects.toThrow()
  expect(request).toHaveBeenCalledTimes(1)
})
it('не принимает страницу заглушки, недоступный сервер и неверный статус за работающее приложение', async () => {
  for (const reply of [
    new Response('<html>OK</html>'),
    Response.json({ ok: true }, { status: 503 }),
    Response.json({ ok: false }),
    Response.json({ ok: 'true' }),
    new Response('?', { headers: { 'content-type': 'application/json' } }),
  ])
    expect(await available(origin, async () => reply)).toBe(false)
  expect(
    await available(origin, async () => {
      throw Error('network')
    }),
  ).toBe(false)
})
