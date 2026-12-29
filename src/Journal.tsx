import { useRef, useState } from 'react'
import { addMonths, eachDayOfInterval, endOfMonth, getISODay, parseISO, subDays } from 'date-fns'
import {
  BookOpen,
  CalendarDays,
  CalendarPlus,
  ChevronLeft,
  ChevronRight,
  Clock3,
  ExternalLink,
  FilePenLine,
  Folder,
  List,
  PencilLine,
  Pin,
  Plus,
  Search,
  SlidersHorizontal,
  Star,
  Trash2,
  Trophy,
  X,
} from 'lucide-react'
import { useApp } from './store'
import { Empty, Sheet } from './ui'
import { groupedEvents, iso, issueKey, labels, pretty, today, unique, type Entry, type Layer } from './model'
import { disclaimer } from './ai'
import { achievementId, allSkills, hasSkill } from './milestones'
import { allowedLink, entryDate, matches, sections, summary } from './journalLogic'
import { EntryEditor } from './EntryEditor'
import { keepDraft } from './entryDrafts'
import './journal.css'

function dayTitle(date: string) {
  if (date === today()) return 'Сегодня'
  if (date === iso(subDays(new Date(), 1))) return 'Вчера'
  return pretty(date, date.slice(0, 4) === today().slice(0, 4) ? 'd MMMM' : 'd MMMM yyyy')
}

type Groups = Map<string, Entry[]>
function Calendar({
  days,
  month,
  move,
  date,
  select,
}: {
  days: Groups
  month: string
  move: (date: string) => void
  date: string
  select: (date: string) => void
}) {
  const start = parseISO(month + '-01')
  const cells = eachDayOfInterval({ start, end: endOfMonth(start) })
  const now = today()
  return (
    <section className="jd-calendar" aria-label="Календарь записей">
      <div className="between">
        <button
          className="icon-btn"
          disabled={month === '0001-01'}
          aria-label="Предыдущий месяц"
          onClick={() => move(iso(addMonths(start, -1)))}
        >
          <ChevronLeft size={19} />
        </button>
        <h3>{pretty(iso(start), 'LLLL yyyy')}</h3>
        <button
          className="icon-btn"
          disabled={month >= now.slice(0, 7)}
          aria-label="Следующий месяц"
          onClick={() => move(iso(addMonths(start, 1)))}
        >
          <ChevronRight size={19} />
        </button>
      </div>
      <div className="jd-month">
        {['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'].map((label) => (
          <span key={label}>{label}</span>
        ))}
        {cells.map((day, i) => {
          const key = iso(day)
          const items = days.get(key)
          const mark = items?.some((e) => e.achievements.length) ? 'achievement' : items ? 'recorded' : ''
          return (
            <button
              key={key}
              disabled={key > now}
              style={i ? undefined : { gridColumnStart: getISODay(day) }}
              aria-label={pretty(key) + (items ? ', записей ' + items.length : '')}
              aria-current={key === now ? 'date' : undefined}
              aria-pressed={date === key}
              className={mark}
              onClick={() => select(key === date ? '' : key)}
            >
              {day.getDate()}
            </button>
          )
        })}
      </div>
      <div className="between jd-legend">
        <span>Запись</span>
        <span>Достижение</span>
        <button className="link" onClick={() => select(now)}>
          Сегодня
        </button>
      </div>
    </section>
  )
}

function markEntry(entry: Entry, changes: Partial<Entry>) {
  const { data, update } = useApp.getState()
  const drafts = { ...data.drafts }
  if (drafts[entry.id]) {
    const draft = drafts[entry.id]
    const added = changes.achievements?.filter((title) => !entry.achievements.includes(title))
    drafts[entry.id] = {
      ...draft,
      ...changes,
      achievements: added ? unique([...draft.achievements, ...added]) : draft.achievements,
    }
  }
  return update({ entries: data.entries.map((e) => (e.id === entry.id ? { ...e, ...changes } : e)), drafts })
}

function Favorite({ entry }: { entry: Entry }) {
  return (
    <button
      className="icon-btn jd-fav"
      aria-label={entry.favorite ? 'Убрать из избранного' : 'В избранное'}
      aria-pressed={entry.favorite}
      onClick={() => markEntry(entry, { favorite: !entry.favorite })}
    >
      <Star size={18} fill={entry.favorite ? 'currentColor' : 'none'} />
    </button>
  )
}

