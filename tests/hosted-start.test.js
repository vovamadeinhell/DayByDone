// Run the actual startup sequence against a fake process, clock and transports.
// No sockets, Telegram credentials, files or SQLite connections are opened.
import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const fake = vi.hoisted(() => ({
  api: {
    getMe: vi.fn(),
    getWebhookInfo: vi.fn(),
    getChatMenuButton: vi.fn(),
    setChatMenuButton: vi.fn(),
  },
  runtime: {
    db: { get: vi.fn() },
    startReminders: vi.fn(),
    resumeInterruptedWrites: vi.fn(),
    close: vi.fn(),
  },
  poll: vi.fn(),
  check: vi.fn(),
  tunnel: vi.fn(),
  web: vi.fn(),
  load: vi.fn(),
  provision: vi.fn(),
}))

vi.mock('node:fs', () => ({ readFileSync: () => 'test html' }))
vi.mock('node:timers/promises', () => ({
  setTimeout: (ms, value, { signal }) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(resolve, ms, value)
      signal.addEventListener(
        'abort',
        () => {
          clearTimeout(timer)
          reject(signal.reason)
        },
        { once: true },
      )
    }),
}))
vi.mock('../server/paths.mjs', () => ({
  directory: '/test',
  getToken: () => '123:test',
  ensurePrivateDirectory: vi.fn(),
}))
vi.mock('../server/hosting.mjs', () => ({
  hostedOrigin: (url) => url,
  provisionDiary: fake.provision,
  containerPort: () => 3000,
}))
vi.mock('../server/backup.mjs', () => ({ scheduleBackups: () => ({ stop() {} }) }))
vi.mock('../server/offsite.mjs', () => ({ uploadOffsite: vi.fn() }))
vi.mock('../server/public-pages.mjs', () => ({ publication: (site) => ({ policy: { site } }) }))
vi.mock('../server/bot-api.mjs', () => ({ createBotApi: () => fake.api, poll: fake.poll }))
vi.mock('../server/runtime.mjs', () => ({ loadRuntime: fake.load }))
vi.mock('../server/web.mjs', () => ({ createWebServer: fake.web }))
vi.mock('../server/tunnel.mjs', () => ({
  checkPublicSite: fake.check,
  quickTunnel: fake.tunnel,
  localhostTunnel: fake.tunnel,
  isTunnelUrl: () => false,
}))

