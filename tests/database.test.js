import { afterEach, describe, expect, it, vi } from 'vitest'
import { chmodSync, mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { createDatabase } from '../server/database.mjs'

const files = []
const instances = []
function filename() {
  const folder = mkdtempSync(join(tmpdir(), 'daybydone-db-'))
  files.push(folder)
  return join(folder, 'private', 'diary.sqlite')
}
function open(file) {
  const connection = createDatabase(file)
  instances.push(connection)
  return connection
}
afterEach(() => {
  vi.useRealTimers()
  for (const db of instances.splice(0)) db.closeDb()
  for (const dir of files.splice(0)) rmSync(dir, { recursive: true, force: true })
})

// Use real Node module hooks in independent processes so the test exercises
// the production SQLite file with the real schema and repository.
const worker = async (file, source) => {
  const imports = `
   import {registerHooks} from 'node:module'
   const location=new URL('./server/runtime-db.mjs',import.meta.url).href
   registerHooks({resolve(id,context,next) {
     return ['sdk','sdk/db'].includes(id)?{url:location,shortCircuit:true}:next(id,context)
   }})
   const {db,kv,cache,closeDb}=await import('sdk')
   const {loadUser,saveUser,readUserIfPresent}=await import('./tgcloud/lib/repository.js')
   const user={id:504121,first_name:'Тест'}
  `
  const result = await promisify(execFile)(
    process.execPath,
    ['--input-type=module', '-e', imports + source + '\ncloseDb()'],
    {
      env: { DAYBYDONE_DB: file },
      timeout: 10000,
    },
  )
  return JSON.parse(result.stdout)
}
describe('Файловая база дневника', () => {
  it('запускает схему повторно и читает данные после завершения первого процесса', async () => {
    const file = filename()
    const revision = await worker(
      file,
      `
    const {data,revision}=await loadUser(user)
    data.plan=['Проверить макет']
    data.onboarded=true
    const result=await saveUser(user,data,revision)
    await kv.set('bot:update:17',true,{ttl:1800})
    await cache.set('saved:504121',result.revision,{ttl:600})
    console.log(JSON.stringify(result.revision))
  `,
    )
    const restored = await worker(
      file,
      `
   const saved=await readUserIfPresent(user.id)
   console.log(JSON.stringify({
    title:saved.data.plan[0],onboarded:saved.data.onboarded,revision:saved.revision,
    replay:await kv.get('bot:update:17'),saved:await cache.get('saved:504121')
   }))
  `,
    )
    expect(restored).toEqual({
      title: 'Проверить макет',
      onboarded: true,
      revision,
      replay: true,
      saved: revision,
    })
    const { db, resetDb } = open(file)
    expect(resetDb).toBeUndefined()
    expect(
      await db.get("SELECT count(*) AS n FROM sqlite_master WHERE type='table' AND name!='local_store'"),
    ).toMatchObject({ n: 16 })
    expect(await db.get('PRAGMA journal_mode')).toMatchObject({ journal_mode: 'wal' })
    expect(await db.get('PRAGMA busy_timeout')).toMatchObject({ timeout: 5000 })
    if (process.getuid) {
      expect(statSync(join(file, '..')).mode & 0o777).toBe(0o700)
      for (const path of [file, file + '-shm', file + '-wal']) expect(statSync(path).mode & 0o777).toBe(0o600)
    }
  })
  it('отклоняет неверные пути и не меняет права существующих общих файлов', async () => {
    expect(() => createDatabase('relative.sqlite')).toThrow('DAYBYDONE_DB')
    await expect(worker(':memory:', "console.log('null')")).rejects.toThrow('DAYBYDONE_DB')
    if (!process.getuid) return
    const file = filename()
    open(file).closeDb()
    chmodSync(file, 0o644)
    expect(() => createDatabase(file)).toThrow('0600')
    expect(statSync(file).mode & 0o777).toBe(0o644)
    chmodSync(join(file, '..'), 0o755)
    expect(() => createDatabase(file)).toThrow('0700')
    expect(statSync(join(file, '..')).mode & 0o777).toBe(0o755)
  })
  it('обновляет счётчики и блокировку атомарно из четырёх процессов', async () => {
    const file = filename()
    const { cache, kv } = open(file)
    const results = await Promise.all(
      Array.from({ length: 4 }, (_, id) =>
        worker(
          file,
          `
   const first=await kv.add('bot:update:42',true,{ttl:60})
   const lock=await kv.compareAndSwap('giga.lock',null,${id},{ttl:60})
   for(let i=0;i<20;i++)await cache.incr('rate:save:42',1,{ttl:60})
   console.log(JSON.stringify({first,lock}))
  `,
        ),
      ),
    )
    expect(results.filter((r) => r.first)).toHaveLength(1)
    expect(results.filter((r) => r.lock.ok)).toHaveLength(1)
    const owner = await kv.get('giga.lock')
    expect(results.every((r) => r.lock.value === owner)).toBe(true)
    expect(await cache.get('rate:save:42')).toBe(80)
  })
  it('разделяет KV и кеш, соблюдает TTL при инкременте и освобождает просроченные ключи', async () => {
    vi.useFakeTimers()
    const { kv, cache } = open(':memory:')
    await kv.set('session', { step: 1 }, { ttl: 2 })
    expect(await kv.replace('session', { step: 2 }, { ttl: 2 })).toBe(true)
    expect(await cache.incr('session', 1, { ttl: 1 })).toBe(1)
    vi.advanceTimersByTime(850)
    expect(await cache.incr('session', 2, { ttl: 60 })).toBe(3)
    expect(await cache.decr('session')).toBe(2)
    vi.advanceTimersByTime(150)
    expect(await cache.get('session')).toBeNull()
    expect(await cache.decr('session')).toBeNull()
    expect(await kv.getMany(['session', 'other'])).toEqual([{ step: 2 }, null])
    vi.advanceTimersByTime(1000)
    expect(await kv.replace('session', 'new')).toBe(false)
    expect(await kv.compareAndSwap('session', null, 'other')).toEqual({ ok: true, value: 'other' })
    expect(await kv.delete('session')).toBe(true)
    expect(await kv.delete('session')).toBe(false)
  })
  it('откатывает ошибочные операции и позволяет записать следующую', async () => {
    const { cache } = open(':memory:')
    await cache.set('marker', { v: 1 })
    await expect(cache.incr('marker')).rejects.toThrow('NOT_A_NUMBER')
    await expect(cache.set('marker', false, { ttl: 0 })).rejects.toThrow('INVALID_TTL')
    await expect(cache.set('marker', null)).rejects.toThrow('INVALID_VALUE')
    await expect(cache.set('bad key', true)).rejects.toThrow('INVALID_KEY')
    await expect(cache.set('marker', 'я'.repeat(33000))).rejects.toThrow('LIMIT_EXCEEDED')
    expect(await cache.compareAndSwap('marker', { v: 1 }, { v: 2 })).toEqual({ ok: true, value: { v: 2 } })
    expect(await cache.get('marker')).toEqual({ v: 2 })
  })
})
