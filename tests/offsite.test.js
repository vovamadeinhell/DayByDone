import { describe, it, vi, expect, beforeEach, afterEach } from 'vitest'
import { db, resetSdk } from 'sdk'
import { randomBytes } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  truncateSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { loadUser, saveUser } from '../tgcloud/lib/repository.js'
import { emptyEntry } from '../src/model'
import { restoreOffsite, uploadOffsite } from '../server/offsite.mjs'

const fixture = 'auto-2026-12-26T16-00-00-000Z.sqlite'
let home, source, target, env, request, stored
beforeEach(async () => {
  resetSdk()
  home = mkdtempSync(join(tmpdir(), 'daybydone-mock-dav-'))
  source = join(home, fixture)
  target = join(home, 'restored.sqlite')
  const user = { id: 9001, first_name: 'Пример' }
  const { data, revision } = await loadUser(user)
  const note = { ...emptyEntry('2026-12-26'), text: 'Пробная запись' }
  await saveUser(user, { ...data, entries: [note] }, revision, data)
  await db.run('VACUUM INTO :file', { ':file': source })
  chmodSync(source, 0o600)
  env = {
    DAYBYDONE_OFFSITE: '1',
    DAYBYDONE_OFFSITE_URL: 'https://storage.invalid/private',
    DAYBYDONE_OFFSITE_USER: 'test',
    DAYBYDONE_OFFSITE_PASSWORD: 'synthetic-only',
    DAYBYDONE_OFFSITE_KEY: randomBytes(32).toString('base64'),
  }
  stored = new Map()
  request = vi.fn(async (url, options) => {
    if (options.method === 'GET')
      return stored.has(url) ? new Response(stored.get(url)) : new Response(null, { status: 404 })
    if (options.method === 'PUT') {
      if (stored.has(url)) return new Response(null, { status: 412 })
      stored.set(url, Buffer.from(options.body))
      return new Response(null, { status: 201 })
    }
    throw Error('Unexpected network method')
  })
})
afterEach(() => rmSync(home, { recursive: true, force: true }))

