// SQLite implementation of the Telegram SDK subset used by the diary.
// The production bot and the isolated simulator share the same schema.js.
import { DatabaseSync } from 'node:sqlite'
import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync } from 'node:fs'
import { dirname, isAbsolute } from 'node:path'

function privateFile(filename) {
  if (typeof filename !== 'string' || !isAbsolute(filename))
    throw Error('DAYBYDONE_DB должен содержать абсолютный путь к файлу.')
  const directory = dirname(filename)
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  const parent = lstatSync(directory)
  const owned = (stat) => process.getuid?.() === undefined || stat.uid === process.getuid()
  if (!parent.isDirectory() || !owned(parent) || (parent.mode & 0o777) !== 0o700)
    throw Error('Для DAYBYDONE_DB нужна отдельная личная папка с правами 0700.')

  // Create the file privately before SQLite can open it or create its WAL.
  const flags = constants.O_RDWR | constants.O_CREAT | constants.O_NOFOLLOW | constants.O_NONBLOCK
  const fd = openSync(filename, flags, 0o600)
  try {
    const file = fstatSync(fd)
    if (!file.isFile() || !owned(file) || file.nlink !== 1 || (file.mode & 0o777) !== 0o600)
      throw Error('Для DAYBYDONE_DB нужен личный файл с правами 0600.')
  } finally {
    closeSync(fd)
  }
}

function identifier(name) {
  if (!/^[a-z_][a-z0-9_]*$/i.test(name)) throw Error('INVALID_IDENTIFIER')
  return '"' + name + '"'
}
function column(name, type) {
  return {
    name,
    ddl: identifier(name) + ' ' + type,
    notNull() {
      this.ddl += ' NOT NULL'
      return this
    },
    primaryKey() {
      this.ddl += ' PRIMARY KEY'
      return this
    },
  }
}
const integer = (name) => column(name, 'INTEGER')
const text = (name) => column(name, 'TEXT')
const uniqueIndex = (name) => ({
  on:
    (...cols) =>
    (table) =>
      'CREATE UNIQUE INDEX IF NOT EXISTS ' +
      identifier(name) +
      ' ON ' +
      identifier(table) +
      '(' +
      cols.map((c) => identifier(c.name)).join(',') +
      ')',
})

function checkKey(key) {
  if (typeof key !== 'string' || !/^[a-zA-Z0-9_.:/-]{1,128}$/.test(key)) throw Error('INVALID_KEY')
}

function encode(value) {
  if (value == null) throw Error('INVALID_VALUE')
  const body = JSON.stringify(value, (_, field) => {
    if (
      (typeof field === 'number' && !Number.isFinite(field)) ||
      typeof field === 'undefined' ||
      typeof field === 'function' ||
      typeof field === 'symbol' ||
      typeof field === 'bigint'
    )
      throw Error('INVALID_VALUE')
    return field
  })
  if (Buffer.byteLength(body) > 65536) throw Error('LIMIT_EXCEEDED')
  return body
}

function expiry(ttl, now) {
  if (ttl === undefined) return null
  if (!Number.isSafeInteger(ttl) || ttl < 1 || ttl > 2592000) throw Error('INVALID_TTL')
  return now + ttl * 1000
}

// Keep read-modify-write steps synchronous under the SQLite writer lock.
// No promises or network calls inside the transaction.
function atomic(sqlite, change) {
  sqlite.exec('BEGIN IMMEDIATE')
  try {
    const result = change()
    sqlite.exec('COMMIT')
    return result
  } catch (e) {
    if (sqlite.isTransaction) sqlite.exec('ROLLBACK')
    throw e
  }
}