const site = 'https://example.org'
const menu = { type: 'web_app', text: 'Дневник', web_app: { url: site + '/' } }
const error = (code) => Object.assign(Error('TELEGRAM_API_ERROR'), { code })
const { api, runtime, poll, check } = fake
let signals
async function boot() {
  await import('../server/main.mjs')
  await vi.advanceTimersByTimeAsync(0)
}
beforeEach(() => {
  vi.resetModules()
  vi.resetAllMocks()
  vi.useFakeTimers()
  signals = new EventEmitter()
  const env = {
    DAYBYDONE_BOT_USERNAME: 'DemoDiaryBot',
    DAYBYDONE_DATA_DIR: '/test',
    DAYBYDONE_CONTAINER: '1',
    DAYBYDONE_PUBLIC_URL: site,
  }
  vi.stubGlobal(
    'process',
    Object.create(process, {
      env: { value: env },
      argv: { value: ['node', 'test', '--hosted'] },
      umask: { value: vi.fn() },
      once: { value: signals.once.bind(signals) },
      exitCode: { value: 0, writable: true },
    }),
  )
  for (const key of ['log', 'warn', 'error']) vi.spyOn(console, key).mockImplementation(() => {})
  api.getMe.mockResolvedValue({ is_bot: true, id: 123, username: 'DemoDiaryBot' })
  api.getWebhookInfo.mockResolvedValue({ url: '' })
  api.getChatMenuButton.mockResolvedValue(menu)
  api.setChatMenuButton.mockResolvedValue(true)
  fake.load.mockResolvedValue(runtime)
  runtime.db.get.mockResolvedValue({ quick_check: 'ok' })
  fake.web.mockImplementation(() => {
    const server = new EventEmitter()
    server.address = () => ({ port: 5180 })
    server.listen = () => setTimeout(() => server.emit('listening'), 0)
    return server
  })
  poll.mockImplementation(
    ({ signal }) => new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true })),
  )
})
afterEach(async () => {
  signals.emit('SIGTERM')
  await vi.advanceTimersByTimeAsync(0)
  vi.unstubAllGlobals()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('Старт на Bothost', () => {
  it('запускает чат и таймер отдельно, публикует ссылку после HTTPS и восстанавливает меню', async () => {
    const probe = Promise.withResolvers()
    check.mockReturnValueOnce(probe.promise).mockResolvedValueOnce(undefined)
    api.getChatMenuButton.mockRejectedValueOnce(error(503)).mockResolvedValueOnce({ type: 'commands' })
    await boot()
    const chat = fake.load.mock.calls[0][0]
    expect(chat.policy.site).toBe(site)
    expect(fake.web.mock.calls[0][0].origin()).toBe(site)
    expect(chat.origin()).toBe('')
    expect(check).toHaveBeenCalledWith(site, 'test html', expect.any(AbortSignal))
    expect(poll).toHaveBeenCalledTimes(1)
    expect(runtime.startReminders).toHaveBeenCalledTimes(1)
    probe.reject(Error('TUNNEL_UNREACHABLE'))
    await vi.advanceTimersByTimeAsync(29000)
    expect(api.getChatMenuButton).not.toHaveBeenCalled()
    expect(chat.origin()).toBe('')
    await vi.advanceTimersByTimeAsync(1000)
    expect(chat.origin()).toBe(site)
    expect(api.setChatMenuButton).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(31000)
    expect(api.setChatMenuButton).toHaveBeenCalledWith(
      { menu_button: JSON.stringify(menu) },
      expect.any(AbortSignal),
    )
    expect(check).toHaveBeenCalledTimes(2)
    expect(api.setChatMenuButton).toHaveBeenCalledTimes(1)
    expect(poll).toHaveBeenCalledTimes(1)
    expect(runtime.startReminders).toHaveBeenCalledTimes(1)
    expect(process.exitCode).toBe(0)
  })
  it('не публикует ссылку, если проверка завершилась после остановки', async () => {
    const probe = Promise.withResolvers()
    check.mockReturnValueOnce(probe.promise)
    await boot()
    signals.emit('SIGTERM')
    probe.resolve()
    await vi.advanceTimersByTimeAsync(61000)
    expect(fake.load.mock.calls[0][0].origin()).toBe('')
    expect(api.getChatMenuButton).not.toHaveBeenCalled()
    expect(runtime.close).toHaveBeenCalledTimes(1)
  })
  it('отменяет повтор проверки во время ожидания', async () => {
    check.mockRejectedValue(Error('TUNNEL_UNREACHABLE'))
    await boot()
    signals.emit('SIGTERM')
    await vi.advanceTimersByTimeAsync(61000)
    expect(check).toHaveBeenCalledTimes(1)
    expect(process.exitCode).toBe(0)
  })
  it('повторяет только временно недоступную проверку Telegram до запуска чата', async () => {
    api.getMe.mockRejectedValueOnce(error(503))
    api.getWebhookInfo.mockRejectedValueOnce(error(503))
    await boot()
    await vi.advanceTimersByTimeAsync(1900)
    expect(fake.load).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(101)
    expect(api.getMe).toHaveBeenCalledTimes(2)
    expect(api.getWebhookInfo).toHaveBeenCalledTimes(2)
    expect(poll).toHaveBeenCalledTimes(1)
    expect(api.setChatMenuButton).not.toHaveBeenCalled()
  })
  it.each([
    [401, 1],
    [403, 1],
    [409, 1],
    [503, 4],
  ])('останавливается при постоянной ошибке Telegram %i', async (code, attempts) => {
    api.getMe.mockRejectedValue(error(code))
    await boot()
    await vi.advanceTimersByTimeAsync(20000)
    expect(api.getMe).toHaveBeenCalledTimes(attempts)
    expect(fake.provision).not.toHaveBeenCalled()
    expect(poll).not.toHaveBeenCalled()
    expect(process.exitCode).toBe(1)
  })
  it('отказывается запускаться с активным вебхуком', async () => {
    api.getWebhookInfo.mockResolvedValue({ url: site })
    await boot()
    expect(poll).not.toHaveBeenCalled()
    expect(fake.provision).not.toHaveBeenCalled()
    expect(process.exitCode).toBe(1)
  })
  it('не публикует меню и прекращает работу при повреждённой сборке', async () => {
    check.mockRejectedValue(Error('BUILD'))
    await boot()
    expect(api.getChatMenuButton).not.toHaveBeenCalled()
    expect(runtime.close).toHaveBeenCalledTimes(1)
    expect(process.exitCode).toBe(1)
  })
  it('для временного туннеля сохраняет обязательную проверку до запуска чата', async () => {
    process.argv.pop()
    const stop = vi.fn()
    fake.tunnel.mockReturnValue({ address: Promise.resolve(site), stop })
    check.mockRejectedValue(Error('TUNNEL_UNREACHABLE'))
    await boot()
    expect(poll).not.toHaveBeenCalled()
    expect(runtime.startReminders).not.toHaveBeenCalled()
    expect(api.getChatMenuButton).not.toHaveBeenCalled()
    expect(stop).toHaveBeenCalledTimes(1)
    expect(process.exitCode).toBe(1)
  })
})
