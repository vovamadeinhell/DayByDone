import { telegramMode } from './telegram'
import { useMemo, useState, type CSSProperties } from 'react'
import { motion, useReducedMotion } from 'motion/react'
import {
  ArrowUpRight,
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  Flag,
  Folder,
  FolderOpen,
  Layers3,
  ListChecks,
  Plus,
  SlidersHorizontal,
  Sparkles,
  Target,
  Trophy,
  Wrench,
  X,
  type LucideIcon,
} from 'lucide-react'
import { changeEntry, useApp } from './store'
import { type Layer, type Entry, emptyEntry, pretty, today, unique } from './model'
import {
  buildJourney,
  directionOf,
  getQuestions,
  allSkills,
  hasSkill,
  type Milestone,
  type Kind,
} from './milestones'
import { Sheet, Empty } from './ui'
import { disclaimer } from './ai'
import { Periods, usePeriod } from './Periods'
import { inside } from './insights'
import {
  Projects,
  ProjectDetail,
  Skills,
  SkillDetail,
  Questions,
  EntryList,
  SkillLinks,
} from './JourneyDetails'
import './journey.css'

const eventTypes: Record<Kind, [string, LucideIcon, string]> = {
  first: ['Первая запись', BookOpen, 'accent'],
  project: ['Старт проекта', FolderOpen, 'blue'],
  finish: ['Проект завершён', Flag, 'success'],
  skill: ['Новый навык', Layers3, 'blue'],
  achievement: ['Достижение', Trophy, 'warning'],
  goal: ['Личная цель', Target, 'success'],
  solution: ['Решение', Wrench, 'success'],
  plan: ['В плане', ListChecks, 'accent'],
  next: [telegramMode ? 'Идея из дневника' : 'Идея ИИ · Демо', Sparkles, 'accent'],
}
const modes = ['Весь путь', 'Достижения', 'По проектам', 'Дальше'] as const
type Mode = (typeof modes)[number]

function ShortcutList() {
  const { data, open } = useApp()
  const n = getQuestions(data).filter(({ issue }) => ['open', 'working'].includes(issue.status)).length
  const items: [LucideIcon, string, Layer['panel'], number][] = [
    [Folder, 'Проекты', 'projects', data.projects.length],
    [Layers3, 'Навыки', 'skills', allSkills(data.entries).length],
    [CircleHelp, 'Вопросы', 'questions', n],
    [Target, 'Мои цели', 'goals', data.profile.goals.length],
    [ListChecks, 'Мой план', 'plan', data.plan.length],
  ]
  return (
    <nav className="jy-shortcuts" aria-label="Разделы пути">
      {items.map(([Icon, label, panel, num]) => (
        <button key={panel} onClick={() => open(panel)}>
          <Icon size={18} />
          {label}
          <span>{num}</span>
          <ChevronRight className="jy-arrow" size={16} />
        </button>
      ))}
    </nav>
  )
}

function FilterSelect({
  label,
  all,
  value,
  options,
  select,
}: {
  label: string
  all: string
  value: string
  options: string[]
  select: (v: string) => void
}) {
  return (
    <label className="field">
      {label}
      <select aria-label={label} value={value} onChange={(e) => select(e.target.value)}>
        <option value="">{all}</option>
        {options.map((item) => (
          <option key={item}>{item}</option>
        ))}
      </select>
    </label>
  )
}

