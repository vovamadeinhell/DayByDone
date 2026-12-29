import { subMonths, parseISO } from 'date-fns'
import { iso, issueKey, today, unique, type Data, type Entry, type Analysis, groupedEvents } from './model'
export const disclaimer =
  'Предложение ИИ. Может быть неточным. Никакие действия не выполняются автоматически.'
export type Idea = { title: string; reason: string; source?: string; minutes: number }
export type Reply = { text: string; sources: Entry[]; suggestion?: boolean }
export interface AIProvider {
  analyze(text: string): Analysis | Promise<Analysis>
  ideas(data: Data): Idea[] | Promise<Idea[]>
  ask(text: string, data: Data): Reply | Promise<Reply>
}
const familiarSkills = [
  'HTML',
  'CSS',
  'Figma',
  'Git',
  'GitHub',
  'Python',
  'JavaScript',
  'TypeScript',
  'React',
  'Node.js',
  'SQL',
  'SQLite',
  'REST API',
  'GigaChat',
  'Telegram Mini Apps',
  'SVG',
  'Excel',
  'PowerPoint',
  'Photoshop',
  'Illustrator',
  'Notion',
  'Blender',
  'After Effects',
  'Canva',
  'Jira',
  'SEO',
  'SMM',
  'Kotlin',
  'Swift',
  'Tailwind',
  'Docker',
  'Vue',
  'Next.js',
]
const patterns = [
  [/презентац|доклад|выступил/, 'Презентации'],
  [/макет|прототип/, 'Прототипирование'],
  [/переговор|встреч[ау]|созвон/, 'Коммуникация'],
  [/стать[юя]|копирайт/, 'Копирайтинг'],
  [/редактир/, 'Редактура'],
  [/маркетинг|реклам/, 'Маркетинг'],
  [/интервью|опрос/, 'Исследования'],
  [/аналити[кч]|анализ данных/, 'Аналитика'],
  [/пров[её]л урок/, 'Преподавание'],
  [/тестиров|протестир/, 'Тестирование'],
] as const
// Keep the scope of questions and conditions across commas and conjunctions.
const uncertain = /\?(?=$|[\s?!.,;»”")])|(?:^|[^\p{L}\p{N}])(?:если|бы|ли|при условии)(?![\p{L}\p{N}])/iu
const negated = /(?:^|[^\p{L}\p{N}])не(?![\p{L}\p{N}]|\s+только\s)/iu

function analyze(text: string): Analysis {
  const result: Analysis = {
    tasks: [],
    achievements: [],
    skills: [],
    knowledge: [],
    difficulties: [],
    questions: [],
    solutions: [],
    next: [],
  }
  const skillSources: string[] = []
  const sentences = text.replace(/([.!?;])\s+/g, '$1\n').split(/\n+/)
  const parts = sentences.flatMap((sentence) => {
    if (uncertain.test(sentence)) return [sentence]
    return sentence.split(
      /,\s*(?:но|зато|а ещё)\s+|(?:,\s+|\s+и\s+)(?=(?:научил|изучил|узнал|решил|понял|завтра|исправил|сделал|не\s|закончил))/i,
    )
  })
  for (const sentence of parts) {
    const line = sentence
      .trim()
      .replace(/^[-•]\s*/, '')
      .replace(/[.!;]+$/, '')
      .trim()
    if (!line) continue
    const item = line[0].toUpperCase() + line.slice(1)
    if (
      uncertain.test(line) ||
      negated.test(line) ||
      /остал[оаи]|ещ[ёе] нужно|непонятно|отложил|застрял|^как /i.test(line)
    ) {
      result.questions.push(item)
      continue
    }
    if (/завтра|планирую|хочу |предстоит|следующи[йм] шаг|нужно будет/i.test(line)) {
      result.next.push(item)
      continue
    }
    skillSources.push(line)
    if (
      /исправил|решил (?:проблем|вопрос|ошибк)|починил|устранил|разобрался с ошиб|удалось решить/i.test(line)
    )
      result.solutions.push(item)
    else if (/трудн|ошибк|проблем|сложн|меша[ел]|сбо[йи]/i.test(line)) result.difficulties.push(item)
    else if (/узнал|научил|освоил|разобрал|изуч|понял|прочитал|попробовал|выучил/i.test(line))
      result.knowledge.push(item)
    else if (
      /впервые|перв[ыауое]|запустил|опубликовал|выпустил|завершил проект|защитил|выиграл|получил (?:оффер|сертификат)/i.test(
        line,
      )
    ) {
      result.achievements.push(item)
      result.tasks.push(item)
    } else if (
      /сделал|подготовил|сверстал|создал|подключил|пров[её]л|написал|обновил|собрал|добавил|закончил|выполнил|помог|нарисовал|завершил|проверил|отправил|настроил|подготовлен|готов[оа]? /i.test(
        line,
      )
    )
      result.tasks.push(item)
  }
  const lower = skillSources.join(' ').toLowerCase()
  const words = lower.split(/[^a-z0-9.]+/).map((w) => w.replace(/\.$/, ''))
  result.skills.push(
    ...familiarSkills.filter((s) =>
      s.includes(' ') ? lower.includes(s.toLowerCase()) : words.includes(s.toLowerCase()),
    ),
  )
  for (const [re, skill] of patterns) if (re.test(lower)) result.skills.push(skill)
  for (const key of Object.keys(result) as (keyof Analysis)[]) result[key] = unique(result[key])
  return result
}
export function activeQuestions(data: Data) {
  return data.entries.flatMap((entry) =>
    entry.questions.flatMap((title) => {
      const key = issueKey(entry.id, title),
        issue = data.issues[key]
      return ['solved', 'dismissed'].includes(issue?.status) ? [] : [{ entry, title, key, issue }]
    }),
  )
}
function ideas(data: Data, confirmedOnly = false) {
  if (!data.profile.ai || !data.profile.ideas) return []
  const recent = data.entries.filter((e) => !e.rest).slice(0, 12)
  const options: Idea[] = []
  const active = data.projects.filter((p) => !p.end)
  const goal = data.profile.goals.find((g) => !g.done)
  recent.forEach((e) =>
    e.next.forEach((title) =>
      options.push({
        title,
        source: e.id,
        reason: 'Этот шаг есть в твоей записи' + (e.project ? ' по проекту «' + e.project + '».' : '.'),
        minutes: 15,
      }),
    ),
  )
  if (!confirmedOnly) {
    for (const q of activeQuestions(data).slice(0, 3))
      options.splice(1, 0, {
        title: 'Записать два варианта ответа на вопрос «' + q.title + '»',
        reason: 'Этот вопрос ещё открыт. Короткий список поможет выбрать следующий шаг.',
        source: q.entry.id,
        minutes: 10,
      })
    if (goal)
      options.push({
        title: 'Выбрать один шаг к цели «' + goal.title + '» и описать ожидаемый результат',
        minutes: 10,
        reason: 'Ты указал эту цель в профиле.',
      })
    for (const p of active)
      options.push({
        title: 'Собрать три примера работы над проектом «' + p.name + '»',
        minutes: 20,
        reason: 'Проект ещё в работе. Так будет легче описать свой вклад.',
      })
    const skill = recent.flatMap((e) => e.skills)[0]
    if (skill)
      options.push({
        title: 'Составить короткую памятку по навыку «' + skill + '»',
        reason: 'Этот навык встречается в последних записях.',
        minutes: 15,
        source: recent.find((e) => e.skills.includes(skill))?.id,
      })
    if (recent[0] && !options.length)
      options.push({
        title: 'Выбрать один результат дня и записать, что помогло его получить',
        reason: 'В последней записи пока нет намеченного следующего шага.',
        source: recent[0].id,
        minutes: 5,
      })
    if (data.profile.profession)
      options.push({
        title: 'Выбрать один рабочий приём и разобрать его на свежем примере',
        reason: 'Так у тебя появится пример практики по направлению «' + data.profile.profession + '».',
        minutes: 10,
      })
  }
  const excluded = new Set([
    ...data.plan,
    ...data.dismissed,
    ...data.entries.flatMap((e) => [...e.tasks, ...e.achievements, ...e.solutions]),
  ])
  return options.filter(
    (it, i) => options.findIndex((x) => x.title === it.title) === i && !excluded.has(it.title),
  )
}
export const prompts = [
  'Чему я научился за последний месяц?',
  'Что я постоянно откладываю?',
  'Какие проекты я не закончил?',
  'Что можно добавить в портфолио?',
  'Какие проблемы у меня повторяются?',
  'Чем можно заняться завтра?',
]
function ask(text: string, data: Data): Reply {
  const question = text.toLowerCase()
  const since = /(месяц|30 дн)/.test(question) ? iso(subMonths(parseISO(today()), 1)) : ''
  const entries = data.entries.filter((e) => !e.rest && e.date >= since)
  const empty = {
    text: 'Пока недостаточно данных для ответа. Попробуй указать название проекта или навык из дневника.',
    sources: [],
  }
  if (/завтра|следующ|иде[июя]/.test(question)) {
    const idea = ideas(data)[0]
    return idea
      ? { text: idea.title, sources: entries.filter((e) => e.id === idea.source), suggestion: true }
      : empty
  }
  if (/проект/.test(question) && /незак|не закон|не заверш|открыт|актив|не готов/.test(question)) {
    const names = data.projects.filter((p) => !p.end).map((p) => p.name)
    return {
      text: names.length ? 'В работе — ' + names.join(', ') + '.' : 'В дневнике нет активных проектов.',
      sources: names.flatMap((n) => entries.filter((e) => e.project === n).slice(0, 1)).slice(0, 4),
    }
  }
  const result = (intro: string, items: { entry: Entry; title: string }[]): Reply => {
    const rows = items.filter((v, i) => items.findIndex((x) => x.title === v.title) === i).slice(0, 5)
    return rows.length
      ? {
          text: intro + '\n' + rows.map((x) => '• ' + x.title).join('\n'),
          sources: [...new Set(rows.map((x) => x.entry))],
        }
      : empty
  }
  const lines = (k: keyof Analysis) => entries.flatMap((entry) => entry[k].map((title) => ({ entry, title })))
  if (/науч|узнал|изуч/.test(question)) return result('Из твоих заметок о новых знаниях', lines('knowledge'))
  if (/портфолио|достижен|резюме/.test(question))
    return result('Вот подтверждённые достижения', groupedEvents(entries, 'achievements'))
  if (/отклад|не успе|открыты.*вопрос/.test(question))
    return result(
      'Вижу открытые вопросы. По ним нельзя судить, как часто ты их откладываешь.',
      activeQuestions(data).filter((x) => entries.includes(x.entry)),
    )
  if (/проблем|трудност/.test(question)) {
    const all = lines('difficulties')
    const repeated = all.filter((x) =>
      all.some((y) => x.entry.id !== y.entry.id && x.title.toLowerCase() === y.title.toLowerCase()),
    )
    return repeated.length
      ? result('Повторяются такие формулировки', repeated)
      : result('Точных повторов не нашлось. Вот последние трудности', all)
  }
  if (/задач|сделал/.test(question))
    return result('Последние выполненные задачи', groupedEvents(entries, 'tasks'))
  if (/навык/.test(question)) return result('Ты практиковал эти навыки', lines('skills'))
  const words = question
    .split(/[^a-zа-яё0-9]+/i)
    .filter(
      (w) =>
        w.length > 2 &&
        ![
          'что',
          'как',
          'это',
          'про',
          'мне',
          'мой',
          'для',
          'где',
          'когда',
          'есть',
          'или',
          'был',
          'было',
        ].includes(w),
    )
  return result(
    'Вот что нашлось в дневнике',
    entries
      .filter((e) => words.some((w) => [e.project, e.text, ...e.skills].join(' ').toLowerCase().includes(w)))
      .map((entry) => ({ entry, title: entry.text.slice(0, 200) })),
  )
}
export class DemoAIProvider implements AIProvider {
  analyze = analyze
  ideas = ideas
  ask = ask
}
export const demoAI = new DemoAIProvider()
export const ideasFor = (data: Data) =>
  import.meta.env.MODE === 'telegram' || import.meta.env.MODE === 'bot'
    ? ideas(data, true)
    : demoAI.ideas(data)
