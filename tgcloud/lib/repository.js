import { db, kv } from 'sdk'
import '../schema.js'
import { sources, tables, encode, decode, diff, settings } from './relations.js'

// Raw SQL is used only with static schema identifiers and bound values.
// The owner always comes from the verified Telegram context, never input.
function owner(id) {
  if (!Number.isSafeInteger(id) || id <= 0) throw Error('UNAUTHORIZED')
  return id
}
function conflict() {
  throw Error('CONFLICT')
}
const guard = 'user_id=:uid AND revision=:revision AND pending IS NOT NULL'
const reverse = [...tables].reverse()

// The SDK documents single statements, not a transaction callback. Reserve
// the revision and its redo data in one atomic UPDATE. Every subsequent write
// is fenced by that revision, idempotent and safe to resume after failure.
// Readers never expose rows while the redo marker is present.
async function flush(uid, revision, delta) {
  const fence = { ':uid': uid, ':revision': revision }
  if (delta.erase) {
    await kv.delete('enrollment:' + uid)
    for (const table of ['ai_usage', ...reverse]) {
      await db.run(
        'DELETE FROM ' + table + ' WHERE user_id=:uid AND EXISTS (SELECT 1 FROM users WHERE ' + guard + ')',
        fence,
      )
    }
    await db.run('DELETE FROM users WHERE ' + guard, fence)
    return
  }
  for (const table of reverse) {
    const ids = delta[table]?.drop ?? []
    for (let i = 0; i < ids.length; i += 400) {
      const params = { ...fence }
      const list = ids.slice(i, i + 400).map((id, j) => {
        params[':d' + j] = id
        return ':d' + j
      })
      await db.run(
        'DELETE FROM ' +
          table +
          ' WHERE user_id=:uid AND row_key IN (' +
          list.join(',') +
          ') AND EXISTS (SELECT 1 FROM users WHERE ' +
          guard +
          ')',
        params,
      )
    }
  }
  for (const table of tables) {
    const rows = delta[table]?.put
    if (!rows?.length) continue
    // Field names come only from encode(), never from keys of user data.
    const columns = Object.keys(rows[0])
    if (columns.some((c) => !/^[a-z_]+$/.test(c))) throw Error('INVALID_COLUMN')
    const size = Math.floor(800 / columns.length)
    for (let i = 0; i < rows.length; i += size) {
      const params = { ...fence }
      let n = 0
      const list = rows.slice(i, i + size).map(
        (row) =>
          '(' +
          columns
            .map((column) => {
              const name = ':v' + n++
              params[name] = row[column]
              return name
            })
            .join(',') +
          ')',
      )
      await db.run(
        'INSERT OR REPLACE INTO ' +
          table +
          ' (user_id,' +
          columns.join(',') +
          ') SELECT users.user_id,batch.* FROM users CROSS JOIN (VALUES ' +
          list.join(',') +
          ') AS batch WHERE ' +
          guard,
        params,
      )
    }
  }
  // Publish the receipt only after writing every row. A crash on either side
  // of this call keeps the redo record recoverable by the next reader.
  if (delta.receipt) await kv.set(delta.receipt, revision, { ttl: 172800 })
  if (delta.enrollment) await kv.set('enrollment:' + uid, delta.enrollment)
  await db.run('UPDATE users SET pending=NULL WHERE ' + guard, fence)
}

async function create(user, enrollment) {
  const profile = {
    name: typeof user.first_name === 'string' ? user.first_name.slice(0, 56) : '',
    profession: '',
    start: new Date(Date.now() + 3 * 3600000).toISOString().slice(0, 10),
    goals: [],
    ai: false,
    ideas: false,
    reminder: false,
    time: '20:00',
    days: [1, 2, 3, 4, 5],
    zone: 'Europe/Moscow',
    notifications: false,
    morning: false,
    weekly: false,
    monthly: false,
    quiet: false,
    quietStart: '22:00',
    quietEnd: '08:00',
  }
  const pending = { user_settings: { put: [settings(profile, false)] } }
  if (enrollment) pending.enrollment = enrollment
  // Random initial revision prevents a stale tab from reusing the old
  // revision after account deletion and recreation.
  await db.run(
    `INSERT OR IGNORE INTO users(user_id,revision,pending)
    VALUES(:uid,1+abs(random()%4503599627370495),:pending)`,
    { ':uid': user.id, ':pending': JSON.stringify(pending) },
  )
}

const head = (uid) => db.get('SELECT revision,pending FROM users WHERE user_id=:uid', { ':uid': uid })

// On a dedicated host, recover interrupted writes before accepting requests.
// Otherwise a dormant account could prevent every subsequent verified snapshot.
export async function resumeInterruptedWrites() {
  const users = await db.all('SELECT user_id FROM users WHERE pending IS NOT NULL')
  for (const { user_id } of users) {
    const row = await head(owner(user_id))
    if (row?.pending != null) await flush(user_id, row.revision, JSON.parse(row.pending))
  }
}

export async function hasReceipt(uid, key) {
  const current = await head(owner(uid))
  if (current?.pending) await flush(uid, current.revision, JSON.parse(current.pending))
  return kv.get(key)
}

export async function readAIConsent(uid) {
  const row = await db.get(
    `SELECT u.revision,s.profile FROM users u JOIN user_settings s
    ON s.user_id=u.user_id AND s.row_key='settings' WHERE u.user_id=:uid AND u.pending IS NULL`,
    { ':uid': owner(uid) },
  )
  return row ? { revision: row.revision, profile: JSON.parse(row.profile) } : null
}