function Preview({ entry }: { entry: Entry }) {
  const open = useApp((s) => s.open)
  return (
    <div className="jd-preview">
      <button onClick={() => open('entry', entry.id)}>
        <span className="jd-excerpt">{entry.text}</span>
        {entry.achievements.length > 0 && (
          <span className="jd-award">
            <Trophy size={16} />
            <span>{entry.achievements[0]}</span>
          </span>
        )}
        {(entry.project || entry.skills.length > 0 || entry.minutes > 0) && (
          <span className="jd-tags">
            {entry.project && (
              <span>
                <Folder size={14} />
                <span>{entry.project}</span>
              </span>
            )}
            {entry.minutes > 0 && (
              <span>
                <Clock3 size={14} />
                {entry.minutes} мин
              </span>
            )}
            {entry.skills.length > 0 && (
              <span>
                {entry.skills.slice(0, 2).join(' · ')}
                {entry.skills.length > 2 && ' +' + (entry.skills.length - 2)}
              </span>
            )}
          </span>
        )}
      </button>
      <Favorite entry={entry} />
    </div>
  )
}

function Drafts({ drafts }: { drafts: [string, Entry][] }) {
  const open = useApp((s) => s.open)
  return (
    <>
      {drafts.map(([key, draft]) => (
        <button
          className="jd-draft"
          key={key}
          onClick={() => open(key === 'achievement' ? 'achievement' : 'editor', 'draft:' + key)}
        >
          <FilePenLine size={18} />
          <span>
            <strong>
              Черновик {entryDate.safeParse(draft.date).success && ' · ' + pretty(draft.date, 'd MMMM')}
            </strong>
            <span>{draft.text || draft.achievements[0] || draft.project || 'Продолжить запись'}</span>
          </span>
          <ChevronRight size={16} />
        </button>
      ))}
    </>
  )
}

