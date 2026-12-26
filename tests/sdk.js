// Vitest-only implementation of the parts of the Telegram SDK used by DayByDone.
// Each test file gets its own in-memory database. No Bot API/network access.
import { Store } from '../scripts/sim/store.mjs'
import { vi } from 'vitest'
import { db, resetDb } from './sdk-db.js'
export { db }
export const kv = new Store()
export const cache = new Store()
export const tasks = { enqueue: vi.fn() }
export const api = new Proxy(
  {},
  {
    get(target, name) {
      if (typeof name !== 'string' || name === 'then') return undefined
      return (target[name] ??= vi.fn(async () =>
        name === 'getMe' ? { username: 'DayByDoneTestBot' } : true,
      ))
    },
  },
)
export class EndpointError extends Error {
  constructor(message, parameters) {
    super(message)
    this.description = message
    this.parameters = parameters
    this.type = 'ENDPOINT_ERROR'
  }
}
export const fetch = vi.fn(async () => {
  throw Error('Network is disabled for tests')
})
export function resetSdk() {
  vi.clearAllMocks()
  kv.values.clear()
  cache.values.clear()
  resetDb()
}
