import { telegramMode } from './telegram'
import { useState } from 'react'
import { addDays, parseISO, startOfWeek, subWeeks } from 'date-fns'
import { z } from 'zod'
import {
  ArrowUpRight,
  Bell,
  BellOff,
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  CircleCheckBig,
  Clock,
  Folder,
  Layers3,
  PencilLine,
  Plus,
  Trophy,
} from 'lucide-react'
import { useApp } from './store'
import { type Entry, type Project, type Issue, groupedEvents, iso, pretty, today } from './model'
import { allSkills, hasSkill, getQuestions, achievementId, normalize } from './milestones'
import { normalize as skillKey } from '../tgcloud/lib/botTime.js'
import { reminderWindow } from './journeyReminder'
import { dayWord } from './dayWord'
import { Sheet, Empty, Count } from './ui'

export function EntryList({ entries }: { entries: Entry[] }) {
  const { open } = useApp()
  const [expanded, expand] = useState(false)
  if (!entries.length) return null
  return (
    <section className="jy-section">
      <h3>Связанные записи · {entries.length}</h3>
      <div className="jy-list">
        {entries.slice(0, expanded ? undefined : 5).map((e) => (
          <button key={e.id} onClick={() => open('entry', e.id)}>
            <BookOpen size={17} />
            <span>
              <span className="small muted">
                {pretty(e.date)}
                {e.project && ' · ' + e.project}
              </span>
              <span className="jy-preview">{e.text}</span>
            </span>
            <ChevronRight size={16} />
          </button>
        ))}
      </div>
      {entries.length > 5 && (
        <button className="link small" onClick={() => expand(!expanded)}>
          {expanded ? 'Свернуть' : 'Показать все записи'}
        </button>
      )}
    </section>
  )
}

export function SkillLinks({ names }: { names: string[] }) {
  const { open } = useApp()
  if (!names.length) return null
  return (
    <div className="chips">
      {names.map((skill) => (
        <button key={skill} className="chip" onClick={() => open('skill', skill)}>
          {skill}
        </button>
      ))}
    </div>
  )
}

function Achievements({ entries }: { entries: Entry[] }) {
  const { open } = useApp()
  const achievements = groupedEvents(entries, 'achievements')
  return (
    <section className="jy-section">
      <h3>Достижения · {achievements.length}</h3>
      {!achievements.length ? (
        <p className="muted small">Здесь появятся достижения из связанных записей.</p>
      ) : (
        <div className="jy-list">
          {achievements.map(({ entry, title }) => {
            const id = achievementId(entry, title)
            return (
              <button key={id} onClick={() => open('milestone', id)}>
                <Trophy size={18} style={{ color: 'var(--warning)' }} />
                <span>{title}</span>
                <ChevronRight size={16} />
              </button>
            )
          })}
        </div>
      )}
    </section>
  )
}

const urlSchema = z.url({ protocol: /^https?$/ })
const projectPeriod = (p: Project) => pretty(p.start) + ' — ' + (p.end ? pretty(p.end) : 'сейчас')