describe('Независимое хранение копий без внешней сети', () => {
  it('без явного включения не читает файл и не обращается к сети', async () => {
    await expect(uploadOffsite('missing', {}, request)).resolves.toBeNull()
    await expect(uploadOffsite('missing', { ...env, DAYBYDONE_OFFSITE: '0' }, request)).resolves.toBeNull()
    expect(request).not.toHaveBeenCalled()
  })
  it('останавливается до передачи при ошибках настройки, формата и прав', async () => {
    for (const url of [
      'http://storage.invalid',
      'https://user:password@storage.invalid',
      'https://storage.invalid/?params',
      'file:///no',
    ]) {
      await expect(uploadOffsite(source, { ...env, DAYBYDONE_OFFSITE_URL: url }, request)).rejects.toThrow(
        'OFFSITE_CONFIG',
      )
    }
    await expect(uploadOffsite(source, { ...env, DAYBYDONE_OFFSITE_KEY: 'wrong' }, request)).rejects.toThrow(
      'OFFSITE_CONFIG',
    )
    await expect(uploadOffsite(join(home, 'bot-123.sqlite'), env, request)).rejects.toThrow('OFFSITE_FAILED')
    chmodSync(source, 0o644)
    await expect(uploadOffsite(source, env, request)).rejects.toThrow('OFFSITE_FAILED')
    writeFileSync(source, 'wrong')
    chmodSync(source, 0o600)
    await expect(uploadOffsite(source, env, request)).rejects.toThrow('OFFSITE_FAILED')
    expect(request).not.toHaveBeenCalled()
  })
  it('проверяет прочитанную копию, повторяет без перезаписи и восстанавливает 1 из 1 записей', async () => {
    const result = await uploadOffsite(source, env, request)
    const [url, packet] = [...stored.entries()][0]
    expect(url).toBe('https://storage.invalid/private/' + result.name)
    expect(packet.includes(Buffer.from('Пробная запись'))).toBe(false)
    expect(packet.includes(Buffer.from('SQLite format'))).toBe(false)
    expect(await uploadOffsite(source, env, request)).toEqual(result)
    expect(request.mock.calls.map(([, o]) => o.method)).toEqual(['GET', 'PUT', 'GET', 'GET'])
    expect(request.mock.calls.every(([, o]) => o.redirect === 'error' && o.cache === 'no-store')).toBe(true)
    expect(request.mock.calls[1][1].headers['If-None-Match']).toBe('*')
    const encrypted = join(home, result.name)
    writeFileSync(encrypted, packet)
    const cli = spawnSync(process.execPath, ['scripts/restore-offsite.mjs', encrypted, target], {
      env: { DAYBYDONE_OFFSITE_KEY: env.DAYBYDONE_OFFSITE_KEY },
      encoding: 'utf8',
    })
    expect(cli.status).toBe(0)
    expect(cli.stdout).toContain('Профилей — 1, записей — 1')
    expect(statSync(target).mode & 0o777).toBe(0o600)
    expect(readFileSync(source).equals(readFileSync(target))).toBe(true)
    expect(() => restoreOffsite(encrypted, target, env)).toThrow('EXISTS')
  })
  it('отклоняет перенаправление и скрывает источник ошибок', async () => {
    request.mockResolvedValueOnce(Response.redirect('https://other.invalid/'))
    await expect(uploadOffsite(source, env, request)).rejects.toThrow(/^OFFSITE_FAILED$/)
    expect(request).toHaveBeenCalledTimes(1)
    request.mockRejectedValueOnce(Error(env.DAYBYDONE_OFFSITE_PASSWORD))
    await expect(uploadOffsite(source, env, request)).rejects.toThrow(/^OFFSITE_FAILED$/)
  })
  it('контролирует размер локального файла и ответа хранилища', async () => {
    const size = statSync(source).size
    request.mockResolvedValueOnce(new Response(Buffer.alloc(size + 33)))
    await expect(uploadOffsite(source, env, request)).rejects.toThrow('OFFSITE_FAILED')
    truncateSync(source, 16 * 1024 * 1024 + 1)
    await expect(uploadOffsite(source, env, request)).rejects.toThrow('OFFSITE_FAILED')
    expect(request).toHaveBeenCalledTimes(1)
  })
  it('не подтверждает повреждённый ответ и не перезаписывает прежнюю копию', async () => {
    const first = await uploadOffsite(source, env, request)
    const [originalUrl, originalPacket] = [...stored.entries()][0]
    const other = join(home, fixture.replace('26T16', '27T16'))
    writeFileSync(other, readFileSync(source), { mode: 0o600 })
    request.mockImplementationOnce(async () => new Response(null, { status: 404 }))
    request.mockImplementationOnce(async (url, options) => {
      const damaged = Buffer.from(options.body)
      damaged[100] ^= 0xff
      stored.set(url, damaged)
      return new Response(null, { status: 201 })
    })
    await expect(uploadOffsite(other, env, request)).rejects.toThrow('OFFSITE_FAILED')
    await expect(uploadOffsite(other, env, request)).rejects.toThrow('OFFSITE_FAILED')
    const altered = [...stored.values()][1]
    expect(altered.subarray(4, 16).equals(originalPacket.subarray(4, 16))).toBe(false)
    expect(stored.get(originalUrl).equals(originalPacket)).toBe(true)
    expect(await uploadOffsite(source, env, request)).toEqual(first)
    expect(request.mock.calls.filter(([, o]) => o.method === 'PUT')).toHaveLength(2)
  })
  it('не оставляет файла при неверном ключе или повреждении и не затирает файлы SQLite', async () => {
    const { name } = await uploadOffsite(source, env, request)
    const encrypted = join(home, name)
    const packet = [...stored.values()][0]
    writeFileSync(encrypted, packet)
    expect(() =>
      restoreOffsite(encrypted, target, { DAYBYDONE_OFFSITE_KEY: randomBytes(32).toString('base64') }),
    ).toThrow()
    packet[packet.length - 1] ^= 1
    writeFileSync(encrypted, packet)
    expect(() => restoreOffsite(encrypted, target, env)).toThrow()
    expect(readdirSync(home).sort()).toEqual([fixture, name].sort())
    writeFileSync(target + '-wal', 'сохранить')
    expect(() => restoreOffsite(encrypted, target, env)).toThrow('EXISTS')
    expect(existsSync(target)).toBe(false)
  })
})
