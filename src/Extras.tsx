import { assistant } from './assistant'
import { telegramMode, describeError } from './telegram'
import { useState, useRef, useEffect } from 'react'
import { addWeeks, parseISO } from 'date-fns'
import {
  ChevronLeft,
  ChevronRight,
  Clock3,
  ArrowUp,
  BookOpen,
  BookmarkPlus,
  Check,
  RefreshCw,
  Lightbulb,
  ListChecks,
  Trash2,
  Plus,
  Sparkles,
  HelpCircle,
} from 'lucide-react'
import { type Layer, emptyEntry, today, iso, pretty, type Entry } from './model'
import { Sheet, Empty, Count } from './ui'
import { useApp } from './store'
import { Onboarding, Preferences, Goals, ProfilePanel } from './Preferences'
import { weekDates } from './Home'
import { duration, report, rangeTitle, reportStart } from './insights'
import { buildJourney } from './milestones'
import { disclaimer, prompts, ideasFor, type Idea, type Reply } from './ai'
import './extras.css'

function Source({ entry, label }: { entry: Entry; label?: string }) {
  const open = useApp((s) => s.open)
  return (
    <button className="chip" onClick={() => open('entry', entry.id)}>
      <BookOpen size={14} />
      {label ?? pretty(entry.date, 'd MMM yyyy')}
    </button>
  )
}
function Weekly({ periodStart }: { periodStart?: string }) {
  const { data, open } = useApp()
  const [anchor, setAnchor] = useState(() => reportStart(periodStart) ?? today())
  const days = weekDates(anchor)
  const shift = (weeks: number) => setAnchor(iso(addWeeks(parseISO(days[0]), weeks)))
  const range = { from: days[0], to: days[6] }
  const stats = report(data, range)
  return (
    <Sheet title="Итоги недели">
      <div className="stack">
        <div className="between">
          <button
            aria-label="Предыдущая неделя"
            className="icon-btn"
            onClick={() => shift(-1)}
            disabled={days[0] <= (data.entries.at(-1)?.date ?? today())}
          >
            <ChevronLeft />
          </button>
          <strong className="text-center">{rangeTitle(range)}</strong>
          <button
            aria-label="Следующая неделя"
            className="icon-btn"
            onClick={() => shift(1)}
            disabled={days[6] >= today()}
          >
            <ChevronRight />
          </button>
        </div>
        {!stats.entries.length && !stats.solved.length ? (
          <Empty
            title="За эту неделю пока нет записей"
            text="Выбери соседнюю неделю или расскажи о своём дне."
          >
            <button className="btn" onClick={() => open('editor', days[6] > today() ? today() : days[6])}>
              Добавить запись
            </button>
          </Empty>
        ) : (
          <>
            {!!stats.entries.length && (
              <div className="week-totals card">
                {(
                  [
                    ['Дней', stats.metrics.days],
                    ['Задач', stats.metrics.tasks],
                    ['Достижений', stats.metrics.achievements],
                  ] as const
                ).map(([title, v]) => (
                  <span key={title}>
                    <Count value={v} />
                    {title}
                  </span>
                ))}
              </div>
            )}
            {stats.minutes > 0 && (
              <div className="row muted">
                <Clock3 size={17} />
                Время в записях · {duration(stats.minutes)}
              </div>
            )}
            {stats.skills.length > 0 && (
              <div className="chips">
                {stats.skills.map((s) => (
                  <button className="chip" key={s.name} onClick={() => open('skill', s.name)}>
                    {s.name}
                  </button>
                ))}
              </div>
            )}
            {(
              [
                ['Достижения', stats.achievements],
                ['Решённые вопросы', stats.solved],
                ['Ещё в работе', stats.pending],
              ] as const
            ).map(
              ([title, list]) =>
                list.length > 0 && (
                  <section key={title}>
                    <h3>{title}</h3>
                    {list.map(({ entry, title }, i) => (
                      <button className="pref-link between" key={i} onClick={() => open('entry', entry.id)}>
                        {title}
                        <ChevronRight />
                      </button>
                    ))}
                  </section>
                ),
            )}
            {!!stats.entries.length && <h3>Записи недели</h3>}
            {stats.entries.map((entry) => (
              <button key={entry.id} className="stack week-line" onClick={() => open('entry', entry.id)}>
                <small className="accent">
                  {pretty(entry.date, 'EEEE, d MMMM')} · {entry.project || 'Дневник'}
                </small>
                <span className="line-clamp-2">{entry.text}</span>
              </button>
            ))}
          </>
        )}
      </div>
    </Sheet>
  )
}