function ProjectForm({ source, done }: { source?: Project; done: () => void }) {
  const { data, update, toast } = useApp()
  const [draft, setDraft] = useState<Project>(
    source ?? { name: '', start: today(), description: '', url: '' },
  )
  const first = source && data.entries.filter((e) => e.project === source.name).at(-1)?.date
  const max = first ?? source?.end ?? today()
  const conflict = !source && data.projects.some((p) => normalize(p.name) === normalize(draft.name))
  const validURL = !draft.url.trim() || urlSchema.safeParse(draft.url.trim()).success
  const validDate = z.iso.date().safeParse(draft.start).success && draft.start <= max
  const save = async () => {
    if (!validURL || !validDate || conflict || !draft.name.trim()) return
    const p: Project = {
      ...draft,
      manual: true,
      name: draft.name.trim(),
      description: draft.description.trim(),
      url: draft.url.trim(),
    }
    if (
      !(await update({
        projects: source
          ? data.projects.map((old) => (old.name === source.name ? p : old))
          : [p, ...data.projects],
      }))
    )
      return
    done()
    toast(source ? 'Проект обновлён' : 'Проект добавлен на карту')
  }
  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault()
        save()
      }}
    >
      {!source && (
        <label className="field">
          Название проекта
          <input
            value={draft.name}
            onChange={(e) => setDraft({ ...draft, name: e.target.value })}
            required
            maxLength={150}
          />
          {conflict && <span className="small jy-error">Такой проект уже есть.</span>}
        </label>
      )}
      <label className="field">
        Начало работы
        <input
          type="date"
          value={draft.start}
          max={max}
          onChange={(e) => setDraft({ ...draft, start: e.target.value })}
          required
        />
        {!validDate && <span className="small jy-error">Укажи дату не позднее {pretty(max)}.</span>}
      </label>
      <label className="field">
        Описание
        <textarea
          rows={3}
          value={draft.description}
          onChange={(e) => setDraft({ ...draft, description: e.target.value })}
          maxLength={3000}
        />
      </label>
      <label className="field">
        Ссылка на результат
        <input
          type="url"
          placeholder="https://"
          inputMode="url"
          value={draft.url}
          onChange={(e) => setDraft({ ...draft, url: e.target.value })}
        />
        {!validURL && <span className="small jy-error">Нужна ссылка с https:// или http://</span>}
      </label>
      <div className="chips">
        <button
          type="submit"
          className="btn primary"
          disabled={!validURL || !validDate || conflict || !draft.name.trim()}
        >
          {source ? 'Сохранить' : 'Создать проект'}
        </button>
        <button type="button" className="btn ghost" onClick={done}>
          Отмена
        </button>
      </div>
    </form>
  )
}

export function Projects() {
  const { data, open } = useApp()
  const [creating, create] = useState(false)
  const projects = [...data.projects].sort(
    (a, b) => Number(!!a.end) - Number(!!b.end) || b.start.localeCompare(a.start),
  )
  return (
    <Sheet title="Мои проекты">
      <div className="stack jy-detail">
        {creating ? (
          <ProjectForm done={() => create(false)} />
        ) : (
          <button className="btn" onClick={() => create(true)}>
            <Plus size={18} />
            Новый проект
          </button>
        )}
        {!projects.length && !creating && (
          <Empty title="Пока нет проектов" text="Создай проект здесь или укажи его название в записи." />
        )}
        <div className="jy-list">
          {projects.map((p) => (
            <button key={p.name} onClick={() => open('project', p.name)}>
              {p.end ? (
                <CircleCheckBig size={20} style={{ color: 'var(--success)' }} />
              ) : (
                <Folder size={20} />
              )}
              <span>
                <strong>{p.name}</strong>
                <span className="small muted">
                  {p.end ? 'Завершён' : 'В работе'} · {projectPeriod(p)}
                </span>
              </span>
              <ChevronRight size={16} />
            </button>
          ))}
        </div>
      </div>
    </Sheet>
  )
}

