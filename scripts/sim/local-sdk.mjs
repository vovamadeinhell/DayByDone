// One isolated, ephemeral process. No Telegram tokens, external network, or disk writes.
import { AsyncLocalStorage } from 'node:async_hooks'
import { Store } from './store.mjs'
export { db } from '../../tests/sdk-db.js'

export const cache = new Store()
export const kv = new Store()
// The bot imports the task queue even for ordinary chat messages. Never
// acknowledge a scheduled reminder when no background worker is running.
export const tasks = {
  async enqueue() {
    throw Error('Background tasks are disabled in the simulator')
  },
}
export class EndpointError extends Error {
  constructor(description, parameters) {
    super(description)
    this.type = 'ENDPOINT_ERROR'
    this.parameters = parameters
  }
}
export async function fetch() {
  throw Error('Network is disabled in the simulator')
}
const outbox = new AsyncLocalStorage()
export async function collectReplies(fn) {
  const messages = []
  await outbox.run(messages, fn)
  return messages
}
export const api = {
  async getMe() {
    return { username: 'DayByDoneSimulatorBot' }
  },
  async answerCallbackQuery() {
    return true
  },
  async sendMessage({ text, reply_markup }) {
    const message = { text, buttons: reply_markup?.inline_keyboard ?? [] }
    outbox.getStore().push(message)
    return message
  },
}
