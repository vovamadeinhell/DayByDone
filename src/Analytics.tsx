import { useId, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { addDays, differenceInCalendarWeeks, parseISO, startOfWeek, subDays } from 'date-fns'
import { AreaChart, ResponsiveContainer, Area, CartesianGrid, Tooltip, XAxis, YAxis } from 'recharts'
import {
  ArrowUpRight,
  ArrowRight,
  CalendarRange,
  ChevronLeft,
  ChevronRight,
  Lightbulb,
  Play,
  RotateCcw,
} from 'lucide-react'
import { useApp } from './store'
import { iso, pretty, today, type Layer } from './model'
import { Count, Empty } from './ui'
import {
  duration,
  inside,
  lengthOf,
  previous,
  rangeTitle,
  report,
  trend,
  type Range,
  type Report,
} from './insights'
import { Periods, usePeriod } from './Periods'
import { Wrapped } from './Wrapped'
import { Portfolio } from './Portfolio'
import './analytics.css'

function Heatmap({ stats, range }: { stats: Report; range: Range }) {
  const open = useApp((s) => s.open)
  const [page, setPage] = useState(0)
  const [capacity, setCapacity] = useState(7)
  const [hint, hover] = useState('')
  const wrap = useRef<HTMLDivElement>(null)
  const dayCount = lengthOf(range)
  const start = parseISO(range.from),
    end = parseISO(range.to)
  const totalWeeks = differenceInCalendarWeeks(end, start, { weekStartsOn: 1 }) + 1
  const pages = Math.ceil(totalWeeks / capacity)
  const visible = Math.min(page, pages - 1)
  const offset = Math.floor((visible * totalWeeks) / pages)
  const weeks = Math.floor(((visible + 1) * totalWeeks) / pages) - offset
  const lastWeek = startOfWeek(subDays(end, offset * 7), { weekStartsOn: 1 })
  const firstWeek = subDays(lastWeek, (weeks - 1) * 7)
  const compact = dayCount <= 7
  const month = !compact && dayCount <= 42
  const days = compact
    ? Array.from({ length: dayCount }, (_, i) => iso(addDays(start, i)))
    : Array.from({ length: 7 * weeks }, (_, i) => iso(addDays(firstWeek, i)))
  const first = days.find((d) => inside(d, range))!
  const last = days.filter((d) => inside(d, range)).at(-1)!
  const columns = compact ? dayCount : month ? 7 : weeks
  useLayoutEffect(() => {
    const el = wrap.current!
    const resize = () => {
      // 8px padding + 20px weekday column, then a 4px gap and at least 28px per day.
      const count = Math.max(7, Math.floor((el.clientWidth - 28) / 32))
      setCapacity(count)
    }
    resize()
    const observer = new ResizeObserver(resize)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  function label(date: string) {
    return pretty(date, 'd MMMM') + ' · Записей за день — ' + (stats.byDay.get(date) ?? 0)
  }
  return (
    <section className="card an-activity">
      <div className="between">
        <div>
          <h2>Карта активности</h2>
          <p className="small muted">{rangeTitle({ from: first, to: last })}</p>
        </div>
        {pages > 1 && (
          <div className="row an-heat-nav">
            <button
              className="icon-btn"
              aria-label="Раньше"
              disabled={visible === pages - 1}
              onClick={() => setPage(visible + 1)}
            >
              <ChevronLeft />
            </button>
            <button
              className="icon-btn"
              aria-label="Позже"
              disabled={!visible}
              onClick={() => setPage(visible - 1)}
            >
              <ChevronRight />
            </button>
          </div>
        )}
      </div>
      <div className="an-heat-scroll" ref={wrap}>
        <div
          className={'an-heat ' + (compact ? 'short' : month ? 'month' : 'long')}
          style={{ '--columns': columns } as CSSProperties}
          onMouseLeave={() => hover('')}
        >
          {!compact &&
            ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'].map((d, i) => (
              <span
                key={d}
                className="an-weekday"
                style={month ? { gridColumn: i + 1, gridRow: 1 } : { gridRow: i + 2, gridColumn: 1 }}
              >
                {d}
              </span>
            ))}
          {days.map((date, i) => {
            const count = stats.byDay.get(date) ?? 0
            const col = compact ? i + 1 : month ? (i % 7) + 1 : 2 + Math.floor(i / 7)
            const row = compact ? 2 : month ? 2 + Math.floor(i / 7) : (i % 7) + 2
            const skip = !inside(date, range)
            const monthLabel =
              !compact &&
              !month &&
              i % 7 === 0 &&
              col < weeks + 1 &&
              (i === 0 || days[i - 7].slice(0, 7) !== date.slice(0, 7)) &&
              days[i + 7].slice(0, 7) === date.slice(0, 7)
            return (
              <div key={date} style={{ display: 'contents' }}>
                {compact && (
                  <span className="an-weekday" style={{ gridRow: 1, gridColumn: col }}>
                    {pretty(date, 'EEEEEE')}
                  </span>
                )}
                {monthLabel && (
                  <span className="an-month" style={{ gridRow: 1, gridColumn: col }}>
                    {pretty(date, 'LLL')}
                  </span>
                )}
                {!skip && (
                  <button
                    className={'an-cell level-' + Math.min(count, 3) + (date === today() ? ' current' : '')}
                    aria-label={label(date) + (count ? ' · Открыть день' : ' · Добавить запись')}
                    title={label(date)}
                    onFocus={() => hover(date)}
                    onBlur={() => hover('')}
                    onMouseEnter={() => hover(date)}
                    onClick={() => open(count ? 'entry' : 'editor', date)}
                    style={{ gridColumn: col, gridRow: row }}
                  >
                    {(compact || month) && Number(date.slice(-2))}
                  </button>
                )}
              </div>
            )
          })}
        </div>
      </div>
      <div className="between an-legend small muted">
        {hint ? (
          <span>{label(hint)}</span>
        ) : (
          <>
            <span>Записей в день</span>
            <div className="row">
              {[0, 1, 2, 3].map((n) => (
                <span key={n}>
                  <i className={'an-cell level-' + n} />
                  {n === 3 ? '3+' : n}
                </span>
              ))}
            </div>
          </>
        )}
      </div>
    </section>
  )
}

const metricNames = {
  days: 'Дней с записями',
  entries: 'Записей',
  tasks: 'Задач выполнено',
  achievements: 'Достижений',
  solved: 'Вопросов решено',
  pending: 'Остались открыты',
}
function Numbers({ stats, range }: { stats: Report; range: Range }) {
  const data = useApp((s) => s.data)
  const prior = previous(range)
  const prev = report(data, prior).metrics
  const [compare, setCompare] = useState(() => prev.entries > 0)
  return (
    <section className="card an-numbers">
      <div className="between">
        <h2>Показатели</h2>
        <button className="an-switch small" aria-pressed={compare} onClick={() => setCompare(!compare)}>
          Сравнить
          <i />
        </button>
      </div>
      <dl>
        {(Object.keys(metricNames) as (keyof typeof metricNames)[]).map((k) => {
          const value = stats.metrics[k]
          const diff = value - prev[k]
          return (
            <div key={k}>
              <dt>{metricNames[k]}</dt>
              <dd>
                <Count value={value} />
                {compare && (
                  <small
                    title={'В прошлом периоде — ' + prev[k]}
                    aria-label={'Изменение на ' + diff}
                    className={diff === 0 ? 'muted' : 'accent'}
                  >
                    {diff === 0 ? '±' : diff > 0 ? '+' : '−'}
                    {Math.abs(diff)}
                  </small>
                )}
              </dd>
            </div>
          )
        })}
      </dl>
      <p className="small muted">
        {compare
          ? 'Изменение к периоду ' + rangeTitle(prior)
          : 'Открытые вопросы учтены по дате записи, решённые — по дате решения.'}
      </p>
    </section>
  )
}
function Dynamics({ stats, range }: { stats: Report; range: Range }) {
  const { points, bucket } = trend(stats.byDay, range)
  const id = useId().replaceAll(':', '')
  return (
    <section className="card an-dynamics">
      <div className="between">
        <h2>Динамика записей</h2>
        <span className="muted small">
          {bucket === 1 ? 'По дням' : bucket === 7 ? 'По 7 дней' : 'По ' + bucket + ' дн.'}
        </span>
      </div>
      <div className="an-plot">
        <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 320, height: 184 }}>
          <AreaChart data={points} margin={{ top: 12, right: 16, bottom: 0, left: 0 }} accessibilityLayer>
            <defs>
              <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
                <stop stopColor="var(--accent)" stopOpacity=".34" />
                <stop offset="100%" stopColor="var(--accent)" stopOpacity=".02" />
              </linearGradient>
            </defs>
            <CartesianGrid vertical={false} stroke="var(--line)" strokeDasharray="4 4" />
            <XAxis
              dataKey="label"
              stroke="var(--muted)"
              tickLine={false}
              axisLine={false}
              minTickGap={18}
              tickMargin={10}
            />
            <YAxis
              stroke="var(--muted)"
              allowDecimals={false}
              axisLine={false}
              tickLine={false}
              width={34}
              domain={[0, (max: number) => Math.max(max, 1)]}
            />
            <Tooltip
              cursor={{ stroke: 'var(--accent)', strokeDasharray: '4 4' }}
              content={({ active, payload }) => {
                const point = payload?.[0]?.payload
                return active && point ? (
                  <div className="an-tooltip">
                    <span>{rangeTitle(point)}</span>
                    <strong>Записей — {point.entries}</strong>
                  </div>
                ) : null
              }}
            />
            <Area
              type="linear"
              dataKey="entries"
              name="Записи"
              fill={'url(#' + id + ')'}
              stroke="var(--accent)"
              strokeWidth={2.5}
              dot={points.length < 12 ? { r: 3, fill: 'var(--accent)' } : false}
              activeDot={{ r: 5 }}
              isAnimationActive={false}
            />
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </section>
  )
}

