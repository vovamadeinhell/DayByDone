import { getISODay, parseISO } from 'date-fns'
import type { Data } from './model'

// Respect the user's chosen time zone, even when the browser is travelling.
export function reminderDay(data: Data, now = new Date()) {
  const { profile: p } = data
  if (!p.reminder || !p.days.length) return
  const parts = new Intl.DateTimeFormat('en-GB', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: p.zone,
  }).formatToParts(now)
  const part = (k: string) => parts.find((x) => x.type === k)!.value
  const day = [part('year'), part('month'), part('day')].join('-')
  if (!p.days.includes(getISODay(parseISO(day))) || part('hour') + ':' + part('minute') < p.time) return
  if (data.entries.some((e) => e.date === day)) return
  return day
}
