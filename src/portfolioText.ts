import { issueKey, pretty, unique, type Data, type Entry, type Project } from './model'
import { normalize, skillNames } from './milestones'
import { rangeTitle, type Range, type Report } from './insights'

export const formats = [
  'Пункты для резюме',
  'Описание проекта для портфолио',
  'Отчёт для руководителя',
  'Материалы для собеседования',
  'Пост для социальных сетей',
  'Личный отчёт о развитии',
] as const
export type OutputFormat = (typeof formats)[number]
const bullets = (items: string[], question: string) =>
  items.length ? items.map((t) => '- ' + t).join('\n') : '[' + question + ']'
const section = (title: string, items: string[], question: string) =>
  '### ' + title + '\n\n' + bullets(items, question)

type Source = Pick<Entry, 'id' | 'date' | 'project' | 'solutions'> &
  Partial<Pick<Entry, 'questions' | 'tasks' | 'achievements' | 'knowledge' | 'skills' | 'difficulties'>> & {
    planned?: string[]
    solvedOn?: string[]
  }

// Keep the original entry ID for navigation, but only export the solution when
// the question was asked outside the requested period.
export function portfolioSources(data: Data, stats: Report): Source[] {
  const sources = new Map<string, Source>()
  const dismissed = new Set(data.dismissed.map(normalize))
  const plan = new Set(data.plan)
  const planned = new Map<string, string[]>()
  for (const { entryId, title } of data.planSources ?? []) {
    if (plan.has(title) && !dismissed.has(normalize(title))) {
      const items = planned.get(entryId) ?? []
      items.push(title)
      planned.set(entryId, items)
    }
  }
  for (const entry of stats.entries) {
    if (entry.rest) continue
    const { id, date, project, tasks, achievements, skills, difficulties, knowledge } = entry
    sources.set(entry.id, {
      id,
      date,
      project,
      tasks,
      achievements,
      skills,
      difficulties,
      knowledge,
      planned: planned.get(entry.id),
      questions: entry.questions.filter(
        (q) => !['solved', 'dismissed'].includes(data.issues[issueKey(entry.id, q)]?.status),
      ),
      solutions: [],
    })
  }
  for (const { entry, title, date } of stats.solved) {
    if (entry.rest) continue
    const source: Source = sources.get(entry.id) ?? {
      id: entry.id,
      date: entry.date,
      project: entry.project,
      solutions: [],
    }
    source.solutions.push(title)
    if (date !== entry.date) (source.solvedOn ??= []).push(date)
    sources.set(entry.id, source)
  }
  return [...sources.values()]
}

// Only the explicit "Все" selection (null) removes the project restriction.
export function selectedSources(sources: Source[], selected: string[] | null) {
  return selected === null ? sources : sources.filter((entry) => selected.includes(entry.project))
}

// Every assertion comes verbatim from a selected source. Leave blanks as questions.
function describe(name: string, group: Source[], project: Project | undefined, format: OutputFormat) {
  const tasks = unique(group.flatMap((e) => e.tasks ?? []))
  const wins = unique(group.flatMap((e) => e.achievements ?? []))
  const skills = skillNames(group.flatMap((e) => e.skills ?? []))
  const failures = unique(group.flatMap((e) => e.difficulties ?? []))
  const solutions = unique(group.flatMap((e) => e.solutions))
  const knowledge = unique(group.flatMap((e) => e.knowledge ?? []))
  const next = unique(group.flatMap((e) => e.planned ?? []))
  const write = (...lines: string[]) =>
    ['## ' + (name || 'Вне проектов'), ...lines].filter(Boolean).join('\n\n')
  const tools = skills.length ? 'Навыки и инструменты — ' + skills.join(', ') : ''
  const context = '### Контекст\n\n' + (project?.description || '[Для кого и зачем нужен проект?]')
  const challenge = section('Возникшие сложности', failures, 'Что оказалось сложнее всего?')
  const outcome = section('Подтверждённый результат', wins, 'Какой результат можно показать?')
  const contribution = section('Мой вклад', tasks, 'Что именно удалось сделать самостоятельно?')
  const solution = section('Решение', solutions, 'Как удалось справиться?')
  switch (format) {
    case 'Пункты для резюме':
      return write(
        bullets(
          unique([...wins, ...tasks, ...solutions]).slice(0, 5),
          'Какие задачи и результаты стоит отметить?',
        ),
        tools,
      )
    case 'Описание проекта для портфолио':
      return write(
        context,
        '### Задача\n\n[Какую задачу нужно было решить?]',
        contribution,
        section('Использованные инструменты', skills, 'Какие инструменты пригодились?'),
        challenge,
        solution,
        outcome,
      )
    case 'Отчёт для руководителя':
      return write(
        section('Сделано', tasks, 'Какие задачи уже выполнены?'),
        solutions.length ? solution : '',
        outcome,
        section(
          'Оставшиеся вопросы',
          unique(group.flatMap((e) => e.questions ?? [])),
          'Какие вопросы нужно обсудить?',
        ),
        next.length ? section('Запланированные шаги', next, '') : '',
      )
    case 'Материалы для собеседования':
      return write(
        context,
        challenge,
        contribution,
        solution,
        outcome,
        section('Чему это меня научило', knowledge, 'Какой опыт пригодится в будущем?'),
      )
    case 'Пост для социальных сетей':
      return write(
        'Что получилось',
        bullets(
          (wins.length ? wins : tasks.length ? tasks : solutions).slice(0, 3),
          'Чем хочется поделиться?',
        ),
        knowledge.length ? 'Что для меня было новым\n\n' + knowledge[0] : '',
        tools,
      )
    case 'Личный отчёт о развитии':
      return write(
        outcome,
        tools,
        section('Что нового', knowledge, 'Что запомнилось?'),
        section('Как я справляюсь с трудностями', solutions, 'Какие подходы сработали?'),
        section('Запланированные шаги', next, 'Чему уделить время дальше?'),
      )
  }
}

export function portfolioText(
  entries: Source[],
  projects: Project[],
  range: Range,
  format: OutputFormat,
  includeSources = false,
) {
  const groups = new Map<string, Source[]>()
  for (const e of entries) {
    const group = groups.get(e.project) ?? []
    group.push(e)
    groups.set(e.project, group)
  }
  const descriptions = Array.from(groups, ([name, group]) =>
    describe(
      name,
      group,
      projects.find((p) => p.name === name),
      format,
    ),
  )
  const heading = format === 'Пост для социальных сетей' ? 'Мои итоги' : format
  const sections = ['# ' + heading, rangeTitle(range), ...descriptions]
  if (includeSources && entries.length) {
    const dates = entries.map(({ date, solvedOn }, i) => {
      const solved = [...new Set(solvedOn)].map((day) => pretty(day)).join(', ')
      return `${i + 1}. ${pretty(date)}${solved ? ' · Дата решения — ' + solved : ''}`
    })
    sections.push('## Источники\n\n' + dates.join('\n'))
  }
  return sections.join('\n\n')
}
