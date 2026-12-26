import { backupIfDue, snapshotDiary, verifySnapshot, scheduleBackups } from '../server/backup.mjs'
import { provisionDiary } from '../server/hosting.mjs'
import { emptyEntry } from '../src/model'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { spawnSync } from 'node:child_process'
import { DatabaseSync } from 'node:sqlite'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

let home, directory, source, folder, env
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'daybydone-backup-'))
  directory = join(home, 'Library', 'Application Support', 'DayByDone')
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  env = { HOME: home, DAYBYDONE_DATA_DIR: directory }
  source = join(directory, 'bot-987654321.sqlite')
  folder = join(directory, 'backups')
})
afterEach(() => rmSync(home, { recursive: true, force: true }))

function run() {
  const result = spawnSync(process.execPath, ['scripts/telegram-backup.mjs'], {
    env,
    encoding: 'utf8',
    timeout: 10000,
  })
  if (result.error) throw result.error
  expect(result.stdout + result.stderr).not.toMatch(/987654321|private-note|bot-|telegram\.token/)
  return result.status
}

function init(entries = []) {
  const schema = spawnSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `
      import { registerHooks } from 'node:module'
      const url = new URL('./server/runtime-db.mjs', import.meta.url).href
      registerHooks({ resolve(id, ctx, next) {
        return id === 'sdk/db'||id==='sdk' ? { url, shortCircuit: true } : next(id, ctx)
      }})
      const {loadUser,saveUser}=await import('./tgcloud/lib/repository.js')
      const user={id:1,first_name:'Тест'}
      const {data,revision}=await loadUser(user)
      const entries=JSON.parse(process.env.TEST_ENTRIES)
      if(entries.length) await saveUser(user,{...data,entries},revision,data)
      const { closeDb } = await import('sdk/db')
      closeDb()
    `,
    ],
    { env: { ...env, DAYBYDONE_DB: source, TEST_ENTRIES: JSON.stringify(entries) }, timeout: 10000 },
  )
  expect(schema.status).toBe(0)
}

describe('Экспорт SQLite для переноса', () => {
  it('переносит подтверждённые изменения из WAL без токена и без остановки записи', () => {
    init()
    const writer = new DatabaseSync(source)
    try {
      writer.exec('PRAGMA wal_autocheckpoint=0')
      const add = writer.prepare('INSERT INTO drafts VALUES(1,?,?)')
      add.run('first', JSON.stringify({ ...emptyEntry('2026-09-10'), text: 'private-note' }))
      writer.exec('BEGIN IMMEDIATE')
      add.run('second', JSON.stringify({ ...emptyEntry('2026-09-10'), text: 'pending' }))
      expect(statSync(source + '-wal').size).toBeGreaterThan(0)
      expect(run()).toBe(0)
      expect(writer.prepare('PRAGMA journal_mode').get().journal_mode).toBe('wal')
      writer.exec('COMMIT')
      const [name] = readdirSync(folder)
      expect(name).toMatch(/^daybydone-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z\.sqlite$/)
      const file = join(folder, name)
      expect(statSync(folder).mode & 0o777).toBe(0o700)
      expect(statSync(file).mode & 0o777).toBe(0o600)
      expect(statSync(file).nlink).toBe(1)
      expect(readdirSync(folder)).toEqual([name])
      const snapshot = new DatabaseSync(file, { readOnly: true })
      try {
        expect(snapshot.prepare('PRAGMA quick_check').get().quick_check).toBe('ok')
        expect(
          snapshot
            .prepare('SELECT body FROM drafts')
            .all()
            .map((row) => JSON.parse(row.body).text),
        ).toEqual(['private-note'])
      } finally {
        snapshot.close()
      }
      const first = readFileSync(file)
      expect(run()).toBe(0)
      expect(readdirSync(folder)).toHaveLength(2)
      expect(readFileSync(file).equals(first)).toBe(true)
    } finally {
      writer.close()
    }
  })
  it('отказывается выбирать между базами и не создаёт отсутствующую базу', () => {
    expect(run()).toBe(1)
    expect(readdirSync(directory)).toEqual([])
    init()
    writeFileSync(join(directory, 'bot-42.sqlite'), '', { mode: 0o600 })
    expect(run()).toBe(1)
    expect(existsSync(folder)).toBe(false)
  })
  it('отклоняет иной формат SQLite и убирает промежуточные файлы', () => {
    writeFileSync(source, '', { mode: 0o600 })
    const db = new DatabaseSync(source)
    db.exec('CREATE TABLE wrong_schema(id INTEGER)')
    db.close()
    expect(run()).toBe(1)
    expect(readdirSync(folder)).toEqual([])
  })
  it.each(['base', 'wal', 'shm', 'journal', 'backups'])('отклоняет символическую ссылку %s', (target) => {
    const external = join(home, 'external')
    if (target === 'backups') mkdirSync(external, { mode: 0o700 })
    else writeFileSync(external, 'private-note', { mode: 0o600 })
    if (target !== 'base') init()
    symlinkSync(external, target === 'base' ? source : target === 'backups' ? folder : source + '-' + target)
    expect(run()).toBe(1)
    if (target === 'backups') expect(readdirSync(external)).toEqual([])
    else expect(readFileSync(external, 'utf8')).toBe('private-note')
  })
  it('не исправляет права источника и каталога автоматически', () => {
    init()
    chmodSync(source, 0o644)
    expect(run()).toBe(1)
    expect(statSync(source).mode & 0o777).toBe(0o644)
    chmodSync(source, 0o600)
    mkdirSync(folder, { mode: 0o700 })
    chmodSync(folder, 0o755)
    expect(run()).toBe(1)
    expect(readdirSync(folder)).toEqual([])
  })
})

