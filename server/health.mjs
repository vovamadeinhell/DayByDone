// A getUpdates request can spend 25 seconds waiting and 15 more on transport.
// Completed messages provide progress while a long batch is still in flight.
const staleAfter = 90_000
const warnEvery = 60_000

// No exception, request, path, identifier or user data enters this monitor.
// Only the public boolean result is exposed. The fixed labels stay in host logs.
export function createHealth({ db, backupFresh, now = Date.now, log = console }) {
  const incidents = new Map()
  function track(label, ok) {
    const incident = incidents.get(label)
    if (ok) {
      if (incident) {
        log.info(`DayByDone · ${label} · работа восстановлена. Число сбоев — ${incident.count}.`)
        incidents.delete(label)
      }
      return true
    }
    const current = incident ?? { count: 0, warnedAt: -Infinity }
    current.count++
    if (now() - current.warnedAt >= warnEvery) {
      current.warnedAt = now()
      log.warn(`DayByDone · ${label} · сбой. Всего с начала инцидента — ${current.count}.`)
    }
    incidents.set(label, current)
    return false
  }

  let heartbeat, progress
  async function ready() {
    if (heartbeat === undefined) return false
    const elapsed = now() - (progress ?? heartbeat)
    const polling = track('Приём обновлений Telegram', elapsed >= 0 && elapsed < staleAfter)
    let database = false
    try {
      // Check real tables, including an empty diary. Never return row contents.
      await db.get('SELECT 1 FROM users UNION ALL SELECT 1 FROM journal_entries LIMIT 1')
      database = true
    } catch {}
    track('Чтение SQLite', database)
    let backup = !backupFresh
    if (backupFresh) {
      try {
        backup = (await backupFresh()) === true
      } catch {}
      track('Свежесть резервной копии', backup)
    }
    return polling && database && backup
  }

  return {
    ready,
    pollSuccess() {
      progress = undefined
      heartbeat = now()
      track('Приём обновлений Telegram', true)
    },
    batchProgress() {
      progress = now()
    },
    pollFailure() {
      // A failing batch can replay its successful prefix. Replays must not
      // keep an unhealthy poller green indefinitely.
      progress = undefined
      if (heartbeat === undefined || now() - heartbeat >= staleAfter)
        track('Приём обновлений Telegram', false)
    },
    pollStopped() {
      heartbeat = progress = undefined
    },
    apiResult(name, ok) {
      track(name === 'assistant' ? 'Запросы к ИИ' : 'API дневника', ok)
    },
    pageResult(ok) {
      track('Стартовая страница Mini App', ok)
    },
  }
}