export default function Journal() {
  const { data, open } = useApp()
  const [calendar, toggleCalendar] = useState(false)
  const [date, setDate] = useState('')
  const [month, setMonth] = useState(today().slice(0, 7))
  const [query, setQuery] = useState('')
  const [project, setProject] = useState('')
  const [skill, setSkill] = useState('')
  const [favorites, setFavorites] = useState(false)
  const [pinned, setPinned] = useState(false)
  const [filters, showFilters] = useState(false)
  const [limit, setLimit] = useState(12)
  const count = [date, project, skill, favorites, pinned].filter(Boolean).length
  function select(value: string) {
    if (value && !entryDate.safeParse(value).success) return
    setDate(value)
    if (value) setMonth(value.slice(0, 7))
  }
  function reset() {
    setQuery('')
    setProject('')
    setSkill('')
    setFavorites(false)
    setPinned(false)
    select('')
    setMonth(today().slice(0, 7))
    setLimit(12)
  }
  const days: Groups = new Map()
  for (const e of data.entries) {
    if (
      (project && e.project !== project) ||
      (skill && !hasSkill(e, skill)) ||
      (favorites && !e.favorite) ||
      (pinned && !e.pinned.length) ||
      !matches(e, query)
    )
      continue
    if (!days.has(e.date)) days.set(e.date, [])
    days.get(e.date)!.push(e)
  }
  const dates = [...days.keys()].filter((key) => (date ? date === key : !calendar || key.startsWith(month)))
  const awards = dates.flatMap((day) =>
    days.get(day)!.flatMap((e) => e.pinned.map((title) => ({ e, title }))),
  )
  const drafts = Object.entries(data.drafts).filter(([key, entry]) => keepDraft(key, entry))
  const skills = allSkills(data.entries).sort((a, b) => a.localeCompare(b, 'ru'))
  const newDay = date || undefined
  const filtered = Boolean(query || project || skill || favorites || pinned)
  return (
    <div className="stack jd-root">
      <div className="between jd-title">
        <h1>Дневник</h1>
        <div className="tabs" role="group" aria-label="Вид дневника">
          <button
            aria-pressed={!calendar}
            className={calendar ? '' : 'active'}
            onClick={() => {
              toggleCalendar(false)
              select('')
            }}
          >
            <List size={17} />
            Список
          </button>
          <button
            aria-pressed={calendar}
            className={calendar ? 'active' : ''}
            onClick={() => toggleCalendar(true)}
          >
            <CalendarDays size={17} />
            Календарь
          </button>
        </div>
      </div>
      <div className="jd-grid">
        <aside className="jd-controls">
          <div className="jd-search">
            <label>
              <Search size={18} />
              <input
                type="search"
                aria-label="Поиск по дневнику"
                placeholder="Поиск по дневнику"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
            <button
              className="icon-btn"
              aria-label="Фильтры"
              aria-expanded={filters}
              onClick={() => showFilters(!filters)}
            >
              <SlidersHorizontal size={18} />
              {count > 0 && <i>{count}</i>}
            </button>
          </div>
          {calendar && (
            <Calendar
              days={days}
              month={month}
              date={date}
              move={(d) => {
                setMonth(d.slice(0, 7))
                setDate('')
              }}
              select={select}
            />
          )}
          <div className={'jd-filters ' + (filters ? 'shown' : '')}>
            <label className="field">
              Перейти к дате
              <input type="date" value={date} max={today()} onChange={(e) => select(e.target.value)} />
            </label>
            <div className="jd-selects">
              <label className="field">
                Проект
                <select value={project} onChange={(e) => setProject(e.target.value)}>
                  <option value="">Все проекты</option>
                  {data.projects.map((p) => (
                    <option key={p.name}>{p.name}</option>
                  ))}
                </select>
              </label>
              <label className="field">
                Навык
                <select value={skill} onChange={(e) => setSkill(e.target.value)}>
                  <option value="">Все навыки</option>
                  {skills.map((s) => (
                    <option key={s}>{s}</option>
                  ))}
                </select>
              </label>
            </div>
            <div className="chips">
              <button
                className={'chip' + (favorites ? ' active' : '')}
                aria-pressed={favorites}
                onClick={() => setFavorites(!favorites)}
              >
                <Star size={15} />
                Избранное
              </button>
              <button
                className={'chip' + (pinned ? ' active' : '')}
                aria-pressed={pinned}
                onClick={() => setPinned(!pinned)}
              >
                <Pin size={15} />
                Закреплённые
              </button>
            </div>
          </div>
          {(count > 0 || query) && (
            <button className="link jd-reset" onClick={reset}>
              <X size={15} />
              Сбросить фильтры
            </button>
          )}
          <button className="btn primary jd-new" onClick={() => open('editor', newDay)}>
            <Plus size={18} />
            Новая запись
          </button>
        </aside>
        <div className="jd-feed stack">
          {drafts.length > 0 && !filtered && !date && <Drafts drafts={drafts} />}
          {awards.length === 1 && (
            <button
              className="jd-pinned"
              aria-label={'Закреплённое достижение «' + awards[0].title + '»'}
              onClick={() => open('entry', awards[0].e.id)}
            >
              <Pin size={16} />
              <span>{awards[0].title}</span>
              <ChevronRight size={16} />
            </button>
          )}
          {awards.length > 1 && (
            <details className="jd-pins">
              <summary>
                <Pin size={16} />
                Закреплённые достижения · {awards.length}
                <ChevronRight size={16} />
              </summary>
              {awards.map(({ e, title }) => (
                <button key={e.id + title} onClick={() => open('entry', e.id)}>
                  <Trophy size={16} />
                  {title}
                </button>
              ))}
            </details>
          )}
          {dates.slice(0, limit).map((day) => {
            const entries = days.get(day)!
            return (
              <section className="jd-day" key={day}>
                <div className="jd-heading">
                  <button onClick={() => open('entry', day)}>
                    <span className="jd-label">{dayTitle(day)}</span>
                    <span className="muted small">{pretty(day, 'EEEE')}</span>
                  </button>
                  <div>
                    {entries.length > 1 && (
                      <button className="link" onClick={() => open('entry', day)}>
                        Итог дня
                      </button>
                    )}
                    <button
                      className="icon-btn"
                      aria-label={'Добавить запись за ' + pretty(day)}
                      onClick={() => open('editor', day)}
                    >
                      <Plus size={19} />
                    </button>
                  </div>
                </div>
                <div className="jd-notes">
                  {entries.map((e) => (
                    <Preview key={e.id} entry={e} />
                  ))}
                </div>
              </section>
            )
          })}
          {limit < dates.length && (
            <button className="btn w-full" onClick={() => setLimit(limit + 12)}>
              Показать ещё
            </button>
          )}
          {!dates.length && (
            <Empty
              title={
                filtered
                  ? 'Записей не найдено'
                  : date
                    ? 'Нет записей за ' + pretty(date, 'd MMMM')
                    : calendar
                      ? 'В этом месяце нет записей'
                      : 'Здесь начнётся твой дневник'
              }
              text={
                filtered
                  ? 'Попробуй другие слова или сбрось фильтры.'
                  : 'Можно начать с одной мысли или небольшого успеха.'
              }
            >
              {!filtered && (
                <button
                  className="btn primary"
                  onClick={() =>
                    open(
                      'editor',
                      newDay ?? (calendar && month !== today().slice(0, 7) ? month + '-01' : undefined),
                    )
                  }
                >
                  <CalendarPlus size={17} />
                  Добавить запись
                </button>
              )}
            </Empty>
          )}
        </div>
      </div>
    </div>
  )
}