export function ProjectDetail({ name }: { name: string }) {
  const { data, open, close, update, toast } = useApp()
  const project = data.projects.find((p) => p.name === name)
  const [editing, edit] = useState(false)
  const [confirm, show] = useState(false)
  if (!project)
    return (
      <Sheet title="Проект">
        <Empty title="Проект больше не связан с записями" />
      </Sheet>
    )
  const p = project
  const entries = data.entries.filter((e) => e.project === name)
  const skills = allSkills(entries)
  const tasks = groupedEvents(entries, 'tasks')
  async function toggle() {
    if (
      !(await update({
        projects: data.projects.map((item) =>
          item.name === name ? { ...item, end: p.end ? undefined : today(), manual: true } : item,
        ),
      }))
    )
      return
    show(false)
    toast(p.end ? 'Проект снова в работе' : 'Завершение отмечено на карте')
  }
  return (
    <Sheet title="Проект">
      <div className="stack jy-detail">
        <div className="between">
          <div>
            <h2>{name}</h2>
            <div className="small muted">
              {p.end ? 'Завершён' : 'В работе'} · {projectPeriod(p)}
            </div>
          </div>
          {!editing && (
            <button className="icon-btn" aria-label="Редактировать проект" onClick={() => edit(true)}>
              <PencilLine size={19} />
            </button>
          )}
        </div>
        {editing ? (
          <ProjectForm source={p} done={() => edit(false)} />
        ) : (
          <>
            {p.description && <p className="jy-text">{p.description}</p>}
            {urlSchema.safeParse(p.url).success && (
              <a className="link" href={p.url} target="_blank" rel="noopener noreferrer">
                Открыть результат <ArrowUpRight size={16} />
              </a>
            )}
            {confirm ? (
              <div className="stack jy-subtle">
                <p>
                  {p.end
                    ? 'Убрать отметку о завершении с карты?'
                    : 'Отметить завершение проекта сегодняшней датой?'}
                </p>
                <div className="chips">
                  <button className="btn primary small" onClick={toggle}>
                    {p.end ? 'Вернуть в работу' : 'Подтвердить'}
                  </button>
                  <button className="btn small ghost" onClick={() => show(false)}>
                    Отмена
                  </button>
                </div>
              </div>
            ) : (
              <button className="btn" onClick={() => show(true)}>
                <CircleCheckBig size={18} />
                {p.end ? 'Возобновить проект' : 'Завершить проект'}
              </button>
            )}
          </>
        )}
        {!!skills.length && (
          <section className="jy-section">
            <h3>Навыки и инструменты</h3>
            <SkillLinks names={skills} />
          </section>
        )}
        <Achievements entries={entries} />
        <details className="jy-tasks">
          <summary>
            Выполненные задачи · {tasks.length}
            <ChevronDown size={17} />
          </summary>
          {!tasks.length && <p className="muted small">В записях проекта пока нет выполненных задач.</p>}
          <div className="jy-list">
            {tasks.map(({ entry, title }) => (
              <button key={JSON.stringify([entry.id, title])} onClick={() => open('entry', entry.id)}>
                <Check size={16} />
                <span>{title}</span>
                <ChevronRight size={15} />
              </button>
            ))}
          </div>
        </details>
        <EntryList entries={entries} />
        {!entries.length && (
          <>
            <p className="muted small">В новой записи этот проект уже будет выбран.</p>
            <button className="btn" onClick={() => open('editor', { project: name })}>
              Записать день
            </button>
            <button
              className="btn ghost danger"
              onClick={async () => {
                if (!window.confirm('Удалить пустой проект с карты?')) return
                if (!(await update({ projects: data.projects.filter((item) => item.name !== name) }))) return
                close()
                toast('Проект удалён')
              }}
            >
              Удалить пустой проект
            </button>
          </>
        )}
      </div>
    </Sheet>
  )
}

const daysOf = (entries: Entry[]) => new Set(entries.map((e) => e.date))
export function Skills() {
  const { data, open } = useApp()
  const skills = allSkills(data.entries)
    .map((name) => ({ name, days: daysOf(data.entries.filter((e) => hasSkill(e, name))).size }))
    .sort((a, b) => b.days - a.days || a.name.localeCompare(b.name, 'ru'))
  return (
    <Sheet title="Мои навыки">
      {!skills.length ? (
        <Empty
          title="Какие навыки ты практикуешь?"
          text="Добавь их в запись, чтобы следить за частотой практики."
        >
          <button className="btn primary" onClick={() => open('editor')}>
            Записать день
          </button>
        </Empty>
      ) : (
        <div className="jy-list">
          {skills.map(({ name, days }) => (
            <button key={name} onClick={() => open('skill', name)}>
              <Layers3 size={18} />
              <span>
                <strong>{name}</strong>
                <span className="small muted">
                  {days} {dayWord(days)} практики
                  {data.levels[name] && typeof data.levels[name] === 'string'
                    ? ' · ' + data.levels[name]
                    : ''}
                </span>
              </span>
              <ChevronRight size={16} />
            </button>
          ))}
        </div>
      )}
    </Sheet>
  )
}

