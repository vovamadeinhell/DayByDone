import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Check, ChevronRight, Copy, Download, FileText } from 'lucide-react'
import { useApp } from './store'
import { Empty, Sheet } from './ui'
import { pretty } from './model'
import { report, type Range } from './insights'
import { Periods, usePeriod } from './Periods'
import { formats, portfolioSources, portfolioText, selectedSources, type OutputFormat } from './portfolioText'

function download(content: string, range: Range) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([content], { type: 'text/markdown;charset=utf-8' }))
  link.download = 'DayByDone-' + range.from + '-' + range.to + '.md'
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 30000)
}

export function Portfolio() {
  const { data, open, toast } = useApp()
  const period = usePeriod('Всё время')
  const [selected, select] = useState<string[] | null>(null)
  const [format, setFormat] = useState<OutputFormat>(formats[0])
  const [includeSources, setIncludeSources] = useState(false)
  const [result, edit] = useState<string | null>(null)
  const [original, keep] = useState('')
  const ref = useRef<HTMLTextAreaElement>(null)
  const content = useRef<HTMLDivElement>(null)
  const editing = result !== null
  const dirty = editing && result !== original
  useLayoutEffect(() => {
    if (!dirty) return
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault()
      event.returnValue = true
    }
    useApp.setState({ portfolioDirty: true })
    window.addEventListener('beforeunload', warn)
    return () => {
      window.removeEventListener('beforeunload', warn)
      useApp.setState({ portfolioDirty: false })
    }
  }, [dirty])
  useLayoutEffect(() => {
    content.current?.closest('.sheet-body')?.scrollTo(0, 0)
  }, [editing])
  const {
    valid,
    range: { from, to },
  } = period
  const sources = useMemo(
    () => (valid ? portfolioSources(data, report(data, { from, to })) : []),
    [data, valid, from, to],
  )
  const available = new Set(sources.map((s) => s.project))
  const choices = selected ?? []
  const missing = choices.filter((name) => !available.has(name))
  const projects = [...available, ...missing]
  const entries = selectedSources(sources, selected)
  function compose() {
    if (!entries.length) return
    const text = portfolioText(entries, data.projects, period.range, format, includeSources)
    edit(text)
    keep(text)
  }
  async function copy() {
    if (!result) return
    try {
      await navigator.clipboard.writeText(result)
      toast('Текст скопирован')
    } catch {
      ref.current?.select()
      toast('Текст выделен. Выбери «Копировать» в меню.')
    }
  }
  function back() {
    if (!dirty || window.confirm('Вернуться к выбору? Правки в тексте будут потеряны.')) edit(null)
  }
  return (
    <Sheet
      title="Собрать мои достижения"
      wide
      footer={
        result !== null ? (
          <div className="chips">
            <button className="btn" onClick={back}>
              Назад
            </button>
            <button className="btn" disabled={!result.trim()} onClick={copy}>
              <Copy size={16} />
              Копировать
            </button>
            <button
              className="btn primary"
              disabled={!result.trim()}
              onClick={() => download(result, period.range)}
            >
              <Download size={16} />
              Markdown
            </button>
          </div>
        ) : (
          <button className="btn primary w-full" disabled={!entries.length} onClick={compose}>
            <FileText size={18} />
            Собрать текст
          </button>
        )
      }
    >
      <div className="an-portfolio stack" ref={content}>
        {result !== null ? (
          <section className="stack">
            <p className="small muted">
              Проверь черновик перед отправкой. Текст можно изменить здесь.
              {original.includes('[') && ' Вместо вопросов в скобках впиши недостающие факты.'}
            </p>
            <textarea
              ref={ref}
              aria-label="Текст для портфолио"
              rows={12}
              value={result}
              onChange={(e) => edit(e.target.value)}
            />
            <details>
              <summary>Связанные записи · {entries.length}</summary>
              {entries.map((e) => (
                <button className="an-source" key={e.id} onClick={() => open('entry', e.id)}>
                  <span>
                    {pretty(e.date)} · {e.project || 'Без проекта'}
                    {e.solvedOn && (
                      <small className="block muted">
                        Дата решения — {[...new Set(e.solvedOn)].map((date) => pretty(date)).join(', ')}
                      </small>
                    )}
                  </span>
                  <ChevronRight size={16} />
                </button>
              ))}
            </details>
          </section>
        ) : (
          <>
            <p className="small muted">
              Текст собирается на устройстве из твоих записей. Перед экспортом его можно отредактировать.
            </p>
            <h3>Период</h3>
            <Periods {...period} />
            {!!projects.length && (
              <>
                <h3>Проекты</h3>
                <div className="chips">
                  <button
                    className={'chip' + (selected === null ? ' active' : '')}
                    aria-pressed={selected === null}
                    onClick={() => select(null)}
                  >
                    Все
                  </button>
                  {projects.map((name) => (
                    <button
                      className={'chip' + (choices.includes(name) ? ' active' : '')}
                      key={name}
                      aria-pressed={choices.includes(name)}
                      onClick={() =>
                        select(
                          choices.includes(name) ? choices.filter((n) => n !== name) : [...choices, name],
                        )
                      }
                    >
                      {choices.includes(name) && <Check size={14} />}
                      {name || 'Без проекта'}
                    </button>
                  ))}
                </div>
                {period.valid && missing.length > 0 && (
                  <p role="status" className="small muted">
                    Нет записей или решений за этот период по проектам «
                    {missing.map((name) => name || 'Без проекта').join('», «')}».
                  </p>
                )}
              </>
            )}
            {period.valid && !entries.length ? (
              <Empty
                title="Пока нечего собрать"
                text={
                  selected === null
                    ? 'Добавь запись с достижениями или выбери другой период.'
                    : 'Выбери проект, нажми «Все» или измени период.'
                }
              />
            ) : (
              <>
                <h3>Формат</h3>
                <div className="an-formats">
                  {formats.map((f) => (
                    <button key={f} aria-pressed={format === f} onClick={() => setFormat(f)}>
                      <i />
                      {f}
                    </button>
                  ))}
                </div>
                <label className="row">
                  <input
                    type="checkbox"
                    checked={includeSources}
                    onChange={(e) => setIncludeSources(e.target.checked)}
                  />
                  <span>
                    Включить источники
                    <span className="block small muted">
                      В конце текста появятся даты записей и решений без ссылок на дневник.
                    </span>
                  </span>
                </label>
                <p className="small muted">Записей для черновика — {entries.length}</p>
              </>
            )}
          </>
        )}
      </div>
    </Sheet>
  )
}