function Ranking({ stats, isSkills = false }: { stats: Report; isSkills?: boolean }) {
  const open = useApp((s) => s.open)
  const [time, toggleTime] = useState(!isSkills && stats.minutes > 0)
  const [expanded, setExpanded] = useState(false)
  const metric = time ? 'minutes' : 'days'
  const rows = isSkills ? stats.skills : stats.projects
  const ranking = rows.filter((r) => r[metric] > 0).sort((a, b) => b[metric] - a[metric])
  return (
    <section className="card an-ranking">
      <div className="between">
        <h2>{isSkills ? 'Практика навыков' : 'Проекты'}</h2>
        {isSkills || !stats.minutes ? (
          <span className="small muted">Дни</span>
        ) : (
          <div className="tabs">
            <button className={!time ? 'active' : ''} aria-pressed={!time} onClick={() => toggleTime(false)}>
              Дни
            </button>
            <button className={time ? 'active' : ''} aria-pressed={time} onClick={() => toggleTime(true)}>
              Время
            </button>
          </div>
        )}
      </div>
      {time && <p className="small muted">Всего за период — {duration(stats.minutes)}</p>}
      {ranking.length === 0 && (
        <p className="small muted">
          Укажи {isSkills ? 'навыки' : 'проект'} в записи, чтобы увидеть статистику.
        </p>
      )}
      {ranking.slice(0, expanded ? ranking.length : 5).map((row) => (
        <button
          className="an-bar"
          key={row.name}
          onClick={() =>
            open(
              isSkills ? 'skill' : row.name ? 'project' : 'entry',
              row.name || stats.entries.find((e) => !e.project && !e.rest)?.id,
            )
          }
        >
          <span>{row.name || 'Без проекта'}</span>
          <strong>{time ? duration(row.minutes) : row.days}</strong>
          <i>
            <b
              style={{
                width: (row[metric] / (time ? stats.minutes : ranking[0][metric])) * 100 + '%',
                background: isSkills ? 'var(--blue)' : 'var(--accent)',
              }}
            />
          </i>
        </button>
      ))}
      {ranking.length > 5 && (
        <button className="link small" onClick={() => setExpanded(!expanded)}>
          {expanded ? 'Свернуть' : 'Показать все (' + ranking.length + ')'}
        </button>
      )}
    </section>
  )
}
function Reports() {
  const { data, open } = useApp()
  return (
    <div className="an-reports">
      <button
        className="card an-collect"
        aria-label="Собрать мои достижения"
        onClick={() => open('portfolio')}
      >
        <span>
          <strong>Собрать мои достижения</strong>
          <span>Для резюме, портфолио и отчётов</span>
        </span>
        <i>
          <ArrowUpRight size={26} />
        </i>
      </button>
      <div className="an-report-actions">
        <button onClick={() => open('week')}>
          <CalendarRange />
          Итоги недели
          <ChevronRight />
        </button>
        {data.profile.ai && data.profile.ideas && (
          <button onClick={() => open('ideas')}>
            <Lightbulb />
            Идеи на завтра
            <ChevronRight />
          </button>
        )}
      </div>
    </div>
  )
}