function store(sqlite, scope) {
  const get = sqlite.prepare(
    'SELECT body,expires FROM local_store WHERE scope=? AND key=? AND (expires IS NULL OR expires>?)',
  )
  const put = sqlite.prepare(
    'INSERT INTO local_store(scope,key,body,expires) VALUES(?,?,?,?) ON CONFLICT(scope,key) DO UPDATE SET body=excluded.body, expires=excluded.expires',
  )
  const drop = sqlite.prepare('DELETE FROM local_store WHERE scope=? AND key=?')
  const purge = sqlite.prepare('DELETE FROM local_store WHERE expires<=?')
  function read(key) {
    checkKey(key)
    const row = get.get(scope, key, Date.now())
    return row ? JSON.parse(row.body) : null
  }
  function mutate(key, change) {
    checkKey(key)
    return atomic(sqlite, () => {
      const now = Date.now()
      purge.run(now)
      const row = get.get(scope, key, now)
      const save = (value, expires) => put.run(scope, key, encode(value), expires)
      return change(row ? JSON.parse(row.body) : null, save, now, row?.expires)
    })
  }
  async function incr(key, delta = 1, { create = true, ttl } = {}) {
    if (!Number.isSafeInteger(delta) || (!create && ttl !== undefined)) throw Error('INVALID_INPUT')
    return mutate(key, (previous, save, now, until) => {
      if (previous === null && !create) return null
      if (previous !== null && !Number.isSafeInteger(previous)) throw Error('NOT_A_NUMBER')
      const next = (previous ?? 0) + delta
      if (!Number.isSafeInteger(next)) throw Error('NOT_A_NUMBER')
      save(next, previous === null ? expiry(ttl, now) : until)
      return next
    })
  }
  return {
    read,
    async get(key) {
      return read(key)
    },
    async getMany(keys) {
      if (!Array.isArray(keys) || keys.length > 100) throw Error('INVALID_INPUT')
      return keys.map(read)
    },
    async set(key, value, { ttl } = {}) {
      mutate(key, (_, save, now) => save(value, expiry(ttl, now)))
    },
    async add(key, value, { ttl } = {}) {
      return mutate(key, (previous, save, now) => {
        if (previous !== null) return false
        save(value, expiry(ttl, now))
        return true
      })
    },
    async replace(key, value, { ttl } = {}) {
      return mutate(key, (previous, save, now) => {
        if (previous === null) return false
        save(value, expiry(ttl, now))
        return true
      })
    },
    incr,
    async decr(key, delta = 1) {
      return incr(key, -delta, { create: false })
    },
    async delete(key) {
      return mutate(key, () => drop.run(scope, key).changes === 1)
    },
    async compareAndSwap(key, expected, value, { ttl } = {}) {
      return mutate(key, (previous, save, now) => {
        if (JSON.stringify(expected) !== JSON.stringify(previous)) return { ok: false, value: previous }
        save(value, expiry(ttl, now))
        return { ok: true, value }
      })
    },
  }
}

export function createDatabase(filename, { journal = 'wal' } = {}) {
  if (journal !== 'wal' && journal !== 'delete') throw Error('INVALID_JOURNAL')
  const memory = filename === ':memory:'
  if (!memory) privateFile(filename)
  const sqlite = new DatabaseSync(filename)
  const tables = new Set()
  try {
    sqlite.exec('PRAGMA busy_timeout=5000; PRAGMA temp_store=MEMORY; PRAGMA trusted_schema=OFF;')
    if (!memory && sqlite.prepare('PRAGMA journal_mode=' + journal).get().journal_mode !== journal)
      throw Error('JOURNAL_UNAVAILABLE')
    sqlite.exec(`
      PRAGMA synchronous=FULL;
      CREATE TABLE IF NOT EXISTS local_store (
        scope TEXT NOT NULL, key TEXT NOT NULL, body TEXT NOT NULL,
        expires INTEGER, PRIMARY KEY(scope,key)
      ) WITHOUT ROWID;
      CREATE INDEX IF NOT EXISTS local_store_expiry ON local_store(expires) WHERE expires IS NOT NULL;
    `)
    sqlite.prepare('DELETE FROM local_store WHERE expires<=?').run(Date.now())
  } catch (error) {
    sqlite.close()
    throw error
  }
  function table(name, fields, extras) {
    const definition =
      'CREATE TABLE IF NOT EXISTS ' +
      identifier(name) +
      '(' +
      Object.values(fields)
        .map((c) => c.ddl)
        .join(',') +
      ')'
    const statements = [definition, ...Object.values(extras?.(fields) ?? {}).map((make) => make(name))]
    atomic(sqlite, () => {
      for (const query of statements) sqlite.exec(query)
    })
    tables.add(name)
    return fields
  }
  function resetDb() {
    for (const name of ['local_store', ...tables]) sqlite.exec('DELETE FROM ' + identifier(name))
  }
  const db = {
    async get(query, params = {}) {
      return sqlite.prepare(query).get(params) ?? null
    },
    async all(query, params = {}) {
      return sqlite.prepare(query).all(params)
    },
    async run(query, params = {}) {
      const rows = sqlite.prepare(query).all(params)
      const { rowsAffected } = sqlite.prepare('SELECT changes() AS rowsAffected').get()
      return { rows, rowsAffected }
    },
  }
  function closeDb() {
    if (sqlite.isOpen) sqlite.close()
  }
  return {
    db,
    integer,
    text,
    table,
    uniqueIndex,
    kv: store(sqlite, 'kv'),
    cache: store(sqlite, 'cache'),
    closeDb,
    ...(memory ? { resetDb } : {}),
  }
}
