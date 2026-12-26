// Native host adapter. Telegram Serverless still imports its own SDK in the cloud.
import { kv as storage } from './runtime-db.mjs'
import { hostedGigaChat } from './gigachat.mjs'
export { db, cache } from './runtime-db.mjs'

const giga = hostedGigaChat(process.env, process.argv.includes('--hosted'), storage)
// Only the server reads the key, from the environment. Never store it in a
// diary backup or use credentials imported from a different installation.
export const kv = {
  ...storage,
  async get(name, options) {
    return name === 'gigachat.config' ? giga.config : storage.get(name, options)
  },
}
export const fetch = giga.fetch
export class EndpointError extends Error {
  constructor(message, parameters) {
    super(message)
    this.type = 'ENDPOINT_ERROR'
    this.parameters = parameters
  }
}
export let api
export let tasks
export function bindRuntime(botApi, scheduler) {
  api = botApi
  tasks = scheduler
}
