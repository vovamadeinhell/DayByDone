// Explicit operator action only. Run a temporary task with the official CLI,
// without a public endpoint, shell command containing keys or project edits.
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { validConfig } from '../tgcloud/lib/gigaTransport.js'

const clear = process.argv.length === 3 && process.argv[2] === '--clear'
if (!clear && process.argv.length !== 2) throw Error('Допустимый параметр — --clear.')
const env = process.env
if (!env.TGCLOUD_TOKEN || env.NODE_TLS_REJECT_UNAUTHORIZED === '0')
  throw Error('Проверь TGCLOUD_TOKEN и настройки TLS.')
const provider = env.GIGACHAT_PROVIDER || 'sber'
if (
  !clear &&
  (!['sber', 'cloudru'].includes(provider) ||
    (provider === 'cloudru' && (env.GIGACHAT_AUTH_KEY || env.GIGACHAT_RELAY_URL)) ||
    (provider === 'sber' && (env.CLOUDRU_API_KEY || env.CLOUDRU_MODEL)))
)
  throw Error('Выбери одного поставщика GigaChat.')
const config = clear
  ? null
  : {
      version: randomUUID(),
      dailyLimit: Number(env.GIGACHAT_DAILY_LIMIT || 20),
      provider,
      ...(provider === 'cloudru'
        ? { apiKey: env.CLOUDRU_API_KEY, model: env.CLOUDRU_MODEL }
        : env.GIGACHAT_RELAY_URL
          ? { relay: env.GIGACHAT_RELAY_URL, token: env.GIGACHAT_RELAY_TOKEN }
          : { key: env.GIGACHAT_AUTH_KEY, scope: env.GIGACHAT_SCOPE || 'GIGACHAT_API_PERS' }),
    }
if (config && !validConfig(config)) throw Error('Проверь настройки GigaChat. См. docs/GIGACHAT.md.')
const work = await mkdtemp(join(tmpdir(), 'daybydone-config-'))
try {
  await mkdir(join(work, '.tgcloud'))
  await mkdir(join(work, 'tgcloud', 'tasks'), { recursive: true })
  // No credentials inside the temporary directory, even if interrupted.
  await writeFile(
    join(work, 'tgcloud', 'tasks', 'configure.js'),
    `
 import {kv,cache} from 'sdk'
 export default async function(input,ctx){
  const prev=await kv.get('gigachat.config',{consistent:true})
  if(ctx.task.clear===true)await kv.delete('gigachat.config')
  else if(ctx.task.config)await kv.set('gigachat.config',ctx.task.config)
  else throw Error('No configuration')
  if(prev?.version)await cache.delete('giga.token.'+prev.version)
  await cache.delete('giga.backoff')
  return true
 }`,
  )
  // The CLI prints [args]. Pass no arguments and construct --ctx in memory
  // from a private pipe, not the operating system's command line.
  const cli = new URL('../node_modules/@tgcloud/cli/bin/tgcloud.js', import.meta.url)
  const bootstrap = `
 import {readFileSync} from 'node:fs'
 process.argv=[process.execPath, 'tgcloud','run','tasks/configure','{}','--ctx',readFileSync(0,'utf8')]
 await import(${JSON.stringify(cli.href)})`
  const run = spawnSync(process.execPath, ['--input-type=module', '-e', bootstrap], {
    cwd: work,
    env: { PATH: env.PATH, HOME: work, TGCLOUD_TOKEN: env.TGCLOUD_TOKEN },
    input: JSON.stringify({ task: { config, clear } }),
    stdio: ['pipe', 'ignore', 'ignore'],
    timeout: 60000,
  })
  if (run.status !== 0) throw Error('Операция не подтверждена. Проверь сеть, токен и версию tgcloud CLI.')
  console.log(clear ? 'Конфигурация GigaChat удалена.' : 'Конфигурация GigaChat сохранена.')
} finally {
  await rm(work, { recursive: true, force: true })
}
