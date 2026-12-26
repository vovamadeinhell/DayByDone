import { verifySnapshot } from './backup.mjs'
import { isIP } from 'node:net'
import { chmodSync, constants, copyFileSync, lstatSync, linkSync, mkdtempSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { isTunnelUrl } from './tunnel.mjs'

export function containerPort(value = process.env.PORT || '3000') {
  if (!/^[1-9]\d{0,4}$/.test(value) || Number(value) > 65535) throw Error('PORT')
  return Number(value)
}

export function hostedOrigin(input) {
  const reject = () => {
    throw Error('SITE')
  }
  if (typeof input !== 'string' || !/^https:\/\/[a-z0-9.-]+\/?$/.test(input)) reject()
  let url
  try {
    url = new URL(input)
  } catch {
    reject()
  }
  const host = url.hostname
  if (isIP(host) || host.length > 253 || !host.includes('.') || !/\.[a-z]{2,63}$/.test(host)) reject()
  if (host.split('.').some((label) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) reject()
  if (isTunnelUrl(url.origin) || /\.(?:localhost|internal|local|invalid|test|example)$/.test(host)) reject()
  return url.origin
}

// A missing data mount must never silently replace the user's diary on the server.
function checkLiveDatabase(file) {
  const info = lstatSync(file, { throwIfNoEntry: false })
  if (!info?.isFile() || info.nlink !== 1 || info.uid !== process.getuid() || (info.mode & 0o777) !== 0o600)
    throw Error('MIGRATION')
  const db = new DatabaseSync(file, { readOnly: true })
  try {
    db.exec('PRAGMA trusted_schema=OFF')
    if (db.prepare('PRAGMA quick_check').get()?.quick_check !== 'ok') throw Error('MIGRATION')
    db.exec(
      'SELECT revision FROM users LIMIT 0; SELECT row_key FROM journal_entries LIMIT 0; SELECT body FROM local_store LIMIT 0',
    )
  } catch {
    throw Error('MIGRATION')
  } finally {
    db.close()
  }
}

export function requireMigratedDiary(file) {
  try {
    verifySnapshot(file)
  } catch {
    throw Error('MIGRATION')
  }
}

// A user-provided, consistent SQLite snapshot is imported once, never over a live database.
export function provisionDiary(file, snapshot) {
  // The live file may contain an interrupted transaction: let the repository
  // resume it. A standalone import, in contrast, must already be complete.
  if (lstatSync(file, { throwIfNoEntry: false })) return checkLiveDatabase(file)
  const source = snapshot && lstatSync(snapshot, { throwIfNoEntry: false })
  if (!source?.isFile() || !source.size) throw Error('MIGRATION')
  const staging = mkdtempSync(join(dirname(file), '.import-'))
  try {
    const copy = join(staging, 'initial.sqlite')
    copyFileSync(snapshot, copy, constants.COPYFILE_EXCL)
    chmodSync(copy, 0o600)
    requireMigratedDiary(copy)
    linkSync(copy, file)
  } finally {
    rmSync(staging, { recursive: true, force: true })
  }
}