async function snapshot(user, allowCreate, knownRevision, enrollment) {
  const uid = owner(user?.id)
  for (let attempt = 0; attempt < 5; attempt++) {
    const before = await head(uid)
    if (!before) {
      if (!allowCreate) return null
      if (attempt > 0) conflict()
      await create(user, enrollment)
      continue
    }
    if (before.pending !== null) {
      await flush(uid, before.revision, JSON.parse(before.pending))
      continue
    }
    if (before.revision === knownRevision) return { revision: before.revision, data: null }
    const rows = {}
    for (const table of sources) {
      rows[table] = await db.all('SELECT * FROM ' + table + ' WHERE user_id=:uid', { ':uid': uid })
    }
    const after = await head(uid)
    if (after?.revision === before.revision && after.pending === null) {
      return { data: decode(rows), revision: after.revision }
    }
  }
  conflict()
}

export async function loadUser(user, knownRevision, enrollment) {
  return snapshot(user, true, knownRevision, enrollment)
}

// Scheduled reads and retries after a deletion must not resurrect the account.
export async function readUserIfPresent(id, knownRevision) {
  return snapshot({ id }, false, knownRevision)
}

async function reserve(uid, revision, delta) {
  const { rowsAffected } = await db.run(
    `UPDATE users SET revision=revision+1,pending=:pending
    WHERE user_id=:uid AND revision=:revision AND pending IS NULL`,
    { ':uid': uid, ':revision': revision, ':pending': JSON.stringify(delta) },
  )
  if (rowsAffected !== 1) conflict()
  await flush(uid, revision + 1, delta)
  return { revision: revision + 1 }
}

// The optional previousData is the immutable server-side result of loadUser
// at this revision, never data supplied by a client. Use the full read path
// when a bot handler has changed the object in place.
export async function saveUser(user, data, revision, previousData, receiptKey) {
  const uid = owner(user?.id)
  if (!Number.isSafeInteger(revision)) conflict()
  if (!previousData || previousData === data) {
    const existing = await readUserIfPresent(uid)
    if (existing?.revision !== revision) conflict()
    previousData = existing.data
  }
  const delta = diff(encode(previousData), encode(data))
  if (receiptKey) delta.receipt = receiptKey
  return reserve(uid, revision, delta)
}

// A draft autosave cannot change a published entry. Read just the keys needed
// to check the per-user limit. reserve() rejects concurrent revision changes.
export async function saveDraftChanges(user, revision, changes, receiptKey) {
  const uid = owner(user?.id)
  const keys = await db.all('SELECT row_key FROM drafts WHERE user_id=:uid', { ':uid': uid })
  const kept = new Set(keys.map((row) => row.row_key))
  for (const id of changes.drop) kept.delete(id)
  const put = Object.entries(changes.put).map(([row_key, value]) => {
    kept.add(row_key)
    return { row_key, body: JSON.stringify(value) }
  })
  if (kept.size > 128) throw Error('INVALID_INPUT')
  return reserve(uid, revision, { receipt: receiptKey, drafts: { put, drop: changes.drop } })
}

export async function eraseUser(user, revision) {
  const uid = owner(user?.id)
  if (!Number.isSafeInteger(revision)) conflict()
  const state = await head(uid)
  if (state?.pending) await flush(uid, state.revision, JSON.parse(state.pending))
  return reserve(uid, revision, { erase: true })
}

// Only the scheduled notification task uses this cursor. No diary contents.
export async function listUsers(afterId = 0, limit = 100) {
  if (!Number.isSafeInteger(afterId) || afterId < 0 || !Number.isSafeInteger(limit) || limit < 1)
    throw Error('INVALID_PAGE')
  const rows = await db.all(
    `SELECT u.user_id,s.profile FROM users u
    INNER JOIN user_settings s ON s.user_id=u.user_id AND s.row_key='settings'
    WHERE u.user_id>:cursor AND u.pending IS NULL ORDER BY u.user_id LIMIT :size`,
    { ':cursor': afterId, ':size': Math.min(limit, 1000) },
  )
  return rows.map((r) => ({ id: r.user_id, profile: JSON.parse(r.profile) }))
}

// One SQLite statement enforces a shared daily ceiling across all AI methods.
// Retain counters only, never prompts, completions, or credentials.
export async function recordUsage(uid, kind, day, limit, expectedRevision = null) {
  owner(uid)
  if (!Number.isSafeInteger(limit) || limit < 1) return false
  const result = await db.run(
    `INSERT INTO ai_usage(user_id,day,kind,hits)
    SELECT :uid,:day,:kind,1 WHERE EXISTS (SELECT 1 FROM users WHERE user_id=:uid AND pending IS NULL AND (:expected IS NULL OR revision=:expected))
    AND (SELECT coalesce(sum(hits),0) FROM ai_usage WHERE user_id=:uid AND day=:day)<:max
    ON CONFLICT(user_id,day,kind) DO UPDATE SET hits=hits+1`,
    { ':uid': uid, ':kind': kind, ':day': day, ':max': limit, ':expected': expectedRevision },
  )
  return result.rowsAffected === 1
}

export async function refundUsage(uid, kind, day) {
  const result = await db.run(
    'UPDATE ai_usage SET hits=hits-1 WHERE user_id=:uid AND day=:day AND kind=:kind AND hits>0',
    {
      ':uid': owner(uid),
      ':day': day,
      ':kind': kind,
    },
  )
  return result.rowsAffected === 1
}
