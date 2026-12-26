// The simulator and every test worker have an isolated memory database,
// even when DAYBYDONE_DB is set in the parent process.
import { createDatabase } from '../server/database.mjs'
export const { db, integer, text, table, uniqueIndex, resetDb } = createDatabase(':memory:')
