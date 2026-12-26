// The scheduler ticks in UTC. Calendar calculations use the user's local date,
// stored as YYYY-MM-DD, to avoid DST changes shifting the week boundary.
const fixedHours = {
  UTC: 0,
  'Etc/UTC': 0,
  'Europe/Kaliningrad': 2,
  'Europe/Moscow': 3,
  'Europe/Kirov': 3,
  'Europe/Volgograd': 3,
  'Europe/Samara': 4,
  'Europe/Astrakhan': 4,
  'Europe/Saratov': 4,
  'Europe/Ulyanovsk': 4,
  'Asia/Yekaterinburg': 5,
  'Asia/Omsk': 6,
  'Asia/Novosibirsk': 7,
  'Asia/Krasnoyarsk': 7,
  'Asia/Tomsk': 7,
  'Asia/Barnaul': 7,
  'Asia/Novokuznetsk': 7,
  'Asia/Irkutsk': 8,
  'Asia/Yakutsk': 9,
  'Asia/Chita': 9,
  'Asia/Khandyga': 9,
  'Asia/Vladivostok': 10,
  'Asia/Ust-Nera': 10,
  'Asia/Magadan': 11,
  'Asia/Sakhalin': 11,
  'Asia/Srednekolymsk': 11,
  'Asia/Anadyr': 12,
  'Asia/Kamchatka': 12,
}
export function wallClock(zone, now = new Date()) {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: zone || 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(now)
    const t = Object.fromEntries(parts.map((x) => [x.type, x.value]))
    return { date: t.year + '-' + t.month + '-' + t.day, time: t.hour + ':' + t.minute }
  } catch {
    // A bare V8 runtime may lack ICU. Never guess the time for a DST zone.
    const hours = fixedHours[zone || 'UTC']
    if (typeof hours !== 'number') return null
    const iso = new Date(now.getTime() + hours * 3600000).toISOString()
    return { date: iso.slice(0, 10), time: iso.slice(11, 16) }
  }
}
const plusDays = (date, n) =>
  new Date(Date.parse(date + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10)
const weekday = (date) => new Date(date + 'T00:00:00Z').getUTCDay() || 7
const minutes = (time) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5))
export const questionTimes = ['09:00', '09:01', '09:02', '09:03', '09:04']
export function quietAt(profile, time) {
  const { quietStart = '22:00', quietEnd = '08:00' } = profile
  return (
    !!profile.quiet &&
    (quietStart < quietEnd ? time >= quietStart && time < quietEnd : time >= quietStart || time < quietEnd)
  )
}
export function dueFor(profile, now) {
  if (!profile.notifications) return []
  const clock = wallClock(profile.zone, now)
  if (!clock) return []
  const { date, time } = clock
  if (quietAt(profile, time)) return []
  // The previous scheduled run may have caused Telegram to skip a tick.
  const near = (t) => typeof t === 'string' && minutes(time) >= minutes(t) && minutes(time) - minutes(t) < 5
  const slots = []
  if (profile.reminder && profile.days.includes(weekday(date)) && near(profile.time)) slots.push('evening')
  if (profile.morning && near('09:00')) slots.push('morning')
  if (questionTimes.includes(time)) slots.push('questions')
  if (near('10:00')) {
    if (profile.weekly && weekday(date) === 1) slots.push('week')
    if (profile.monthly && date.endsWith('-01')) slots.push('month')
  }
  return slots
}
export function normalize(value) {
  return value
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.!?]+$/, '')
}
const show = (date) => date.split('-').reverse().join('.')
const key = (...parts) => JSON.stringify(parts)
export const solutionId = (entry, title, date = entry.date) =>
  key(
    'solution',
    date,
    entry.project,
    title
      .trim()
      .toLowerCase()
      .replace(/[.!?]+$/, ''),
  )

export function getQuestions({ entries, issues = {} }) {
  return entries.flatMap((entry) =>
    entry.questions.map((title, index) => {
      const id = key(entry.id, title)
      return {
        entry,
        title,
        id,
        issue: issues[id] ?? { status: 'open' },
        questionId: entry.questionIds?.[index] ?? 'legacy-' + index,
      }
    }),
  )
}