export function SkillDetail({ name }: { name: string }) {
  const { data, open, update, toast } = useApp()
  const entries = data.entries.filter((e) => hasSkill(e, name))
  const canonical = allSkills(data.entries).find((s) => skillKey(s) === skillKey(name)) ?? name
  const levelKey = Object.keys(data.levels).find((s) => skillKey(s) === skillKey(name)) ?? canonical
  const saved = Object.hasOwn(data.levels, levelKey) ? data.levels[levelKey] : ''
  const [level, setLevel] = useState(saved)
  const [week, setWeek] = useState<string>()
  if (!entries.length)
    return (
      <Sheet title="Навык">
        <Empty title="Нет записей с этим навыком" />
      </Sheet>
    )
  const dates = daysOf(entries)
  const projects = [...new Set(entries.map((e) => e.project).filter(Boolean))]
  const first = entries.at(-1)!.date,
    last = entries[0].date
  const monday = startOfWeek(parseISO(today()), { weekStartsOn: 1 })
  const weeks = Array.from({ length: 8 }, (_, i) => {
    const start = subWeeks(monday, 7 - i)
    const from = iso(start),
      to = iso(addDays(start, 6))
    const items = entries.filter((e) => e.date >= from && e.date <= to)
    return { from, to, items, days: daysOf(items).size }
  })
  const current = weeks.find((w) => w.from === week)
  return (
    <Sheet title="Навык">
      <div className="stack jy-detail">
        <div className="between">
          <h2>{canonical}</h2>
          <div className="jy-days">
            <strong>
              <Count value={dates.size} />
            </strong>
            <span className="muted small">{dayWord(dates.size)} практики</span>
          </div>
        </div>
        <dl className="jy-subtle">
          <div className="between">
            <dt className="small muted">Впервые</dt>
            <dd>{pretty(first)}</dd>
          </div>
          <div className="between">
            <dt className="small muted">Последний раз</dt>
            <dd>{pretty(last)}</dd>
          </div>
        </dl>
        <label className="field">
          Мой уровень
          <input
            value={level}
            placeholder="Как ты оцениваешь свой навык?"
            maxLength={100}
            onChange={(e) => setLevel(e.target.value)}
          />
        </label>
        {saved !== level && (
          <button
            className="btn"
            onClick={async () => {
              const levels = { ...data.levels }
              delete levels[levelKey]
              if (
                !(await update({ levels: level.trim() ? { ...levels, [canonical]: level.trim() } : levels }))
              )
                return
              setLevel(level.trim())
              toast(level.trim() ? 'Уровень сохранён' : 'Уровень удалён')
            }}
          >
            {level.trim() ? 'Сохранить уровень' : 'Удалить уровень'}
          </button>
        )}
        <section className="jy-section">
          <h3>Дни практики по неделям</h3>
          <div className="jy-practice">
            {weeks.map((w) => (
              <button
                key={w.from}
                aria-label={`${pretty(w.from)}, ${w.days} ${dayWord(w.days)} практики`}
                aria-pressed={week === w.from}
                onClick={() => setWeek(week === w.from ? undefined : w.from)}
              >
                <strong>{w.days}</strong>
                <i style={{ height: Math.max(3, w.days * 9) }} />
                <span>{pretty(w.from, 'dd.MM')}</span>
              </button>
            ))}
          </div>
          <p className="small muted">
            {current
              ? pretty(current.from, 'd MMM') +
                ' — ' +
                pretty(current.to > today() ? today() : current.to, 'd MMM')
              : 'Последние 8 недель'}
          </p>
          {current &&
            (current.items.length ? (
              <EntryList entries={current.items} />
            ) : (
              <p className="small muted">За эту неделю записей нет.</p>
            ))}
        </section>
        {!!projects.length && (
          <section className="jy-section">
            <h3>Проекты</h3>
            <div className="chips">
              {projects.map((p) => (
                <button className="chip" key={p} onClick={() => open('project', p)}>
                  {p}
                </button>
              ))}
            </div>
          </section>
        )}
        <Achievements entries={entries} />
        <EntryList entries={entries} />
      </div>
    </Sheet>
  )
}

