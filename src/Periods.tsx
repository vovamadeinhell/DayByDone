import { useState } from 'react'
import { CalendarDays } from 'lucide-react'
import { today } from './model'
import { useApp } from './store'
import { overview, periods, type Period, type Range } from './insights'

export function usePeriod(initial: Period) {
  const data = useApp((s) => s.data)
  const [period, select] = useState<Period>(initial)
  const [custom, change] = useState<Range>(() => overview(initial, data))
  const range = period === 'Свой период' ? custom : overview(period, data)
  const valid =
    !!range.from &&
    !!range.to &&
    range.from.length === 10 &&
    range.to.length === 10 &&
    range.from <= range.to &&
    range.to <= today()
  return { period, select, range, valid, change }
}

export function Periods({ period, select, range, valid, change }: ReturnType<typeof usePeriod>) {
  return (
    <div className="an-period">
      <div className="chips" role="group" aria-label="Период">
        {periods.map((p) => (
          <button
            key={p}
            aria-pressed={period === p}
            className={'chip' + (period === p ? ' active' : '')}
            onClick={() => {
              if (p === 'Свой период' && p !== period) change(range)
              select(p)
            }}
          >
            {p === 'Свой период' && <CalendarDays size={15} />}
            {p}
          </button>
        ))}
      </div>
      {period === 'Свой период' && (
        <div className="an-dates">
          <label className="field">
            С
            <input
              type="date"
              max={today()}
              value={range.from}
              onChange={(e) => change({ ...range, from: e.target.value })}
            />
          </label>
          <label className="field">
            По
            <input
              type="date"
              max={today()}
              value={range.to}
              onChange={(e) => change({ ...range, to: e.target.value })}
            />
          </label>
        </div>
      )}
      {!valid && (
        <p role="alert" className="small" style={{ color: 'var(--danger)' }}>
          Выбери даты по порядку, не позднее сегодняшнего дня.
        </p>
      )}
    </div>
  )
}
