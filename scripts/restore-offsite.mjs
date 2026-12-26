import { resolve } from 'node:path'
import { restoreOffsite } from '../server/offsite.mjs'

process.umask(0o077)
const [source, target] = process.argv.slice(2)
if (process.argv.length !== 4 || !source || !target?.endsWith('.sqlite')) {
  console.error('Использование: node scripts/restore-offsite.mjs копия.dbd новый-файл.sqlite')
  process.exitCode = 1
} else {
  try {
    const { users, entries } = restoreOffsite(resolve(source), resolve(target))
    console.log(
      'Копия проверена и восстановлена в новый файл. Профилей — ' + users + ', записей — ' + entries + '.',
    )
  } catch (error) {
    const messages = {
      OFFSITE_CONFIG: 'Проверь DAYBYDONE_OFFSITE_KEY. Для восстановления нужен исходный ключ.',
      EXISTS: 'Целевой файл или служебные файлы SQLite уже существуют. Выбери новое имя.',
      PRIVATE: 'Для восстановления нужна отдельная личная папка с правами 0700.',
    }
    console.error(
      messages[error.message] ||
        'Не удалось проверить и восстановить копию. Проверь файлы, ключ, права и свободное место.',
    )
    process.exitCode = 1
  }
}
