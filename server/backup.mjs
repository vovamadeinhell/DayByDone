// Only the SQLite file is copied. Credentials and the bot directory stay out of snapshots.
import { backup, DatabaseSync } from 'node:sqlite'
import {
  closeSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  rmSync,
  unlinkSync,
} from 'node:fs'
import { join, dirname } from 'node:path'
import { sources, tables, decode } from '../tgcloud/lib/relations.js'
import { validateData } from '../tgcloud/lib/protocol.js'

const hour = 3600_000
const automatic = /^auto-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z\.sqlite$/

export function checkPrivate(path, folder = false, optional = false) {
  const info = lstatSync(path, { throwIfNoEntry: false })
  if (!info && optional) return
  if (!info || info.uid !== process.getuid()) throw Error('PRIVATE')
  const mode = info.mode & 0o777
  if (folder ? !info.isDirectory() || mode !== 0o700 : !info.isFile() || info.nlink !== 1 || mode !== 0o600)
    throw Error('PRIVATE')
  return info
}

// Read the exported file independently, with the same decoder as openDiary.
// Never run schema initialization here: missing rows or tables must fail verification.
export function verifySnapshot(file) {
  checkPrivate(file)
  const db = new DatabaseSync(file, { readOnly: true })
  try {
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=5000')
    if (db.prepare('PRAGMA quick_check').get().quick_check !== 'ok') throw Error('CHECK')
    // Empty tables must be usable too: decode() alone cannot catch a missing
    // column until the first row of that type is written after a restore.
    db.exec(`
      SELECT scope,key,body,expires FROM local_store LIMIT 0;
      SELECT row_key,profile,onboarded FROM user_settings LIMIT 0;
      SELECT row_key,position,start_date,end_date,description,url,manual FROM projects LIMIT 0;
      SELECT row_key,position,title,done_date FROM goals LIMIT 0;
      SELECT row_key,level FROM skills LIMIT 0;
      SELECT row_key,day,position,project,original,minutes,mood,links,favorite,rest,analysis FROM journal_entries LIMIT 0;
      SELECT row_key,entry_id,position,skill FROM entry_skills LIMIT 0;
      SELECT row_key,entry_id,position,title,pinned_position FROM achievements LIMIT 0;
      SELECT row_key,entry_id,position,title,status,remind,solution,solved_at,solution_entry_id FROM open_questions LIMIT 0;
      SELECT row_key,position,entry_id,kind,title FROM recommendations LIMIT 0;
      SELECT row_key,body FROM drafts LIMIT 0;
      SELECT row_key,entry_count,minutes,task_count,award_count FROM daily_summaries LIMIT 0;
      SELECT row_key,kind,start_date,active_days,entry_count,minutes,task_count,award_count FROM reports LIMIT 0;
      SELECT row_key,kind,day,title,project FROM milestones LIMIT 0;
      SELECT row_key,milestone,entry_id FROM milestone_sources LIMIT 0;
      SELECT day,kind,hits FROM ai_usage LIMIT 0;
    `)
    for (const name of [...tables, 'ai_usage']) {
      if (
        db
          .prepare(
            'SELECT 1 FROM ' +
              name +
              ' t LEFT JOIN users u ON u.user_id=t.user_id WHERE u.user_id IS NULL LIMIT 1',
          )
          .get()
      )
        throw Error('CHECK')
    }
    const queries = sources.map((name) => [name, db.prepare('SELECT * FROM ' + name + ' WHERE user_id=?')])
    let users = 0,
      entries = 0
    for (const account of db.prepare('SELECT user_id,revision,pending FROM users').iterate()) {
      if (
        !Number.isSafeInteger(account.user_id) ||
        account.user_id <= 0 ||
        account.pending != null ||
        !Number.isSafeInteger(account.revision) ||
        account.revision < 1
      )
        throw Error('CHECK')
      const rows = Object.fromEntries(queries.map(([table, query]) => [table, query.all(account.user_id)]))
      if (rows.user_settings.length !== 1 || rows.user_settings[0].row_key !== 'settings')
        throw Error('CHECK')
      const diary = validateData(decode(rows))
      users++
      entries += diary.entries.length
    }
    return { users, entries }
  } catch {
    throw Error('CHECK')
  } finally {
    db.close()
  }
}