const statusLabels = {
  open: 'Открыто',
  working: 'В процессе',
  solved: 'Решено',
  dismissed: 'Потеряло актуальность',
}
const isActive = (issue: Issue) => issue.status === 'open' || issue.status === 'working'

function Question({ item }: { item: ReturnType<typeof getQuestions>[number] }) {
  const { open, data, update, toast } = useApp()
  const { issue, id, entry } = item
  const [mode, setMode] = useState<'remind' | 'solve'>()
  const [answer, change] = useState(issue.solution ?? '')
  const schedule = reminderWindow(data.profile, telegramMode)
  const [date, remind] = useState('')
  function beginReminder() {
    remind(issue.remind && issue.remind >= schedule.earliest ? issue.remind : schedule.earliest)
    setMode('remind')
  }
  function saveReminder() {
    const latest = reminderWindow(data.profile, telegramMode)
    if (date < latest.earliest) {
      remind(latest.earliest)
      toast('Время отправки прошло. Подтверди новую дату.')
      return
    }
    write({ ...issue, remind: date }, 'Напоминание сохранено')
  }
  async function write(next: Issue, message: string) {
    if (!(await update({ issues: { ...data.issues, [id]: next } }))) return
    setMode(undefined)
    toast(message)
  }
  return (
    <div className="stack jy-answer">
      <button className="link small" onClick={() => open('entry', entry.id)}>
        <BookOpen size={15} />
        Запись от {pretty(entry.date)}
      </button>
      {issue.solution && mode !== 'solve' && (
        <div>
          <strong>Как удалось решить{issue.solvedAt ? ' · ' + pretty(issue.solvedAt) : ''}</strong>
          <p className="jy-text">{issue.solution}</p>
        </div>
      )}
      {issue.remind && mode !== 'remind' && (
        <div className="between">
          <span className="small muted">Напоминание на {pretty(issue.remind)}</span>
          <button
            className="icon-btn"
            aria-label="Убрать напоминание"
            onClick={() => write({ ...issue, remind: undefined }, 'Напоминание удалено')}
          >
            <BellOff size={18} />
          </button>
        </div>
      )}
      {mode === 'solve' ? (
        <>
          <label className="field">
            Как ты это решил?
            <textarea
              value={answer}
              onChange={(e) => change(e.target.value)}
              rows={4}
              placeholder="Можно оставить пустым"
            />
          </label>
          <div className="chips">
            <button
              className="btn small primary"
              onClick={() =>
                write(
                  { status: 'solved', solvedAt: issue.solvedAt ?? today(), solution: answer.trim() },
                  'Решение отмечено на карте',
                )
              }
            >
              Сохранить решение
            </button>
            <button className="btn small ghost" onClick={() => setMode(undefined)}>
              Отмена
            </button>
          </div>
        </>
      ) : mode === 'remind' ? (
        <>
          <label className="field">
            Дата напоминания
            <input
              type="date"
              value={date}
              onChange={(e) => remind(e.target.value)}
              min={schedule.earliest}
            />
          </label>
          <p className="muted small">
            В этот день вопрос появится вверху списка при открытии приложения. {schedule.note}{' '}
            {schedule.time && `Ближайшая дата — ${pretty(schedule.earliest)}.`}
          </p>
          {date && date < schedule.earliest && (
            <button type="button" className="link small" onClick={() => remind(schedule.earliest)}>
              Перенести на {pretty(schedule.earliest)}
            </button>
          )}
          <div className="chips">
            <button
              className="btn small primary"
              disabled={!z.iso.date().safeParse(date).success || date < schedule.earliest}
              onClick={saveReminder}
            >
              Сохранить
            </button>
            <button className="btn small ghost" onClick={() => setMode(undefined)}>
              Отмена
            </button>
          </div>
        </>
      ) : isActive(issue) ? (
        <div className="chips">
          <button className="btn small primary" onClick={() => setMode('solve')}>
            <Check size={16} />Я решил
          </button>
          {issue.status !== 'working' && (
            <button
              className="btn small"
              onClick={() => write({ ...issue, status: 'working' }, 'Статус обновлён')}
            >
              <Clock size={16} />
              Продолжаю работать
            </button>
          )}
          <button className="btn small" onClick={beginReminder}>
            <Bell size={16} />
            {issue.remind ? 'Изменить дату' : 'Напомнить позже'}
          </button>
          <button
            className="btn small ghost"
            onClick={() => write({ status: 'dismissed' }, 'Вопрос перенесён в закрытые')}
          >
            Больше не актуально
          </button>
        </div>
      ) : (
        <div className="chips">
          {issue.status === 'solved' && (
            <button className="btn small" onClick={() => setMode('solve')}>
              <PencilLine size={15} />
              {issue.solution ? 'Изменить решение' : 'Добавить решение'}
            </button>
          )}
          <button
            className="btn small ghost"
            onClick={() => {
              if (issue.solution && !window.confirm('Удалить сохранённое решение и открыть вопрос заново?'))
                return
              write({ status: 'open' }, 'Вопрос снова открыт')
            }}
          >
            Открыть заново
          </button>
        </div>
      )}
    </div>
  )
}