export default function Journey() {
  const { data, open } = useApp()
  const [mode, setMode] = useState<Mode>(modes[0])
  const [filters, showFilters] = useState(false)
  const [skill, setSkill] = useState('')
  const [project, setProject] = useState('')
  const [direction, setDirection] = useState('')
  const period = usePeriod('Всё время')
  const events = useMemo(() => buildJourney(data), [data])
  const skills = allSkills(data.entries)
  const directions = unique(skills.map(directionOf))
  const projects = data.projects.map((p) => p.name)
  const validProject = projects.includes(project) ? project : ''
  const validSkill = skills.includes(skill) ? skill : ''
  const validDirection = directions.includes(direction) ? direction : ''
  const active = [
    validSkill,
    validProject,
    validDirection,
    period.period === 'Всё время' ? '' : period.period,
  ].filter(Boolean)
  const reset = () => {
    setSkill('')
    setProject('')
    setDirection('')
    period.select('Всё время')
  }
  const filtered = events.filter(
    (m) =>
      (!validProject || m.project === validProject) &&
      (!validSkill || hasSkill(m, validSkill)) &&
      (!validDirection || m.skills.some((s) => directionOf(s) === validDirection)) &&
      period.valid &&
      inside(m.date, period.range) &&
      (mode !== 'Достижения' || m.kind === 'achievement' || m.kind === 'goal' || m.kind === 'finish') &&
      (mode !== 'Дальше' || m.status === 'future') &&
      (mode !== 'По проектам' || m.project),
  )
  const future = filtered.filter((m) => m.status === 'future')
  const shown =
    mode === 'Весь путь'
      ? [...future.slice(0, 1), ...filtered.filter((m) => m.status !== 'future')]
      : filtered
  const grouped = [...new Set(filtered.map((m) => m.project))]
  return (
    <div className="jy-shell">
      <div className="between jy-heading">
        <h1>Путь развития</h1>
        <button className="btn small" onClick={() => showFilters(!filters)} aria-expanded={filters}>
          <SlidersHorizontal size={16} />
          Фильтры{active.length ? ' · ' + active.length : ''}
        </button>
      </div>
      <div className="jy-layout">
        <aside className="jy-sidebar">
          <ShortcutList />
          <div className="jy-directions">
            {!!directions.length && (
              <>
                <h3>Направления</h3>
                <div className="chips">
                  {directions.map((name) => (
                    <button
                      key={name}
                      className={validDirection === name ? 'chip active' : 'chip'}
                      aria-pressed={validDirection === name}
                      onClick={() => setDirection(validDirection === name ? '' : name)}
                    >
                      {name}
                    </button>
                  ))}
                </div>
              </>
            )}
            <button className="btn w-full" onClick={() => open('achievement')}>
              <Plus size={18} />
              Добавить достижение
            </button>
          </div>
        </aside>
        <div className="jy-map">
          <div className="tabs jy-modes" role="group" aria-label="Режим карты">
            {modes.map((name) => (
              <button
                key={name}
                className={mode === name ? 'active' : ''}
                onClick={() => setMode(name)}
                aria-pressed={mode === name}
              >
                {name}
              </button>
            ))}
          </div>
          {filters && (
            <div className="card stack jy-filters">
              <div className="jy-selects">
                <FilterSelect
                  label="Проект"
                  all="Все проекты"
                  options={projects}
                  value={validProject}
                  select={setProject}
                />
                <FilterSelect
                  label="Навык"
                  all="Все навыки"
                  options={skills}
                  value={validSkill}
                  select={setSkill}
                />
                <FilterSelect
                  label="Направление"
                  all="Все направления"
                  options={directions}
                  value={validDirection}
                  select={setDirection}
                />
              </div>
              <Periods {...period} />
              <div className="between">
                <button className="link" onClick={reset}>
                  Сбросить
                </button>
                <button
                  className="btn primary small"
                  onClick={() => showFilters(false)}
                  disabled={!period.valid}
                >
                  Показать
                </button>
              </div>
            </div>
          )}
          {!!active.length && !filters && (
            <div className="chips">
              <span className="small muted">{active.join(' · ')}</span>
              <button className="link small" onClick={reset}>
                Сбросить <X size={14} />
              </button>
            </div>
          )}
          {mode === 'Дальше' && (
            <div className="chips">
              <button className="chip" onClick={() => open('plan')}>
                <ListChecks size={16} />
                Мой план
              </button>
              {data.profile.ai && data.profile.ideas && (
                <button className="chip" onClick={() => open('ideas')}>
                  <Sparkles size={16} />
                  {telegramMode ? 'Идеи из дневника' : 'Идеи ИИ · Демо'}
                </button>
              )}
            </div>
          )}
          {!shown.length ? (
            <Empty
              title={
                active.length
                  ? 'Подходящих этапов пока нет'
                  : mode === 'Весь путь'
                    ? 'Здесь начнётся твой путь'
                    : mode === 'Дальше'
                      ? 'В плане пока нет шагов'
                      : mode === 'По проектам'
                        ? 'Проектов пока нет'
                        : 'Первые достижения впереди'
              }
              text={
                active.length
                  ? 'Попробуй изменить период или фильтры.'
                  : mode === 'Весь путь'
                    ? 'Добавь первую запись, чтобы увидеть её на карте.'
                    : undefined
              }
            >
              <button
                className="btn"
                onClick={
                  active.length
                    ? reset
                    : () =>
                        open(
                          mode === 'Дальше'
                            ? 'plan'
                            : mode === 'По проектам'
                              ? 'projects'
                              : mode === 'Достижения'
                                ? 'achievement'
                                : 'editor',
                        )
                }
              >
                {active.length
                  ? 'Сбросить фильтры'
                  : mode === 'Дальше'
                    ? 'Открыть план'
                    : mode === 'По проектам'
                      ? 'Мои проекты'
                      : mode === 'Достижения'
                        ? 'Добавить достижение'
                        : 'Записать день'}
              </button>
            </Empty>
          ) : mode === 'По проектам' ? (
            grouped.map((name, index) => {
              const rows = filtered.filter((m) => m.project === name)
              return (
                <details key={name} className="jy-group" open={index === 0 || !!validProject}>
                  <summary>
                    <Folder size={18} />
                    <strong>{name}</strong>
                    <span className="muted">{rows.length}</span>
                    <ChevronDown size={18} />
                  </summary>
                  <button className="link small" onClick={() => open('project', name)}>
                    Открыть проект <ArrowUpRight size={15} />
                  </button>
                  <Timeline events={rows} />
                </details>
              )
            })
          ) : (
            <>
              {mode === 'Весь путь' && future.length > 1 && (
                <button className="link small jy-more" onClick={() => setMode('Дальше')}>
                  Все следующие шаги ({future.length}) <ChevronRight size={16} />
                </button>
              )}
              <Timeline events={shown} />
            </>
          )}
          {!!shown.length && (
            <button className="btn w-full jy-add" onClick={() => open('achievement')}>
              <Plus size={16} />
              Добавить достижение
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

// A connector consists of two half-curves. Both meet at the same x and slope,
// even when one side grows taller to fit multiline text.
const lane = [38, 68, 46, 29, 61, 50]
const x = (i: number) => lane[i % lane.length]
function Connector({ index, upper = false, future }: { index: number; upper?: boolean; future: boolean }) {
  const start = x(index)
  const end = x(index + 1)
  const mid = (start + end) / 2
  const d = upper
    ? 'M ' + mid + ' 0 C ' + end + ' 50 ' + end + ' 50 ' + end + ' 100'
    : 'M ' + start + ' 0 C ' + start + ' 50 ' + start + ' 50 ' + mid + ' 100'
  const reduced = useReducedMotion()
  return (
    <svg
      className={'jy-segment ' + (upper ? 'jy-upper' : 'jy-lower')}
      viewBox="0 0 100 100"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <motion.path
        d={d}
        fill="none"
        vectorEffect="non-scaling-stroke"
        stroke="currentColor"
        strokeDasharray={future ? '4 6' : undefined}
        strokeWidth={future ? 2 : 2.5}
        strokeLinecap="round"
        initial={reduced || future ? false : { pathLength: 0 }}
        whileInView={future || reduced ? undefined : { pathLength: 1 }}
        viewport={{ once: true }}
        transition={{ duration: 0.35, ease: 'easeOut' }}
      />
    </svg>
  )
}

function Timeline({ events }: { events: Milestone[] }) {
  const { open } = useApp()
  return (
    <ol className="jy-track">
      {events.map((m, i) => {
        const [name, Icon, color] = eventTypes[m.kind]
        const future = m.status === 'future'
        const showProject = m.project && !['finish', 'project'].includes(m.kind)
        const tags = [showProject && m.project, ...(m.kind === 'skill' ? [] : m.skills.slice(0, 2))].filter(
          Boolean,
        )
        const style = { '--tone': 'var(--' + color + ')', '--pos': x(i) + '%' } as CSSProperties
        return (
          <li key={m.id} style={style} className={'jy-stop jy-' + m.status}>
            <div className="jy-rail" aria-hidden="true">
              {i > 0 && <Connector index={i - 1} upper future={events[i - 1].status === 'future'} />}
              {i < events.length - 1 && <Connector index={i} future={future} />}
            </div>
            <button onClick={() => open('milestone', m.id)}>
              <span className="jy-stop-icon">
                <i className="jy-node">
                  <Icon size={21} />
                </i>
              </span>
              <span className="jy-event">
                <span className="jy-meta">
                  {m.kind !== 'first' && <span>{name}</span>}
                  {m.status === 'current' && <b>Сейчас</b>}
                  {!future && (
                    <time dateTime={m.date}>
                      {pretty(m.date, m.date.slice(0, 4) === today().slice(0, 4) ? 'd MMMM' : 'd MMM yyyy')}
                    </time>
                  )}
                </span>
                <strong>{m.title}</strong>
                {!!tags.length && <span className="jy-tags">{tags.join('  ·  ')}</span>}
                {m.kind === 'next' && <span className="jy-disclaimer">{disclaimer}</span>}
              </span>
              <ChevronRight className="jy-arrow" size={16} />
            </button>
          </li>
        )
      })}
    </ol>
  )
}

function MilestoneDetail({ id }: { id: string }) {
  const { data, open, update, close, toast } = useApp()
  const m = buildJourney(data).find((item) => item.id === id)
  const [title, setTitle] = useState<string>()
  if (!m) return <Missing />
  const [name, Icon, color] = eventTypes[m.kind]
  const next = m.kind === 'next'
  const future = m.status === 'future'
  const stamp = m.kind === 'finish' ? data.projects.find((p) => p.name === m.project)?.start : undefined
  async function complete(event: Milestone) {
    if (!title?.trim()) return
    const e: Entry = {
      ...emptyEntry(),
      text: title.trim(),
      achievements: [title.trim()],
      skills: event.skills,
      project: event.project,
    }
    if (
      !(await update({
        ...changeEntry(data, e.id, e),
        plan: data.plan.filter((t) => t !== event.title),
        dismissed: unique([...data.dismissed, event.title]),
      }))
    )
      return
    close()
    toast('Достижение добавлено в дневник и на карту')
  }
  return (
    <Sheet title="Этап пути">
      <div className="stack jy-detail" style={{ '--tone': 'var(--' + color + ')' } as CSSProperties}>
        <div className="row">
          <i className="jy-node">
            <Icon size={22} />
          </i>
          <div>
            <strong>{name}</strong>
            <div className="small muted">
              {future ? (
                'Шаг ещё не выполнен'
              ) : (
                <>
                  <Check size={14} /> Подтверждено · {stamp && pretty(stamp, 'd MMM') + ' — '}
                  {pretty(m.date)}
                </>
              )}
            </div>
          </div>
        </div>
        <h2>{m.title}</h2>
        {next && <p className="small muted">{disclaimer}</p>}
        {m.detail && m.detail !== m.title && <p className="jy-text">{m.detail}</p>}
        {m.issue && (
          <button className="link" onClick={() => open('questions', m.issue)}>
            К решённому вопросу <ChevronRight size={16} />
          </button>
        )}
        {m.kind === 'goal' && (
          <button className="link" onClick={() => open('goals')}>
            К моим целям <ChevronRight size={16} />
          </button>
        )}
        {m.project && (
          <button className="btn" onClick={() => open('project', m.project)}>
            <Folder size={17} />
            {m.project}
            <ChevronRight size={16} />
          </button>
        )}
        <SkillLinks names={m.skills} />
        {future &&
          (title === undefined ? (
            <>
              <button className="btn primary" onClick={() => setTitle(m.title)}>
                <Trophy size={18} />
                Отметить как достижение
              </button>
              <button className="btn" onClick={() => (next ? open('ideas', m.title) : open('plan'))}>
                {next ? 'Посмотреть предложение' : 'Открыть мой план'}
              </button>
            </>
          ) : (
            <>
              <label className="field">
                Что удалось сделать?
                <textarea
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  rows={3}
                  maxLength={1000}
                />
              </label>
              <p className="small muted">
                Сегодня в дневнике появится новая запись. Она попадёт на карту, а этот шаг исчезнет из списка
                будущих.
              </p>
              <button disabled={!title.trim()} className="btn primary" onClick={() => complete(m)}>
                Подтвердить достижение
              </button>
              <button className="btn ghost" onClick={() => setTitle(undefined)}>
                Отмена
              </button>
            </>
          ))}
        <EntryList entries={m.sources} />
      </div>
    </Sheet>
  )
}

function Missing() {
  return (
    <Sheet title="Путь развития">
      <Empty title="Этап больше не доступен" text="Связанные записи были изменены или удалены." />
    </Sheet>
  )
}

export function JourneyPanel({ panel, id = '' }: Layer) {
  switch (panel) {
    case 'projects':
      return <Projects />
    case 'project':
      return <ProjectDetail name={id} />
    case 'skills':
      return <Skills />
    case 'skill':
      return <SkillDetail name={id} />
    case 'questions':
      return <Questions selected={id} />
    case 'milestone':
      return <MilestoneDetail id={id} />
    default:
      return null
  }
}