function backupDir(source) {
  const dir = dirname(source)
  checkPrivate(dir, true)
  const folder = join(dir, 'backups')
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  checkPrivate(folder, true)
  return folder
}

export async function snapshotDiary(source, { auto = false, now = Date.now() } = {}) {
  checkPrivate(source)
  for (const suffix of ['-shm', '-wal', '-journal']) checkPrivate(source + suffix, false, true)
  const folder = backupDir(source)
  const temporary = mkdtempSync(join(folder, '.partial-'))
  const name = (auto ? 'auto-' : 'daybydone-') + new Date(now).toISOString().replace(/[:.]/g, '-') + '.sqlite'
  try {
    const file = join(temporary, 'snapshot.sqlite')
    closeSync(openSync(file, 'wx', 0o600))
    const db = new DatabaseSync(source, { readOnly: true })
    try {
      db.exec('PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=5000')
      await backup(db, file)
    } finally {
      db.close()
    }
    const copy = new DatabaseSync(file)
    try {
      if (copy.prepare('PRAGMA journal_mode=DELETE').get().journal_mode !== 'delete') throw Error('CHECK')
    } finally {
      copy.close()
    }
    verifySnapshot(file)
    linkSync(file, join(folder, name))
    return name
  } finally {
    rmSync(temporary, { recursive: true, force: true })
  }
}

// The /app/data volume survives image replacement. Never rotate manual exports.
export async function backupIfDue(source, now = Date.now(), log = console) {
  const folder = backupDir(source)
  const names = readdirSync(folder)
    .filter((n) => automatic.test(n))
    .sort()
    .reverse()
  const last = names.length && checkPrivate(join(folder, names[0])).mtimeMs
  const age = now - last
  if (last && age >= 0 && age < 24 * hour) {
    try {
      verifySnapshot(join(folder, names[0]))
      return names[0]
    } catch {
      log.warn('Последняя копия SQLite не прошла проверку. Создаём новую.')
    }
  }
  if (!last || age >= 26 * hour) log.warn('Нет свежей автоматической копии SQLite. Создаём новую.')
  const name = await snapshotDiary(source, { auto: true, now })
  log.info('Резервная копия SQLite создана и проверена. backups/' + name)
  for (const old of names.slice(6)) {
    const path = join(folder, old)
    checkPrivate(path)
    unlinkSync(path)
  }
  return name
}

export function scheduleBackups(source, log = console, { upload } = {}) {
  let timer,
    latest,
    remote,
    active,
    stopped = false
  const run = async () => {
    let delay = 24 * hour
    try {
      const name = await backupIfDue(source, Date.now(), log)
      const file = join(backupDir(source), name)
      const age = Date.now() - checkPrivate(file).mtimeMs
      latest = file
      delay = Math.max(60000, 24 * hour - Math.max(0, age))
      log.info('Резервное копирование SQLite активно. Последняя проверенная копия в backups/' + name)
      // Remote failure cannot undo local rotation or hold up Telegram startup.
      if (upload) {
        active = Promise.resolve()
          .then(() => upload(file))
          .then((result) => {
            if (!result?.name) throw Error('OFFSITE')
            remote = file
            log.info('Внешняя зашифрованная копия проверена.')
          })
          .catch(() => {
            remote = undefined
            delay = 15 * 60000
            log.error('Внешняя копия не подтверждена. Локальная копия сохранена. Повтор через 15 минут.')
          })
          .finally(() => schedule(delay))
        return
      }
    } catch {
      delay = 15 * 60000
      log.error(
        'Не удалось сохранить проверенную копию SQLite. Проверь свободное место и права на data/. Повтор через 15 минут.',
      )
    }
    schedule(delay)
  }
  function schedule(delay) {
    if (!stopped) {
      timer = setTimeout(run, delay)
      timer.unref()
    }
  }
  const ready = run()
  return {
    ready,
    async settled() {
      await ready
      await active
    },
    isFresh() {
      if (!latest || (upload && !remote)) return false
      try {
        // During a daily upload the previous verified copy can still be fresh.
        const now = Date.now()
        return [latest, ...(upload && remote !== latest ? [remote] : [])].every((path) => {
          const age = now - checkPrivate(path).mtimeMs
          return age >= 0 && age < 26 * hour
        })
      } catch {
        return false
      }
    },
    stop() {
      stopped = true
      clearTimeout(timer)
    },
  }
}