function Plan() {
  const { data, update, open, toast } = useApp()
  const [value, set] = useState('')
  const items = buildJourney(data).filter((m) => m.kind === 'plan')
  return (
    <Sheet title="Мой план">
      <div className="stack">
        <form
          className="row"
          onSubmit={async (e) => {
            e.preventDefault()
            const title = value.trim()
            if (!title) return
            if (data.plan.includes(title)) {
              toast('Этот шаг уже в плане')
              return
            }
            if (await update({ plan: [...data.plan, title] })) set('')
          }}
        >
          <input
            maxLength={500}
            placeholder="Следующий шаг"
            aria-label="Новый шаг"
            value={value}
            onChange={(e) => set(e.target.value)}
          />
          <button className="btn primary" aria-label="Добавить шаг">
            <Plus size={19} />
          </button>
        </form>
        {items.length === 0 && (
          <Empty title="Пока нет шагов" text="Сформулируй свой шаг или выбери подсказку в идеях на завтра." />
        )}
        {items.map((item) => (
          <div className="between" key={item.id}>
            <button onClick={() => open('milestone', item.id)} className="row">
              <ListChecks size={18} className="accent" />
              {item.title}
            </button>
            <button
              className="icon-btn muted"
              aria-label="Убрать из плана"
              onClick={() =>
                confirm('Убрать этот шаг из плана?') &&
                update({ plan: data.plan.filter((x) => x !== item.title) })
              }
            >
              <Trash2 size={18} />
            </button>
          </div>
        ))}
        {data.profile.ideas && data.profile.ai && (
          <button className="btn" onClick={() => open('ideas')}>
            <Lightbulb size={17} />
            Идеи на завтра
          </button>
        )}
      </div>
    </Sheet>
  )
}
function Ideas({ requested }: { requested?: string }) {
  const { data, open, update, toast, close } = useApp()
  const [index, set] = useState(0)
  const [why, explain] = useState(false)
  const [showRequested, show] = useState(!!requested)
  const [generated, setGenerated] = useState<Idea[]>([])
  const [pending, setPending] = useState(false)
  const [status, setStatus] = useState('')
  const suggestions = [
    ...generated.filter((i) => !data.dismissed.includes(i.title) && !data.plan.includes(i.title)),
    ...ideasFor(data),
  ]
  async function generate() {
    if (pending) return
    setPending(true)
    setStatus('')
    try {
      const ideas = await assistant.ideas(data)
      setGenerated(ideas)
      set(0)
      show(false)
      explain(false)
      if (!ideas.length) setStatus('Нет новых предложений по этим записям.')
    } catch (e) {
      setStatus(describeError(e))
    } finally {
      setPending(false)
    }
  }
  const from = data.entries.find((e) => e.next.includes(requested ?? ''))
  const proposal =
    suggestions.find((i) => i.title === requested) ??
    (requested && from
      ? { title: requested, reason: 'Ты указал этот шаг в итогах записи.', minutes: 15, source: from.id }
      : undefined)
  const item = showRequested && proposal ? proposal : suggestions[index % suggestions.length]
  const entry = data.entries.find((e) => e.id === item?.source)
  const enabled = data.profile.ai && data.profile.ideas
  const planned = data.plan.includes(item?.title)
  return (
    <Sheet title="Идеи на завтра">
      <div className="stack">
        {telegramMode && enabled && data.entries.some((e) => !e.rest) && (
          <>
            <button className="btn" disabled={pending} onClick={generate}>
              <Sparkles size={17} />
              {pending ? 'Подбираем идеи…' : 'Предложить с GigaChat'}
            </button>
            {status && (
              <p className="small muted" role="status">
                {status}
              </p>
            )}
          </>
        )}
        {enabled && item ? (
          <>
            <div className="card stack idea-detail">
              <div className="between accent small">
                <span className="row">
                  <Sparkles size={17} />
                  {telegramMode ? (generated.includes(item) ? 'GigaChat' : 'Из дневника') : 'Демо-идея'}
                </span>
                {(!telegramMode || generated.includes(item)) && (
                  <span className="row">
                    <Clock3 size={15} />
                    Около {item.minutes} мин
                  </span>
                )}
              </div>
              <h2>{item.title}</h2>
              {why && <p>{item.reason}</p>}
              {entry && (
                <div className="chips">
                  <Source entry={entry} />
                </div>
              )}
              <p className="small muted">{disclaimer}</p>
            </div>
            <button
              className="btn primary"
              onClick={async () => {
                if (planned) {
                  open('plan')
                  return
                }
                if (
                  await update({
                    plan: [...data.plan, item.title],
                    ...(entry
                      ? {
                          planSources: [
                            ...(data.planSources ?? []),
                            { title: item.title, entryId: entry.id },
                          ],
                        }
                      : {}),
                  })
                ) {
                  close()
                  toast('Шаг добавлен в твой план')
                }
              }}
            >
              {planned ? (
                <>
                  <Check size={18} />
                  Уже в плане
                </>
              ) : (
                <>
                  <BookmarkPlus size={18} />
                  Добавить в мой план
                </>
              )}
            </button>
            <div className="chips">
              <button className="chip" aria-pressed={why} onClick={() => explain(!why)}>
                <HelpCircle size={16} />
                {why ? 'Свернуть пояснение' : 'Почему это предложено?'}
              </button>
              <button
                className="chip"
                disabled={!suggestions.some((x) => x.title !== item.title)}
                onClick={() => {
                  show(false)
                  set((suggestions.indexOf(item) + 1) % suggestions.length)
                  explain(false)
                }}
              >
                <RefreshCw size={16} />
                Другая идея
              </button>
              <button
                className="chip"
                onClick={async () => {
                  if (await update({ dismissed: [...data.dismissed, item.title] })) {
                    show(false)
                    set(0)
                    explain(false)
                    toast('Больше не предложим эту идею')
                  }
                }}
              >
                Не актуально
              </button>
              <button
                className="chip"
                onClick={() => {
                  useApp.getState().hideIdea(item.title)
                  close()
                }}
              >
                Скрыть
              </button>
            </div>
          </>
        ) : (
          <Empty
            title={enabled ? 'Новых идей пока нет' : 'Идеи отключены'}
            text={enabled ? 'Новые записи помогут подобрать другие шаги.' : 'Можно включить их в настройках.'}
          >
            {!enabled && (
              <button className="btn" onClick={() => open('settings')}>
                Настройки
              </button>
            )}
          </Empty>
        )}
        <button className="link" onClick={() => open('plan')}>
          <ListChecks size={18} />
          Мой план · {data.plan.length}
        </button>
      </div>
    </Sheet>
  )
}

