import { telegramMode } from './telegram'
import { Terrain } from './Terrain'
import { addDays, startOfWeek, parseISO, differenceInCalendarDays } from 'date-fns'
import {
  ArrowUpRight,
  BookOpenCheck,
  CalendarDays,
  ChevronRight,
  FolderOpen,
  MessageCircleQuestion,
  PenLine,
  Sparkles,
  Trophy,
  Route,
  Check,
  Lightbulb,
  ArrowRight,
  Coffee,
  CalendarRange,
  FileText,
} from 'lucide-react'
import { useApp } from './store'
import { today, pretty, iso, groupedEvents } from './model'
import { Count } from './ui'
import { visibleDraft } from './entryDrafts'
import { dayWord } from './dayWord'
import { activeQuestions, ideasFor, disclaimer } from './ai'
import { achievementId, buildJourney } from './milestones'
import './home.css'
const names = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс']
export function weekDates(anchor = today()) {
  const monday = startOfWeek(parseISO(anchor), { weekStartsOn: 1 })
  return names.map((_, i) => iso(addDays(monday, i)))
}
function Week() {
  const {
    data: { entries },
    open,
  } = useApp()
  const now = today()
  const week = weekDates()
  const active = week.filter((d) => entries.some((e) => e.date === d))
  return (
    <section className="card week">
      <div className="between">
        <h2>Эта неделя</h2>
        <button className="link small" onClick={() => open('week')}>
          К итогам <ChevronRight size={15} />
        </button>
      </div>
      <div className="week-days">
        {week.map((date, i) => (
          <button
            key={date}
            disabled={date > now}
            aria-label={pretty(date) + (active.includes(date) ? ', есть запись' : '')}
            className={(date === now ? 'current ' : '') + (active.includes(date) ? 'logged' : '')}
            onClick={() => open(active.includes(date) ? 'entry' : 'editor', date)}
          >
            <span>{names[i]}</span>
            <b>{active.includes(date) ? <Check size={17} /> : pretty(date, 'd')}</b>
          </button>
        ))}
      </div>
      <div className="muted small between">
        <span>Дней с записями</span>
        <strong>{active.length} из 7</strong>
      </div>
    </section>
  )
}
function Actions() {
  const { data, open } = useApp()
  const rest = data.entries.find((e) => e.date === today() && e.rest)
  return (
    <section className="card actions">
      <h2>Как прошёл твой день?</h2>
      <div className="action-grid">
        <button className="btn primary" onClick={() => open('editor')}>
          <PenLine size={19} />
          {visibleDraft(data.drafts, 'new') ? 'Открыть черновик' : 'Записать день'}
        </button>
        <button className="btn" onClick={() => open('recall')}>
          <Lightbulb size={19} />
          Помоги вспомнить
        </button>
        <button onClick={() => open('achievement')}>
          <Trophy size={17} />
          Добавить достижение
        </button>
        <button onClick={() => (rest ? open('entry', rest.id) : open('rest'))}>
          <Coffee size={18} />
          {rest ? 'День отдыха отмечен' : 'Сегодня отдыхаю'}
        </button>
      </div>
    </section>
  )
}
export default function Home() {
  const { data, open, go, update } = useApp()
  const { profile, entries } = data
  const days =
    differenceInCalendarDays(
      new Date(),
      parseISO([profile.start, entries.at(-1)?.date ?? today()].sort()[0]),
    ) + 1
  const awards = groupedEvents(entries, 'achievements')
  const latest = awards[0]
  const project = data.projects.filter((p) => !p.end).sort((a, b) => b.start.localeCompare(a.start))[0]
  const issues = activeQuestions(data)
  const due = issues.find((x) => x.issue?.remind && x.issue.remind <= today())
  const hidden = useApp((s) => s.hidden)
  const idea = ideasFor(data).find((i) => !hidden.includes(i.title))
  const journey = buildJourney(data)
    .filter((m) => m.status !== 'future')
    .slice(0, 3)
  const hour = new Date().getHours()
  const greeting =
    hour < 5 ? 'Доброй ночи' : hour < 12 ? 'Доброе утро' : hour < 18 ? 'Добрый день' : 'Добрый вечер'
  return (
    <div className="home">
      <div className="welcome between">
        <div>
          <h1>
            {greeting}
            {profile.name ? ', ' + profile.name : ''}!
          </h1>
          <p className="muted">{pretty(today(), 'EEEE, d MMMM yyyy')}</p>
        </div>
        <button className="btn" onClick={() => open('wrapped')}>
          <CalendarRange size={18} />
          Итоги месяца
          <ArrowUpRight size={16} />
        </button>
      </div>
      {due && (
        <button className="link mb-4" onClick={() => open('questions', due.key)}>
          Напоминание · {due.title}
        </button>
      )}
      <div className="home-layout">
        <section className="progress card">
          <Terrain />
          <button className="link" onClick={() => go('journey')}>
            <Route size={18} />
            Мой путь
            <ArrowUpRight size={16} />
          </button>
          <div className="journey-num">
            <Count value={days} />
            <span> {dayWord(days)} в пути</span>
          </div>
          <div className="stats row">
            <button onClick={() => go('journal')}>
              <strong>
                <BookOpenCheck size={19} />
                <Count value={new Set(entries.map((e) => e.date)).size} />
              </strong>
              Дней с записями
            </button>
            <button onClick={() => go('journey')}>
              <strong>
                <Trophy size={19} />
                <Count value={awards.length} />
              </strong>
              Достижений
            </button>
          </div>
        </section>
        {!data.onboarded && (
          <section className="welcome-demo card">
            <h2>Посмотри, как далеко ты продвинулся</h2>
            <p>Записывай свой день, замечай достижения и собирай собственную историю развития.</p>
            <div className="between">
              <button className="btn small" onClick={() => open('onboarding', '2')}>
                Далее <ArrowRight size={16} />
              </button>
              <button className="small" onClick={() => update({ onboarded: true })}>
                Пропустить
              </button>
            </div>
          </section>
        )}
        <Actions />
        <Week />
        <div className="stack highlights">
          <div className="card">
            <div className="between">
              <h2>Последнее достижение</h2>
              <button className="link small" onClick={() => go('journey')}>
                Весь путь <ArrowRight size={16} />
              </button>
            </div>
            {latest ? (
              <button
                className="achievement-item row"
                onClick={() => open('milestone', achievementId(latest.entry, latest.title))}
              >
                <span className="medal">
                  <Trophy size={26} />
                </span>
                <span>
                  <strong>{latest.title}</strong>
                  <small>
                    {[pretty(latest.entry.date, 'd MMMM'), latest.entry.project].filter(Boolean).join(' · ')}
                  </small>
                </span>
                <ChevronRight size={19} />
              </button>
            ) : (
              <button className="link mt-4" onClick={() => open('achievement')}>
                Добавить первое достижение
              </button>
            )}
          </div>
          <div className="card mini-path">
            <div className="between">
              <h2>Карта развития</h2>
              <button className="link" onClick={() => go('journey')}>
                <Route size={18} />
                Открыть
              </button>
            </div>
            {journey.length ? (
              journey.map((m) => (
                <button className="path-row" key={m.id} onClick={() => open('milestone', m.id)}>
                  <i />
                  {m.title}
                  <small>{pretty(m.date, 'd MMM')}</small>
                </button>
              ))
            ) : (
              <p className="muted mt-4">Первая запись станет началом твоего пути.</p>
            )}
          </div>
        </div>
        <div className="stack side">
          {idea && (
            <section className="idea-preview card">
              <h3 className="row">
                <Sparkles size={19} />
                Идея на завтра<span>{telegramMode ? 'Из дневника' : 'Демо'}</span>
              </h3>
              <button onClick={() => open('ideas', idea.title)}>
                {idea.title}
                <ArrowUpRight size={17} />
              </button>
              <small>{disclaimer}</small>
            </section>
          )}
          {telegramMode && !idea && profile.ai && profile.ideas && entries.length > 0 && (
            <button className="btn" onClick={() => open('ideas')}>
              <Sparkles size={18} />
              Идеи на завтра
            </button>
          )}
          <div className="card quick">
            <button onClick={() => (project ? open('project', project.name) : open('projects'))}>
              <FolderOpen size={21} />
              <span>
                Текущий проект<strong>{project?.name || 'Выбрать проект'}</strong>
              </span>
              <ChevronRight size={17} />
            </button>
            <button onClick={() => open('questions')}>
              <MessageCircleQuestion size={20} />
              Открытые вопросы<b>{issues.length}</b>
              <ChevronRight size={17} />
            </button>
            <button onClick={() => open('portfolio')}>
              <FileText size={20} />
              Собрать достижения
              <ChevronRight size={17} />
            </button>
            <button className="home-month" onClick={() => open('wrapped')}>
              <CalendarDays size={20} />
              Итоги месяца
              <ChevronRight size={17} />
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
