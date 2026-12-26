import { addDays, parseISO } from 'date-fns'
import { questionTimes, quietAt, wallClock } from '../tgcloud/lib/botTime.js'
import { iso, type Profile } from './model'

export function reminderWindow(profile: Profile, telegram: boolean, now = new Date()) {
  const clock = telegram ? wallClock(profile.zone, now) : null
  const day = clock?.date ?? iso(now)
  const local = { day, earliest: day, time: undefined }
  if (!telegram) return { ...local, note: 'Демо не отправляет уведомления.' }
  if (!profile.notifications)
    return { ...local, note: 'Для сообщений от бота разреши уведомления в настройках.' }
  if (!clock)
    return { ...local, note: 'Проверь часовой пояс в настройках. Бот не сможет отправить сообщение.' }
  const time = questionTimes.find((minute) => !quietAt(profile, minute))
  if (!time)
    return {
      ...local,
      note: 'Тихие часы перекрывают отправку в 09:00. Напоминание будет только в приложении.',
    }
  // The bot sends one grouped notice per day. Its retry window is not a new slot.
  const earliest = clock.time >= time ? iso(addDays(parseISO(day), 1)) : day
  return { day, earliest, time, note: `Бот напомнит в ${time} по времени ${profile.zone}.` }
}
