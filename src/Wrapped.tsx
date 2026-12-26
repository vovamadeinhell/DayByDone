import { telegramMode } from './telegram'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { motion, useReducedMotion } from 'motion/react'
import { ArrowLeft, ArrowRight, Check, ChevronRight, Download, Eye, LockKeyhole } from 'lucide-react'
import { today, unique } from './model'
import { disclaimer } from './ai'
import { useApp } from './store'
import { Count, Empty, Sheet } from './ui'
import { monthTitle, publicSummary, stories } from './monthStory'
import { reportStart } from './insights'
import { drawOrbit, publicImage } from './storyArt'
import './wrapped.css'

function Artwork({ index }: { index: number }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useLayoutEffect(() => {
    const target = canvas.current
    const ctx = target?.getContext('2d')
    if (!target || !ctx) return
    function draw() {
      if (!target || !ctx) return
      const scale = Math.min(target.clientWidth / 360, target.clientHeight / 224) * window.devicePixelRatio
      target.width = 360 * scale
      target.height = 224 * scale
      ctx.setTransform(scale, 0, 0, scale, 0, 0)
      drawOrbit(ctx, index)
    }
    draw()
    const observer = new ResizeObserver(draw)
    observer.observe(target)
    return () => observer.disconnect()
  }, [index])
  return <canvas className="story-art" width={1080} height={672} ref={canvas} aria-hidden />
}

export function Wrapped({ periodStart }: { periodStart?: string }) {
  const { data, open, close, toast } = useApp()
  const month = reportStart(periodStart?.length === 7 ? periodStart + '-01' : periodStart)?.slice(0, 7)
  const months = unique([
    today().slice(0, 7),
    month ?? '',
    ...data.entries.map((e) => e.date.slice(0, 7)),
    ...data.projects.map((p) => p.end?.slice(0, 7) ?? ''),
    ...Object.values(data.issues).map((i) => i.solvedAt?.slice(0, 7) ?? ''),
  ])
    .sort()
    .reverse()
  const [current, select] = useState(
    month && months.includes(month) ? month : data.entries[0]?.date.slice(0, 7) || months[0],
  )
  const [index, setIndex] = useState(0)
  const [direction, setDirection] = useState(1)
  const [preview, showPreview] = useState('')
  const reduced = useReducedMotion()
  const slides = useMemo(() => stories(data, current), [data, current])
  const slide = slides[index]
  function change(next: number) {
    if (next >= 0 && next < slides.length) {
      setDirection(next > index ? 1 : -1)
      setIndex(next)
    }
  }
  function loadPreview() {
    try {
      showPreview(publicImage(current, publicSummary(slide, index)))
    } catch {
      toast('Браузер не поддерживает создание PNG')
    }
  }
  if (preview)
    return (
      <Sheet title="Предпросмотр PNG" full>
        <div className="story-preview">
          <img src={preview} alt="Карточка со статистикой месяца для сохранения" />
          <p className="small muted">
            <LockKeyhole size={14} /> Только цифры за месяц. Текст записей, имена и названия проектов скрыты.
          </p>
          <div className="chips">
            <button className="btn" onClick={() => showPreview('')}>
              <ArrowLeft size={16} />
              Назад
            </button>
            <a
              className="btn primary"
              href={preview}
              download={'DayByDone-' + current + '-' + (index + 1) + '.png'}
            >
              <Download size={16} />
              Сохранить PNG
            </a>
          </div>
        </div>
      </Sheet>
    )
  return (
    <Sheet title="Итоги месяца" full>
      <div
        className="story-view"
        onKeyDown={(e) => {
          if (e.target instanceof HTMLSelectElement) return
          if (e.key === 'ArrowLeft') change(index - 1)
          if (e.key === 'ArrowRight') change(index + 1)
        }}
      >
        <div className="story-controls">
          <select
            aria-label="Месяц отчёта"
            value={current}
            onChange={(e) => {
              select(e.target.value)
              setIndex(0)
            }}
          >
            {months.map((m) => (
              <option value={m} key={m}>
                {monthTitle(m)}
              </option>
            ))}
          </select>
          {slide && (
            <span>
              {index + 1} / {slides.length}
            </span>
          )}
        </div>
        {!slide ? (
          <Empty title="Здесь пока тихо" text="Выбери другой месяц или начни с первой записи.">
            <button className="btn primary" onClick={() => open('editor')}>
              Записать день
            </button>
          </Empty>
        ) : (
          <>
            <div className="story-tracks" role="group" aria-label="Истории">
              {slides.map((s, i) => (
                <button
                  key={i}
                  aria-label={s.title}
                  aria-current={i === index ? 'step' : undefined}
                  className={i <= index ? 'seen' : ''}
                  onClick={() => change(i)}
                >
                  <i />
                </button>
              ))}
            </div>
            <motion.section
              className="story-content"
              aria-live="polite"
              key={current + index}
              initial={reduced ? false : { opacity: 0.3, x: direction * 24 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ duration: 0.23, ease: 'easeOut' }}
              drag={reduced ? false : 'x'}
              dragConstraints={{ left: 0, right: 0 }}
              dragElastic={0.16}
              onDragEnd={(_, info) => {
                if (Math.abs(info.offset.x) > 52) change(index + (info.offset.x < 0 ? 1 : -1))
              }}
            >
              <Artwork index={index} />
              <h2>{slide.title}</h2>
              <div className="story-number">
                <Count value={slide.count} />
              </div>
              <p>{slide.caption}</p>
              {slide.details.length > 0 && (
                <div className="story-details">
                  {slide.details.map((item, i) =>
                    item.panel ? (
                      <button key={i} onClick={() => open(item.panel!, item.id)}>
                        <span>{item.text}</span>
                        {item.note && <small>{item.note}</small>}
                        <ChevronRight size={16} />
                      </button>
                    ) : (
                      <p key={i}>{item.text}</p>
                    ),
                  )}
                  {slide.disclaimer && (
                    <p className="story-disclaimer">
                      {!telegramMode && 'Демо · '}
                      {disclaimer}
                    </p>
                  )}
                </div>
              )}
            </motion.section>
            <div className="story-actions">
              <button
                className="icon-btn"
                aria-label="Предыдущая история"
                disabled={!index}
                onClick={() => change(index - 1)}
              >
                <ArrowLeft size={20} />
              </button>
              <button className="btn small" onClick={loadPreview}>
                <Eye size={16} />
                Предпросмотр PNG
              </button>
              {index === slides.length - 1 ? (
                <button className="icon-btn forward" aria-label="Завершить просмотр" onClick={close}>
                  <Check size={20} />
                </button>
              ) : (
                <button
                  className="icon-btn forward"
                  aria-label="Следующая история"
                  onClick={() => change(index + 1)}
                >
                  <ArrowRight size={20} />
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </Sheet>
  )
}
