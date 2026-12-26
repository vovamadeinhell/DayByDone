import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { directory } from '../server/paths.mjs'
import { checkPrivate, snapshotDiary } from '../server/backup.mjs'

const errors = {
  SOURCE: 'В папке DayByDoneDemo должна быть ровно одна база бота.',
  PRIVATE: 'Проверь владельца, права и отсутствие ссылок. Для папок нужны права 0700, для файлов 0600.',
  CHECK: 'Копия не прошла проверку целостности или схемы SQLite.',
  EEXIST: 'Копия с таким именем уже существует. Повтори команду.',
}

async function main() {
  process.umask(0o077)
  checkPrivate(directory, true)
  const files = readdirSync(directory).filter((name) => /^bot-\d+\.sqlite$/.test(name))
  if (files.length !== 1) throw Error('SOURCE')
  const source = join(directory, files[0])
  const name = await snapshotDiary(source)
  console.log('Копия SQLite проверена и сохранена в папке DayByDoneDemo/backups под именем ' + name)
}

main().catch((error) => {
  console.error(
    errors[error.code] ??
      errors[error.message] ??
      'Не удалось создать копию SQLite. Проверь место на диске и доступ к файлам.',
  )
  process.exitCode = 1
})