export default function Analytics() {
  const { data, open } = useApp()
  const period = usePeriod('3 месяца')
  const { range, valid } = period
  const stats = valid ? report(data, range) : null
  const key = range.from + range.to
  return (
    <div className="stack an-main">
      <div className="between">
        <h1>Аналитика</h1>
        {!!data.entries.length && (
          <button
            className="btn small an-month-open"
            onClick={() => open('wrapped', data.entries[0].date.slice(0, 7))}
          >
            <Play size={14} fill="currentColor" />
            Итоги месяца
          </button>
        )}
      </div>
      <Periods {...period} />
      {stats && (
        <>
          {!stats.entries.length && !stats.solved.length && !stats.completed.length ? (
            <Empty
              title={
                data.entries.length ? 'За этот период записей пока нет' : 'Посмотри, как меняется твой путь'
              }
              text={
                data.entries.length
                  ? 'Выбери другой период или добавь запись задним числом.'
                  : 'Начни с одной записи. Здесь появятся карта активности и статистика.'
              }
            >
              <div className="chips">
                {data.entries.length > 0 && (
                  <button className="btn" onClick={() => period.select('Всё время')}>
                    <RotateCcw size={16} />
                    Всё время
                  </button>
                )}
                <button className="btn primary" onClick={() => open('editor', range.to)}>
                  Записать день
                  <ArrowRight size={17} />
                </button>
              </div>
            </Empty>
          ) : (
            <>
              <div className="an-grid">
                <Heatmap key={key} stats={stats} range={range} />
                <Numbers stats={stats} range={range} />
              </div>
              <Dynamics stats={stats} range={range} />
              <div className="an-grid ranks" key={key}>
                <Ranking stats={stats} isSkills />
                <Ranking stats={stats} />
              </div>
            </>
          )}
        </>
      )}
      <Reports />
    </div>
  )
}

export function AnalyticsPanel({ panel, id }: Layer) {
  return panel === 'wrapped' ? <Wrapped periodStart={id} /> : panel === 'portfolio' ? <Portfolio /> : null
}