export function Questions({ selected }: { selected: string }) {
  const { data, open } = useApp()
  const { day } = reminderWindow(data.profile, telegramMode)
  const isDue = (issue: Issue) => isActive(issue) && issue.remind && issue.remind <= day
  const all = getQuestions(data).sort((a, b) => Number(!!isDue(b.issue)) - Number(!!isDue(a.issue)))
  const first = all.find((item) => item.id === selected)
  const [active, filter] = useState(
    first ? isActive(first.issue) : all.some((item) => isActive(item.issue)) || !all.length,
  )
  const [expanded, expand] = useState(selected)
  const items = all
    .filter((item) => isActive(item.issue) === active)
    .sort((a, b) => Number(b.id === selected) - Number(a.id === selected))
  return (
    <Sheet title="Мои вопросы">
      <div className="stack jy-detail">
        <div className="tabs">
          {[true, false].map((value) => (
            <button
              key={String(value)}
              className={active === value ? 'active' : ''}
              aria-pressed={active === value}
              onClick={() => filter(value)}
            >
              {value ? 'Открытые' : 'Закрытые'} ·{' '}
              {all.filter((item) => isActive(item.issue) === value).length}
            </button>
          ))}
        </div>
        {!items.length && (
          <Empty
            title={active ? 'Открытых вопросов нет' : 'Закрытых вопросов нет'}
            text={
              active
                ? 'После сохранения записи здесь появятся вопросы, которые ты оставишь открытыми.'
                : 'Здесь можно найти прошлые решения и неактуальные вопросы.'
            }
          >
            {active && (
              <button className="btn" onClick={() => open('editor')}>
                Записать день
              </button>
            )}
          </Empty>
        )}
        <div className="jy-questions">
          {items.map((item) => (
            <section key={item.id}>
              <button
                onClick={() => expand(expanded === item.id ? '' : item.id)}
                className="between"
                aria-expanded={expanded === item.id}
              >
                <span>
                  <span className="small muted">
                    {isDue(item.issue) && (
                      <strong className="jy-remind">
                        <Bell size={14} />
                        Напоминание ·{' '}
                      </strong>
                    )}
                    {statusLabels[item.issue.status]}
                    {item.entry.project && ' · ' + item.entry.project}
                  </span>
                  <strong>{item.title}</strong>
                </span>
                <ChevronDown size={18} />
              </button>
              {expanded === item.id && <Question item={item} />}
            </section>
          ))}
        </div>
      </div>
    </Sheet>
  )
}
