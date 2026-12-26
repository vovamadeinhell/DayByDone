import { pathToFileURL } from 'node:url'
import { setTimeout as pause } from 'node:timers/promises'

// No Bot API credentials or diary data are needed for this check.
export function healthUrl(site) {
  const url = new URL(site)
  if (url.protocol !== 'https:' || url.href !== url.origin + '/' || url.username || url.password)
    throw Error('SITE')
  return url.origin + '/health'
}

export async function available(site, request = fetch) {
  const endpoint = healthUrl(site)
  try {
    const response = await request(endpoint, {
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
      cache: 'no-store',
      credentials: 'omit',
    })
    if (response.status !== 200 || !response.headers.get('content-type')?.startsWith('application/json')) {
      await response.body?.cancel()
      return false
    }
    return (await response.json())?.ok === true
  } catch {
    return false
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const site = process.env.DAYBYDONE_PUBLIC_URL
  const watch = process.argv[2] === '--watch'
  try {
    if (process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0' || process.argv.length !== (watch ? 3 : 2))
      throw Error('CONFIG')
    let previous
    do {
      const ok = await available(site)
      if (ok !== previous) {
        const report = ok ? console.log : console.error
        report(
          new Date().toISOString(),
          ok ? 'DayByDone доступен.' : 'Сбой DayByDone. Проверь сеть и логи бота.',
        )
        previous = ok
      }
      if (!watch) process.exitCode = ok ? 0 : 1
      else await pause(60000)
    } while (watch)
  } catch {
    console.error(
      'Укажи в DAYBYDONE_PUBLIC_URL корневой HTTPS-адрес, включи проверку TLS и проверь параметры запуска.',
    )
    process.exitCode = 2
  }
}
