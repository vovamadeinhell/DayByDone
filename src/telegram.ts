import { z } from 'zod'
import { uid, type Data, type Tab, type Layer } from './model'
import { dataSchema } from './validation'
import { diffData } from '../tgcloud/lib/protocol.js'

export const botMode = import.meta.env.MODE === 'bot'
export const telegramMode = botMode || import.meta.env.MODE === 'telegram'
export type SyncState =
  'opening' | 'welcome' | 'ready' | 'saving' | 'conflict' | 'failed' | 'offline' | 'deleted'
interface TelegramApp {
  initData: string
  ready(): void
  expand(): void
  isVersionAtLeast: (version: string) => boolean
  BackButton: { show(): void; hide(): void; onClick(fn: () => void): void; offClick(fn: () => void): void }
  enableClosingConfirmation(): void
  disableClosingConfirmation(): void
  requestWriteAccess?(cb: (allowed: boolean) => void): void
  close(): void
  Serverless?: {
    call(
      name: string,
      input: object,
      cb: (error: { type?: string; parameters?: { code?: string } } | null, result: unknown) => void,
    ): void
  }
}
declare global {
  interface Window {
    Telegram?: { WebApp: TelegramApp }
  }
}
export const telegram = () => window.Telegram?.WebApp
// The launch fragment carries the same opaque, signed string as WebApp.initData.
// Never derive identity here. The server validates the complete string every time.
export function launchData() {
  const initData = telegram()?.initData
  if (initData || !botMode) return initData
  return new URLSearchParams(window.location.hash.slice(1)).get('tgWebAppData') ?? ''
}
async function postToBot(name: string, input: object) {
  const initData = launchData()
  if (!initData) throw Error('UNAUTHORIZED')
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 35000)
  try {
    const body = JSON.stringify({ initData, input })
    if (new TextEncoder().encode(body).byteLength > 2 * 1024 * 1024) throw Error('TOO_LARGE')
    const response = await fetch('/api/' + name, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      signal: controller.signal,
      body,
    })
    if (response.status === 401) throw Error('UNAUTHORIZED')
    const json = await response.json()
    if (!response.ok || json.error) throw Error(json.error?.code ?? 'UNAVAILABLE')
    // This query parameter selects a view only. No identity or data comes from it.
    if (name === 'openDiary' && json.result && !json.result.start) {
      json.result.start = new URLSearchParams(location.search).get('screen') ?? ''
    }
    return json.result
  } catch (error) {
    if (controller.signal.aborted) throw Error('TIMEOUT')
    throw error
  } finally {
    clearTimeout(timer)
  }
}
export function callEndpoint(name: string, input: object): Promise<unknown> {
  if (botMode) return postToBot(name, input)
  return new Promise<unknown>((resolve, reject) => {
    const app = telegram()
    if (!app?.initData || !app.Serverless) {
      reject(Error('UNAUTHORIZED'))
      return
    }
    const timeout = setTimeout(() => reject(Error('TIMEOUT')), 35000)
    try {
      app.Serverless.call(name, input, (error, result) => {
        clearTimeout(timeout)
        if (error) reject(Error(error.parameters?.code ?? error.type ?? 'UNAVAILABLE'))
        else resolve(result)
      })
    } catch {
      clearTimeout(timeout)
      reject(Error('UNAVAILABLE'))
    }
  })
}
export function navigateFromBot(start: string, data: Data): { tab: Tab; layers: Layer[] } {
  const tab: Tab = start === 'journal' || start === 'analytics' || start === 'journey' ? start : 'home'
  let layers: Layer[] = []
  const period = /^(week|wrapped)_(\d{4}-\d\d-\d\d)$/.exec(start)
  if (period && z.iso.date().safeParse(period[2]).success)
    layers = [{ panel: period[1] === 'week' ? 'week' : 'wrapped', id: period[2] }]
  else if (start === 'botdraft') layers = data.drafts.bot ? [{ panel: 'editor', id: 'draft:bot' }] : []
  else if (
    ['editor', 'wrapped', 'week', 'ideas', 'projects', 'questions', 'settings', 'recall'].includes(start)
  )
    layers = [{ panel: start as Layer['panel'] }]
  if (!start && !data.onboarded) layers = [{ panel: 'onboarding' }]
  return { tab, layers }
}

