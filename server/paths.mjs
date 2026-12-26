import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { lstatSync, mkdirSync, readFileSync } from 'node:fs'

export const directory =
  process.env.DAYBYDONE_DATA_DIR || join(homedir(), 'Library', 'Application Support', 'DayByDoneDemo')
if (!isAbsolute(directory)) throw Error('PRIVATE_DIRECTORY')
export const tokenFile = join(directory, 'telegram.token')
export function ensurePrivateDirectory() {
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  const info = lstatSync(directory)
  if (!info.isDirectory() || info.uid !== process.getuid() || info.mode & 0o077)
    throw Error('PRIVATE_DIRECTORY')
}
export function getToken() {
  const token = process.env.TELEGRAM_BOT_TOKEN
  if (token) return token.trim()
  ensurePrivateDirectory()
  const info = lstatSync(tokenFile)
  if (!info.isFile() || info.uid !== process.getuid() || info.mode & 0o077) throw Error('PRIVATE_FILE')
  return readFileSync(tokenFile, 'utf8').trim()
}