// A reported solution may refer to a later diary entry. Keep one event per
// question even when several questions were resolved with the same answer.
export function collectSolutions(entries, questions) {
  const notes = new Map()
  for (const entry of entries) {
    for (const title of entry.solutions) {
      const id = solutionId(entry, title)
      const previous = notes.get(id)
      if (previous) {
        if (previous.sources.at(-1) !== entry) previous.sources.push(entry)
      } else {
        notes.set(id, {
          id,
          title,
          date: entry.date,
          sources: [entry],
          detail: entry.difficulties.join(' · ') || entry.text,
        })
      }
    }
  }
  const referenced = new Set()
  const events = []
  for (const { entry, issue, title: question, id, questionId } of questions) {
    if (issue.status !== 'solved') continue
    const date = issue.solvedAt || entry.date
    const title = issue.solution || question
    const sources = [entry]
    // Older diaries may contain the same solution in an unlinked note.
    const matching = issue.solution && notes.get(solutionId(entry, title, date))
    if (matching) {
      const links = matching.sources.filter((e) => !issue.solutionEntryId || e.id === issue.solutionEntryId)
      if (links.length) referenced.add(matching.id)
      sources.push(...links.filter((e) => e !== entry))
    }
    events.push({
      id: key('answer', entry.id, questionId),
      date,
      title,
      sources,
      issue: id,
      detail: issue.solution ? question : 'Вопрос отмечен как решённый.',
    })
  }
  for (const [id, note] of notes) if (!referenced.has(id)) events.push(note)
  return events
}
export function reportRange(period, day, previous = false) {
  const week = period === 'week'
  const start = week ? plusDays(day, 1 - weekday(day)) : day.slice(0, 7) + '-01'
  const to = previous ? plusDays(start, -1) : day
  const from = previous ? (week ? plusDays(start, -7) : to.slice(0, 7) + '-01') : start
  return { from, to }
}
export function summarize(data, period, day, previous = false) {
  const all = period === 'stats'
  const week = period === 'week'
  const { from, to } = reportRange(period, day, previous)
  const inPeriod = ({ date }) => all || (date >= from && date <= to)
  const rows = data.entries.filter(inPeriod)
  const solved = collectSolutions(data.entries, getQuestions(data)).filter(inPeriod).length
  const title = all
    ? 'За всё время'
    : (week ? 'Итоги недели' : 'Итоги месяца') + ' · ' + show(from) + ' — ' + show(to)
  if (!rows.length && !solved) return title + '\nЗа этот период записей пока нет.'
  const count = (field) =>
    new Set(rows.flatMap((e) => e[field].map((x) => JSON.stringify([e.date, e.project, normalize(x)])))).size
  const result = [
    title,
    'Дней с записями — ' + new Set(rows.map((e) => e.date)).size,
    'Записей — ' + rows.length,
    'Выполненных задач — ' + count('tasks'),
    'Достижений — ' + count('achievements'),
    'Решений — ' + solved,
    'Навыков в практике — ' + new Set(rows.flatMap((e) => e.skills.map(normalize))).size,
  ]
  const minutes = rows.filter((e) => !e.rest).reduce((sum, e) => sum + e.minutes, 0)
  if (minutes) result.push('Время в записях — ' + minutes + ' мин')
  const award = rows.find((e) => e.achievements.length)
  if (award) result.push('Из достижений · ' + show(award.date) + '\n' + award.achievements[0])
  return result.join('\n')
}
export const disclaimer =
  'Предложение ИИ. Может быть неточным. Никакие действия не выполняются автоматически.'
export function suggestion(data) {
  if (!data.profile.ai || !data.profile.ideas) return ''
  const skip = new Set(
    [
      ...data.plan,
      ...data.dismissed,
      ...data.entries.flatMap((e) => [...e.tasks, ...e.achievements, ...e.solutions]),
    ].map(normalize),
  )
  for (const e of data.entries.filter((e) => !e.rest).slice(0, 12)) {
    const title = e.next.find((x) => !skip.has(normalize(x)))
    if (title) return 'Идея из записи за ' + show(e.date) + '\n' + title + '\n' + disclaimer
  }
  return ''
}
