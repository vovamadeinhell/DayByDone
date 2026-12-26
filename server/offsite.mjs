// Optional WebDAV mirror of an already verified, closed SQLite snapshot.
// The WebDAV server receives its own credentials and ciphertext, never the encryption key.
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import {
  closeSync,
  constants,
  fstatSync,
  linkSync,
  lstatSync,
  mkdtempSync,
  openSync,
  readSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { checkPrivate, verifySnapshot } from './backup.mjs'

const maxBytes = 16 * 1024 * 1024
const magic = Buffer.from('DBD1')
const ivBytes = 12
const tagBytes = 16
const overhead = magic.length + ivBytes + tagBytes
const auto = /^auto-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z\.sqlite$/

function masterKey(env) {
  const raw = env.DAYBYDONE_OFFSITE_KEY
  const key = Buffer.from(raw || '', 'base64')
  if (key.length !== 32 || key.toString('base64') !== raw) throw Error('OFFSITE_CONFIG')
  return key
}

function configuration(env) {
  const url = new URL(env.DAYBYDONE_OFFSITE_URL)
  const user = env.DAYBYDONE_OFFSITE_USER
  const password = env.DAYBYDONE_OFFSITE_PASSWORD
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.hash ||
    url.search ||
    !user?.trim() ||
    user.includes(':') ||
    !password?.trim() ||
    /[\r\n]/.test(user + password) ||
    process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0' ||
    env.NODE_TLS_REJECT_UNAUTHORIZED === '0'
  )
    throw Error('OFFSITE_CONFIG')
  if (!url.pathname.endsWith('/')) url.pathname += '/'
  return {
    url,
    key: masterKey(env),
    authorization: 'Basic ' + Buffer.from(user + ':' + password).toString('base64'),
  }
}

// Bound allocations even if a file grows during the read.
function readBounded(path, limit) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const info = fstatSync(fd)
    if (!info.isFile() || !info.size || info.size > limit) throw Error('SIZE')
    const data = Buffer.alloc(info.size)
    for (let i = 0; i < data.length;) {
      const count = readSync(fd, data, i, data.length - i, null)
      if (!count) throw Error('SIZE')
      i += count
    }
    if (fstatSync(fd).size !== info.size) throw Error('SIZE')
    return data
  } finally {
    closeSync(fd)
  }
}

function seal(data, key) {
  const iv = randomBytes(ivBytes)
  const cipher = createCipheriv('aes-256-gcm', key, iv, { authTagLength: tagBytes })
  cipher.setAAD(magic)
  return Buffer.concat([magic, iv, cipher.update(data), cipher.final(), cipher.getAuthTag()])
}

function unseal(packet, key) {
  const start = magic.length + ivBytes
  if (packet.length <= overhead || !packet.subarray(0, magic.length).equals(magic)) throw Error('FORMAT')
  const decipher = createDecipheriv('aes-256-gcm', key, packet.subarray(magic.length, start), {
    authTagLength: tagBytes,
  })
  decipher.setAAD(magic)
  decipher.setAuthTag(packet.subarray(-tagBytes))
  const data = decipher.update(packet.subarray(start, -tagBytes))
  decipher.final() // Authenticate before releasing any plaintext, including to a temporary file.
  return data
}

async function readRemote(response, size) {
  const length = response.headers.get('content-length')
  if (response.status !== 200 || !response.body || (length !== null && Number(length) !== size)) {
    await response.body?.cancel()
    throw Error('READ')
  }
  const packet = Buffer.alloc(size)
  let offset = 0
  for await (const part of response.body) {
    if (offset + part.length > size) throw Error('SIZE')
    packet.set(part, offset)
    offset += part.length
  }
  if (offset !== size) throw Error('SIZE')
  return packet
}

export async function uploadOffsite(snapshotPath, env = process.env, request = globalThis.fetch) {
  if (env.DAYBYDONE_OFFSITE !== '1') return null
  let config
  try {
    config = configuration(env)
  } catch {
    throw Error('OFFSITE_CONFIG')
  }
  try {
    const source = basename(snapshotPath)
    if (!auto.test(source) || checkPrivate(snapshotPath).size > maxBytes) throw Error('SOURCE')
    verifySnapshot(snapshotPath)
    const data = readBounded(snapshotPath, maxBytes)
    const { url, key, authorization } = config
    const name = source.replace(/\.sqlite$/, '.dbd')
    const target = new URL(name, url).href
    const call = (method, body) =>
      request(target, {
        method,
        headers: {
          Authorization: authorization,
          'Cache-Control': 'no-store',
          ...(body ? { 'Content-Type': 'application/octet-stream', 'If-None-Match': '*' } : {}),
        },
        body,
        redirect: 'error',
        credentials: 'omit',
        cache: 'no-store',
        signal: AbortSignal.timeout(30000),
      })
    // Retrying after a lost response or a restart is read-only if the correct snapshot is there.
    let get = await call('GET')
    if (get.status === 404) {
      await get.body?.cancel()
      const put = await call('PUT', seal(data, key))
      await put.body?.cancel()
      if (![200, 201, 204, 412].includes(put.status)) throw Error('PUT')
      get = await call('GET')
    }
    const packet = await readRemote(get, data.length + overhead)
    if (!unseal(packet, key).equals(data)) throw Error('VERIFY')
    return { name }
  } catch {
    // Fetch errors can contain usernames, URLs and other provider details.
    throw Error('OFFSITE_FAILED')
  }
}

// The restore command does not contact the host or look up an active database.
export function restoreOffsite(source, target, env = process.env) {
  const key = masterKey(env)
  const dir = dirname(target)
  checkPrivate(dir, true)
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    if (lstatSync(target + suffix, { throwIfNoEntry: false })) throw Error('EXISTS')
  }
  const data = unseal(readBounded(source, maxBytes + overhead), key)
  const temporary = mkdtempSync(join(dir, '.restore-'))
  try {
    const file = join(temporary, 'restored.sqlite')
    writeFileSync(file, data, { flag: 'wx', mode: 0o600 })
    const result = verifySnapshot(file)
    linkSync(file, target)
    return result
  } finally {
    rmSync(temporary, { recursive: true, force: true })
  }
}
