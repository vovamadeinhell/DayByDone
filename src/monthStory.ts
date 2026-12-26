import { pretty, unique, type Data, type Panel } from './model'
import { monthRange, report } from './insights'
import { normalize } from './milestones'

type Detail = { text: string; note?: string; panel?: Panel; id?: string }
export type Story = {
  title: string
  count: number
  caption: string
  details: Detail[]
  publicTitle: string
  publicMetric?: { count: number; caption: string }
  disclaimer?: boolean
}

export function stories(data: Data, month: string): Story[] {
  const stats = report(data, monthRange(month))
  const { metrics, entries, projects, achievements, skills, solved, completed } = stats
  if (!entries.length && !solved.length && !completed.length) return []
  const pinned = achievements.find((a) => a.entry.pinned.includes(a.title))
  const favorite = achievements.find((a) => a.entry.favorite)
  const main = pinned || favorite || achievements[0]
  const ideas = data.profile.ai && data.profile.ideas
  const excluded = new Set([...data.dismissed, ...data.plan].map(normalize))
  const directions = ideas
    ? unique(entries.flatMap((e) => e.next)).filter((item) => !excluded.has(normalize(item)))
    : []
  const upcoming = directions.length
    ? directions
    : data.profile.goals.filter((g) => !g.done).map((g) => g.title)
  return [
    {
      title: 'Твой месяц в DayByDone',
      count: metrics.entries,
      caption: 'Записей в дневнике',
      details: [],
      publicTitle: 'Месяц в DayByDone',
    },
    {
      title: 'Ритм месяца',
      count: metrics.days,
      caption: 'Дней с записями',
      publicTitle: 'Ритм месяца',
      details: [
        { text: 'Выполнено задач — ' + metrics.tasks },
        { text: 'Проектов в работе за месяц — ' + projects.filter((p) => p.name).length },
      ],
    },
    {
      title: 'Главные достижения',
      count: metrics.achievements,
      caption: 'Подтверждено за месяц',
      publicTitle: 'Мои достижения',
      details: achievements.length
        ? achievements.slice(0, 3).map((a) => ({
            text: a.title,
            note: pretty(a.entry.date, 'd MMM'),
            panel: 'entry',
            id: a.entry.id,
          }))
        : [{ text: 'Достижения в этом месяце пока не отмечены.' }],
    },
    {
      title: 'В фокусе',
      count: skills.length,
      caption: 'Навыков в практике',
      publicTitle: 'В фокусе',
      details: skills.length
        ? skills.slice(0, 3).map((s) => ({ text: s.name, note: s.days + ' дн.', panel: 'skill', id: s.name }))
        : [{ text: 'Добавь навыки к записям, чтобы увидеть дни практики.' }],
    },
    {
      title: 'Решения месяца',
      count: metrics.solved,
      caption: 'Решённых вопросов',
      publicTitle: 'Решения',
      details: solved.length
        ? solved.slice(0, 2).map((s) => ({ text: s.title, panel: 'entry', id: s.entry.id }))
        : [
            {
              text: metrics.pending
                ? 'Вопросов пока в работе — ' + metrics.pending
                : 'Вопросов в этом месяце не отмечено.',
            },
          ],
    },
    {
      title: 'На финише',
      count: completed.length,
      caption: 'Завершённых проектов',
      publicTitle: 'На финише',
      details: completed.length
        ? completed
            .slice(0, 3)
            .map((p) => ({ text: p.name, note: pretty(p.end!, 'd MMM'), panel: 'project', id: p.name }))
        : [{ text: 'В этом месяце нет отметок о завершении проектов.' }],
    },
    {
      title: pinned ? 'Момент месяца' : favorite ? 'Из избранного' : 'Последнее достижение',
      count: main ? Number(main.entry.date.slice(-2)) : metrics.achievements,
      caption: main ? pretty(main.entry.date, 'MMMM') : 'Достижений за месяц',
      publicTitle: 'Мои результаты',
      publicMetric: { count: metrics.tasks, caption: 'Задач выполнено' },
      details: main
        ? [{ text: main.title, note: main.entry.project, panel: 'entry', id: main.entry.id }]
        : [{ text: 'Закрепи достижение в дневнике, чтобы выделить его в итогах.' }],
    },
    {
      title: 'Что дальше?',
      count: upcoming.length,
      caption: directions.length ? 'Идей из дневника' : 'Личных целей в работе',
      publicTitle: 'Дальше',
      disclaimer: !!directions.length,
      details: upcoming.length
        ? upcoming.slice(0, 2).map((text) => ({ text }))
        : [{ text: 'Чем хочется заняться в следующем месяце?', panel: 'goals' }],
    },
  ]
}

// The PNG renderer receives only aggregate counts and fixed headings, never raw diary text.
export function publicSummary(story: Story, index: number) {
  return {
    title: story.publicTitle,
    count: story.publicMetric?.count ?? story.count,
    caption: story.publicMetric?.caption ?? story.caption,
    index,
  }
}

export const monthTitle = (month: string) => {
  const word = pretty(month, 'LLLL yyyy')
  return word[0].toUpperCase() + word.slice(1)
}