function Assistant() {
  const { data, open } = useApp()
  const [query, edit] = useState('')
  const [chat, set] = useState<{ query: string; reply: Reply }[]>([])
  const last = useRef<HTMLDivElement>(null)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  async function ask(q: string) {
    if (!q.trim() || pending) return
    setError('')
    setPending(true)
    try {
      const reply = await assistant.ask(q.trim(), data)
      set([...chat, { query: q.trim(), reply }])
      edit('')
    } catch (e) {
      setError(describeError(e))
      edit(q)
    } finally {
      setPending(false)
    }
  }
  useEffect(() => {
    last.current?.scrollIntoView({ block: 'end' })
  }, [chat, pending, error])
  return (
    <Sheet
      title={telegramMode ? 'ИИ-ассистент · GigaChat' : 'ИИ-ассистент · Демо'}
      footer={
        data.profile.ai ? (
          <form
            className="row"
            onSubmit={(e) => {
              e.preventDefault()
              ask(query)
            }}
          >
            <input
              maxLength={500}
              disabled={pending}
              aria-label="Вопрос"
              placeholder="Спроси о дневнике"
              value={query}
              onChange={(e) => edit(e.target.value)}
            />
            <button disabled={pending || !query.trim()} aria-label="Отправить вопрос" className="btn primary">
              <ArrowUp size={20} />
            </button>
          </form>
        ) : undefined
      }
    >
      {data.profile.ai ? (
        <div className="stack">
          <p className="muted small">
            {telegramMode
              ? 'GigaChat получит вопрос и фрагменты до шести записей. Проверь ответ по указанным источникам. ' +
                disclaimer
              : 'Отвечаю по локальным правилам. Использую записи из этого браузера. Данные остаются на устройстве.'}
          </p>
          <div className="chips chat-prompts">
            {prompts
              .filter((q) => data.profile.ideas || q !== prompts.at(-1))
              .map((q) => (
                <button className="chip" disabled={pending} key={q} onClick={() => ask(q)}>
                  {q}
                </button>
              ))}
          </div>
          {chat.map(({ query: q, reply }, i) => {
            const sources = reply.sources.flatMap((s) => data.entries.filter((e) => e.id === s.id))
            const valid =
              sources.length === reply.sources.length && sources.every((s, n) => s === reply.sources[n])
            return (
              <div key={i} className="stack chat-line">
                <div className="bubble">{q}</div>
                <div className="stack">
                  <p style={{ whiteSpace: 'pre-line' }}>
                    {valid ? reply.text : 'Исходные записи изменились. Задай вопрос заново.'}
                  </p>
                  {valid && sources.length > 0 && (
                    <div className="chips">
                      {sources.map((e) => (
                        <Source key={e.id} entry={e} />
                      ))}
                    </div>
                  )}
                  {valid && reply.suggestion && (
                    <>
                      <p className="small muted">{disclaimer}</p>
                      <button className="link" onClick={() => open('ideas', reply.text)}>
                        Обсудить идею
                        <ChevronRight size={16} />
                      </button>
                    </>
                  )}
                </div>
              </div>
            )
          })}
          {pending && <p role="status">Ищем ответ по твоим записям…</p>}
          {error && <p role="alert">{error}</p>}
          <div ref={last} />
        </div>
      ) : (
        <Empty title="Ассистент отключён">
          <button className="btn" onClick={() => open('settings')}>
            Настройки
          </button>
        </Empty>
      )}
    </Sheet>
  )
}

export default function Extras({ panel, id }: Layer) {
  const { saveEntry, close, toast } = useApp()
  switch (panel) {
    case 'settings':
      return <Preferences />
    case 'onboarding':
      return <Onboarding step={id} />
    case 'profile':
      return <ProfilePanel />
    case 'goals':
      return <Goals />
    case 'week':
      return <Weekly periodStart={id} />
    case 'plan':
      return <Plan />
    case 'ideas':
      return <Ideas requested={id} />
    case 'assistant':
      return <Assistant />
    case 'rest':
      return (
        <Sheet title="Сегодня отдыхаю">
          <div className="stack">
            <p>Сохранить сегодняшний день как день отдыха? Остальные записи останутся в дневнике.</p>
            <button
              className="btn primary"
              onClick={async () => {
                if (await saveEntry({ ...emptyEntry(today()), text: 'Сегодня отдыхаю', rest: true })) {
                  close()
                  toast('День отдыха сохранён')
                }
              }}
            >
              Отметить день отдыха
            </button>
          </div>
        </Sheet>
      )
  }
}