const statuses = {
  open: 'Открыто',
  working: 'В процессе',
  solved: 'Решено',
  dismissed: 'Потеряло актуальность',
}

function Results({ entries }: { entries: Entry[] }) {
  const { data, open } = useApp()
  const fields = summary(entries)
  const projects = unique(entries.map((e) => e.project))
  const minutes = entries.reduce((sum, e) => sum + e.minutes, 0)
  return (
    <>
      {(projects.length > 0 || minutes > 0 || entries.some((e) => e.mood)) && (
        <div className="chips">
          {projects.map((p) => (
            <button className="chip" key={p} onClick={() => open('project', p)}>
              <Folder size={14} />
              {p}
            </button>
          ))}
          {minutes > 0 && <span className="muted small">{minutes} мин</span>}
          {unique(entries.map((e) => e.mood)).map((m) => (
            <span className="muted small" key={m}>
              {m}
            </span>
          ))}
        </div>
      )}
      {sections.map((section) => {
        if (!fields[section].length) return null
        if (section === 'next' && data.profile.ai && data.profile.ideas) {
          const visible = fields.next.filter((title) => !data.dismissed.includes(title))
          if (!visible.length) return null
          return (
            <section key={section} className="jd-result">
              <h3>{labels.next}</h3>
              {visible.map((title) => (
                <div key={title}>
                  <div className="jd-linked">
                    <button onClick={() => open('ideas', title)}>
                      {title}
                      <ChevronRight size={16} />
                    </button>
                  </div>
                  <p className="muted small">{disclaimer}</p>
                </div>
              ))}
            </section>
          )
        }
        if (section === 'next') return null
        return (
          <section key={section} className="jd-result">
            <h3>{labels[section]}</h3>
            {section === 'achievements' ? (
              groupedEvents(entries, section).map(({ entry, title }) => {
                const pinned = entry.pinned.includes(title)
                return (
                  <div className="jd-linked" key={entry.id + title}>
                    <button onClick={() => open('milestone', achievementId(entry, title))}>
                      <Trophy style={{ color: 'var(--warning)' }} size={18} />
                      {title}
                      <ChevronRight size={16} />
                    </button>
                    <button
                      className="icon-btn"
                      aria-label={pinned ? 'Открепить достижение' : 'Закрепить достижение'}
                      aria-pressed={pinned}
                      onClick={() =>
                        markEntry(entry, {
                          pinned: pinned ? entry.pinned.filter((s) => s !== title) : [...entry.pinned, title],
                        })
                      }
                    >
                      <Pin size={16} fill={pinned ? 'currentColor' : 'none'} />
                    </button>
                  </div>
                )
              })
            ) : section === 'skills' ? (
              <div className="chips">
                {fields.skills.map((s) => (
                  <button key={s} className="chip" onClick={() => open('skill', s)}>
                    {s}
                  </button>
                ))}
              </div>
            ) : section === 'questions' ? (
              entries.flatMap((e) =>
                e.questions.map((q) => {
                  const id = issueKey(e.id, q)
                  const status = data.issues[id]?.status ?? 'open'
                  return (
                    <div className="jd-linked" key={id}>
                      <button className="between" onClick={() => open('questions', id)}>
                        <span>
                          {q}
                          <br />
                          <span className="muted small">{statuses[status]}</span>
                        </span>
                        <ChevronRight size={16} />
                      </button>
                    </div>
                  )
                }),
              )
            ) : (
              <ul>
                {fields[section].map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ul>
            )}
          </section>
        )
      })}
    </>
  )
}

function Day({ date }: { date: string }) {
  const { data, open } = useApp()
  const entries = data.entries.filter((e) => e.date === date)
  return (
    <Sheet
      title={pretty(date)}
      footer={
        <button className="btn primary w-full" onClick={() => open('editor', date)}>
          <Plus size={17} />
          Добавить запись
        </button>
      }
    >
      <div className="stack jd-details">
        {entries.length ? (
          <>
            <h2>Итог дня</h2>
            <Results entries={entries} />
            <h3>Исходные записи</h3>
            <div className="jd-notes">
              {entries.map((entry) => (
                <Preview key={entry.id} entry={entry} />
              ))}
            </div>
          </>
        ) : (
          <Empty title="В этот день ещё нет записей" />
        )}
      </div>
    </Sheet>
  )
}

function Fragment({ entry }: { entry: Entry }) {
  const { toast } = useApp()
  const text = useRef<HTMLParagraphElement>(null)
  const [fragment, setFragment] = useState<string | null>(null)
  function start() {
    const selected = window.getSelection()
    const valid =
      selected?.rangeCount && text.current?.contains(selected.getRangeAt(0).commonAncestorContainer)
    setFragment(valid ? selected.toString().trim() : entry.text.split(/[.!?\n]/)[0])
  }
  async function add() {
    if (unique([...entry.achievements, fragment ?? '']).length === entry.achievements.length) {
      toast('Такое достижение уже есть')
      return
    }
    if (!fragment || !(await markEntry(entry, { achievements: [...entry.achievements, fragment.trim()] })))
      return
    setFragment(null)
    toast('Достижение добавлено на карту')
  }
  return (
    <div className="jd-original">
      <p ref={text}>{entry.text}</p>
      {fragment === null ? (
        <button className="link" onMouseDown={(e) => e.preventDefault()} onClick={start}>
          <Trophy size={15} />
          Выделить достижение
        </button>
      ) : (
        <div className="stack">
          <label className="field">
            Оставь только нужный фрагмент
            <textarea rows={3} value={fragment} onChange={(e) => setFragment(e.target.value)} />
          </label>
          <div className="chips">
            <button className="btn primary small" disabled={!fragment.trim()} onClick={add}>
              Добавить достижение
            </button>
            <button className="btn ghost small" onClick={() => setFragment(null)}>
              Отмена
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

function Detail({ entry }: { entry: Entry }) {
  const { data, layers, deleteEntry, open, close, toast } = useApp()
  async function remove() {
    if (!window.confirm('Удалить запись и её связи с картой развития? Это нельзя отменить.')) return
    if (!(await deleteEntry(entry.id))) return
    close()
    toast('Запись удалена')
  }
  const more =
    !layers.some((l) => l.panel === 'entry' && l.id === entry.date) &&
    data.entries.some((e) => e.date === entry.date && e.id !== entry.id)
  return (
    <Sheet
      title={pretty(entry.date)}
      footer={
        <div className="between">
          <button className="btn" onClick={() => open('editor', entry.id)}>
            <PencilLine size={16} />
            Редактировать
          </button>
          <button className="icon-btn" aria-label="Удалить запись" onClick={remove}>
            <Trash2 size={18} />
          </button>
        </div>
      }
    >
      <div className="stack jd-details">
        <div className="between">
          <h3>Исходный текст</h3>
          <Favorite entry={entry} />
        </div>
        <Fragment entry={entry} />
        {entry.links
          .filter((link) => allowedLink.safeParse(link).success)
          .map((link) => (
            <a className="link" href={link} key={link} target="_blank" rel="noopener noreferrer">
              <ExternalLink size={16} />
              {link}
            </a>
          ))}
        <Results entries={[entry]} />
        {more && (
          <button className="btn" onClick={() => open('entry', entry.date)}>
            <BookOpen size={17} />
            Итог дня
          </button>
        )}
      </div>
    </Sheet>
  )
}

export function JournalPanel(layer: Layer) {
  const entry = useApp((s) => s.data.entries.find((e) => e.id === layer.id))
  if (layer.panel !== 'entry') return <EntryEditor {...layer} />
  if (entry) return <Detail entry={entry} />
  if (layer.id && entryDate.safeParse(layer.id).success) return <Day date={layer.id} />
  return (
    <Sheet title="Дневник">
      <Empty title="Запись удалена" />
    </Sheet>
  )
}
