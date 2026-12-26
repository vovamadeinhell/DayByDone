import { cache, kv, tasks } from 'sdk'
import { readAIConsent, readUserIfPresent, listUsers } from '../lib/repository.js'
import { dueFor, suggestion, summarize, wallClock, reportRange } from '../lib/botTime.js'
import { send } from '../lib/bot.js'

const pageSize = 12
function notice(type, data, date) {
  if (type === 'evening') {
    if (data.entries.some((e) => e.date === date)) return
    return ['Как прошёл твой день? Если хочешь, ответь на это сообщение или открой дневник.', 'editor']
  }
  if (type === 'morning') {
    const idea = suggestion(data)
    return idea ? [idea, 'ideas'] : ['Доброе утро! Что хочется попробовать сегодня?', 'home']
  }
  if (type === 'questions') {
    const due = Object.values(data.issues).filter(
      (q) => q.remind === date && (q.status === 'open' || q.status === 'working'),
    ).length
    if (!due) return
    return ['Напоминание об открытых вопросах · ' + due, 'questions']
  }
  const { from } = reportRange(type, date, true)
  return [summarize(data, type, date, true), (type === 'week' ? 'week_' : 'wrapped_') + from]
}

async function deliver(id) {
  // Recheck opt-in immediately before sending, even for a queued retry.
  const account = await readUserIfPresent(id)
  if (!account) return
  const { data } = account
  const now = new Date()
  const slots = dueFor(data.profile, now)
  if (!slots.length) return
  const { date } = wallClock(data.profile.zone, now)
  for (const slot of slots) {
    const result = notice(slot, data, date)
    if (!result) continue
    const key = 'bot:delivered:' + id + ':' + date + ':' + slot
    if (!(await cache.add(key, true, { ttl: 172800 }))) continue
    try {
      await send(id, ...result)
    } catch (e) {
      // Retry only confirmed rate-limit rejections, not ambiguous network errors.
      if (e?.code === 429) {
        await cache.delete(key)
        throw e
      }
    }
  }
}

// An explicitly requested message goes through the reminder queue but must
// never advance the normal sweep or consume a daily delivery slot.
async function testNotification({ id, revision, update }) {
  if (!Number.isSafeInteger(id) || id < 1 || !Number.isSafeInteger(update)) return
  const pending = await kv.compareAndSwap('bot:checkPending:' + id, update, 'sent', { ttl: 1 })
  if (!pending.ok) return
  const current = await readAIConsent(id)
  if (!current || current.revision !== revision) return
  await send(id, 'Тестовое напоминание от DayByDone. Расписание не изменилось.', 'settings')
}

export default async function reminders({ cursor = 0, retries = 0, test } = {}) {
  if (test) return testNotification(test)
  const users = await listUsers(cursor, pageSize)
  for (const { id, profile } of users) {
    if (dueFor(profile, new Date()).length) {
      try {
        await deliver(id)
      } catch (e) {
        if (e?.code === 429 && retries < 2) {
          const delay = Math.min(3600, Math.max(1, Math.ceil(e.parameters?.retry_after || 10)))
          await tasks.enqueue('reminders', { cursor, retries: retries + 1 }, { delay })
          return
        }
      }
    }
    cursor = id
  }
  if (users.length === pageSize) await tasks.enqueue('reminders', { cursor })
}