const revision = z.number().int().positive()
const opened = z.object({
  revision,
  data: dataSchema.nullable(),
  start: z.string(),
  aiAvailable: z.boolean(),
  aiProvider: z.enum(['sber', 'cloudru']).default('sber'),
})
const saved = z.object({ revision })
const registration = z.object({
  welcome: z.object({
    revision: z.string().min(1),
    existingOnly: z.boolean(),
    identity: z.string(),
    storage: z.string(),
  }),
})
export type Welcome = z.infer<typeof registration>['welcome']
export const snapshot = async (previous?: number, accepted?: string) =>
  z
    .union([registration, opened])
    .parse(
      await callEndpoint(
        'openDiary',
        accepted
          ? { accept: { terms: accepted, processing: accepted } }
          : previous
            ? { revision: previous }
            : {},
      ),
    )

// Serialize writes and retain the original request ID when retrying a lost response.
// A stale revision never silently overwrites a newer version on another device.
export class DiarySync {
  private base: Data
  private pending: Data
  private flight?: Promise<void>
  private sent?: { requestId: string; data: Data }
  private timer?: ReturnType<typeof setTimeout>
  private blocked = false
  revision: number
  constructor(
    initial: Data,
    rev: number,
    private status: (s: SyncState, hint?: string) => void,
  ) {
    this.base = this.pending = initial
    this.revision = rev
  }
  get dirty() {
    return this.base !== this.pending
  }
  schedule(next: Data, draftOnly: boolean) {
    this.pending = next
    if (this.blocked) return
    this.status('saving')
    clearTimeout(this.timer)
    this.timer = setTimeout(() => this.flush().catch(() => {}), draftOnly ? 750 : 25)
  }
  async flush() {
    clearTimeout(this.timer)
    if (this.flight) return this.flight
    if (!this.dirty) return
    this.blocked = false
    this.status('saving')
    this.flight = this.send()
      .catch((error) => {
        clearTimeout(this.timer)
        this.blocked = true
        if (['INVALID_INPUT', 'TOO_LARGE'].includes(error?.message)) {
          this.sent = undefined
          this.status('failed', describeError(error))
        } else this.status(error?.message === 'CONFLICT' ? 'conflict' : 'failed')
        throw error
      })
      .finally(() => {
        this.flight = undefined
      })
    return this.flight
  }
  private async send() {
    while (this.dirty) {
      const packet = this.sent ?? { requestId: uid(), data: this.pending }
      this.sent = packet
      const patch = diffData(this.base, packet.data)
      if (Object.keys(patch).length) {
        const response = await callEndpoint('saveDiary', {
          patch,
          revision: this.revision,
          requestId: packet.requestId,
          ...(packet.data.profile.ai &&
          (!this.base.profile.ai || packet.data.profile.aiProvider !== this.base.profile.aiProvider)
            ? { consent: packet.data.profile.aiProvider === 'cloudru' ? 'cloudru-v1' : 'gigachat-v1' }
            : {}),
        })
        this.revision = saved.parse(response).revision
      }
      this.sent = undefined
      this.base = packet.data
    }
    this.status('ready')
  }
  async erase() {
    await this.flush()
    z.object({ deleted: z.literal(true) }).parse(
      await callEndpoint('deleteDiary', { revision: this.revision, confirm: 'DELETE' }),
    )
    this.status('deleted')
  }
}

export function describeError(error: unknown) {
  const key = error instanceof Error ? error.message : ''
  const map: Record<string, string> = {
    UNAUTHORIZED: 'Для доступа заново открой приложение из чата с ботом.',
    AI_LIMIT: 'Лимит запросов к GigaChat на сегодня исчерпан.',
    AI_DISABLED: 'Разреши отправку данных в GigaChat в настройках.',
    AI_BUSY: 'GigaChat занят. Попробуй ещё раз через минуту.',
    AI_TIMEOUT: 'GigaChat не успел ответить.',
    RATE_LIMIT: 'Слишком много запросов. Подожди минуту.',
    AI_RESPONSE: 'Не удалось проверить ответ GigaChat.',
    AI_UNAVAILABLE: 'Сейчас GigaChat недоступен.',
    AI_REPLAY: 'Этот запрос уже был обработан.',
    TIMEOUT: 'Время ожидания истекло.',
    CONFLICT: 'Дневник изменился. Открой свежую версию.',
    TOO_LARGE: 'Слишком много данных для одной отправки. Сократи текст и повтори сохранение.',
    INVALID_INPUT: 'Проверь длину текста и заполненные поля.',
  }
  return map[key] ?? 'Не удалось получить ответ. Проверь соединение и попробуй позже.'
}