describe('Копии на постоянном диске', () => {
  it('учитывает свежую подтверждённую копию при следующей передаче и сигнализирует при её срыве', async () => {
    init()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    let previous
    const started = Promise.withResolvers()
    const pending = Promise.withResolvers()
    const service = scheduleBackups(
      source,
      { info() {}, warn() {}, error() {} },
      {
        async upload(file) {
          if (previous) {
            started.resolve()
            return pending.promise
          }
          previous = file
          return { name: 'copy.dbd' }
        },
      },
    )
    try {
      await service.settled()
      // The clock will advance a day, while the filesystem clock stays real.
      const previousTime = new Date(Date.now() - 3600000)
      utimesSync(previous, previousTime, previousTime)
      await vi.advanceTimersToNextTimerAsync()
      await started.promise
      expect(readdirSync(folder).filter((name) => name.endsWith('.sqlite'))).toHaveLength(2)
      expect(service.isFresh()).toBe(true)
      pending.reject(Error('offline'))
      await service.settled()
      expect(service.isFresh()).toBe(false)
    } finally {
      service.stop()
      vi.useRealTimers()
    }
  })
  it('сообщает монитору об утрате локальной или неподтверждённой внешней копии', async () => {
    init()
    const log = { info() {}, warn() {}, error() {} }
    let path
    const failing = scheduleBackups(source, log, {
      upload: async (file) => {
        path = file
        throw Error('unreachable')
      },
    })
    try {
      await failing.settled()
      expect(failing.isFresh()).toBe(false)
      expect(verifySnapshot(path)).toEqual({ users: 1, entries: 0 })
    } finally {
      failing.stop()
    }
    const ok = scheduleBackups(source, log, { upload: async () => ({ name: 'copy.dbd' }) })
    try {
      await ok.settled()
      expect(ok.isFresh()).toBe(true)
      rmSync(path)
      expect(ok.isFresh()).toBe(false)
    } finally {
      ok.stop()
    }
  })
  const quiet = { info() {}, warn() {} }
  it('восстанавливает записи и связи в отдельном файле, не затирая рабочую базу', async () => {
    const entry = { ...emptyEntry('2026-04-01'), text: 'Проект', skills: ['Figma'], questions: ['Срок?'] }
    init([entry, { ...emptyEntry('2026-04-02'), text: 'Отчёт' }])
    const copy = join(folder, await snapshotDiary(source))
    const target = join(directory, 'test-restore.sqlite')
    provisionDiary(target, copy)
    expect(verifySnapshot(target)).toEqual({ users: 1, entries: 2 })
    const db = new DatabaseSync(target)
    try {
      expect(db.prepare('SELECT skill FROM entry_skills WHERE entry_id=?').get(entry.id).skill).toBe('Figma')
      expect(db.prepare('SELECT title FROM open_questions WHERE entry_id=?').get(entry.id).title).toBe(
        'Срок?',
      )
      db.exec("UPDATE journal_entries SET original='Новее копии'")
    } finally {
      db.close()
    }
    const before = readFileSync(target)
    provisionDiary(target, copy)
    expect(readFileSync(target)).toEqual(before)
  })
  it('отклоняет файл с неполной структурой пустой таблицы и незавершённой записью', async () => {
    init()
    const db = new DatabaseSync(source)
    db.exec("UPDATE users SET pending='{}'")
    db.close()
    await expect(snapshotDiary(source)).rejects.toThrow('CHECK')
    const other = new DatabaseSync(source)
    other.exec('UPDATE users SET pending=NULL; ALTER TABLE open_questions DROP COLUMN solution')
    other.close()
    await expect(snapshotDiary(source)).rejects.toThrow('CHECK')
    expect(readdirSync(folder)).toHaveLength(0)
  })
  it('проверяет отдельную копию и отказывает при потере настроек до замены базы', async () => {
    init()
    const db = new DatabaseSync(source)
    db.prepare('INSERT INTO drafts VALUES(1,?,?)').run(
      'new',
      JSON.stringify({ ...emptyEntry('2026-09-10'), text: 'private-note' }),
    )
    db.close()
    const name = await backupIfDue(source, Date.now(), quiet)
    const good = join(folder, name)
    expect(verifySnapshot(good)).toEqual({ users: 1, entries: 0 })
    const restored = join(directory, 'restored.sqlite')
    provisionDiary(restored, good)
    const copy = new DatabaseSync(restored)
    expect(JSON.parse(copy.prepare('SELECT body FROM drafts').get().body).text).toBe('private-note')
    copy.exec('DELETE FROM user_settings')
    expect(copy.prepare('PRAGMA quick_check').get().quick_check).toBe('ok')
    copy.close()
    const failed = join(directory, 'incomplete.sqlite')
    expect(() => provisionDiary(failed, restored)).toThrow('MIGRATION')
    expect(existsSync(failed)).toBe(false)
    expect(verifySnapshot(source)).toEqual({ users: 1, entries: 0 })
  })
  it('не заменяет свежую копию, сохраняет семь суточных и все ручные', async () => {
    init()
    const t = Date.now()
    const manual = await snapshotDiary(source)
    const first = await backupIfDue(source, t, quiet)
    expect(await backupIfDue(source, t + 1000, quiet)).toBe(first)
    for (let i = 1; i <= 8; i++) await backupIfDue(source, t + i * 86400000 + 500, quiet)
    expect(readdirSync(folder)).toContain(manual)
    expect(readdirSync(folder)).not.toContain(first)
    expect(readdirSync(folder)).toHaveLength(8)
    const db = new DatabaseSync(source)
    db.exec("UPDATE users SET pending='{}'")
    db.close()
    await expect(backupIfDue(source, t + 9 * 86400000, quiet)).rejects.toThrow('CHECK')
    expect(readdirSync(folder)).toHaveLength(8)
  })
})
