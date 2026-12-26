import { isAbsolute } from 'node:path'
import { createDatabase } from './database.mjs'

// Never silently run an actual bot with a disposable or relative database.
const file = process.env.DAYBYDONE_DB
if (!file || !isAbsolute(file)) throw Error('DAYBYDONE_DB должен содержать абсолютный путь к файлу.')
export const { db, integer, text, table, uniqueIndex, kv, cache, closeDb } = createDatabase(file, {
  journal: process.env.DAYBYDONE_SQLITE_JOURNAL || 'wal',
})
