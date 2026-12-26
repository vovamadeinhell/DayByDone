import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { animate, useReducedMotion } from 'motion/react'
import { Sprout, X } from 'lucide-react'
import { SyncStatus } from './Cloud'
import { telegramMode } from './telegram'
import { useApp } from './store'
export function Count({ value }: { value: number }) {
  const reduce = useReducedMotion()
  const [display, set] = useState(reduce ? value : 0)
  useEffect(() => {
    if (reduce) {
      set(value)
      return
    }
    const run = animate(0, value, { duration: 0.52, ease: 'easeOut', onUpdate: (n) => set(Math.round(n)) })
    return () => run.stop()
  }, [reduce, value])
  return <span style={{ fontVariantNumeric: 'tabular-nums' }}>{display}</span>
}
export function Empty({ title, text, children }: { title: string; text?: string; children?: ReactNode }) {
  return (
    <div className="empty-state stack">
      <Sprout className="accent" size={32} />
      <h3>{title}</h3>
      {text && <p className="muted">{text}</p>}
      {children}
    </div>
  )
}
export function Toast() {
  const message = useApp((s) => s.message)
  return message ? (
    <div className="notice" role="status">
      {message}
    </div>
  ) : null
}
export function Sheet({
  title,
  children,
  wide,
  full,
  footer,
}: {
  title: ReactNode
  children: ReactNode
  wide?: boolean
  full?: boolean
  footer?: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const label = useId()
  const close = useApp((s) => s.close)
  useLayoutEffect(() => {
    const d = ref.current!
    d.showModal()
    return () => d.close()
  }, [])
  return (
    <dialog
      ref={ref}
      aria-labelledby={label}
      className={'sheet' + (wide ? ' sheet-wide' : '') + (full ? ' sheet-full' : '')}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target === ref.current) close()
      }}
    >
      <div className="sheet-panel">
        <div className="sheet-head between">
          <h2 id={label}>{title}</h2>
          <button aria-label="Закрыть" className="icon-btn" onClick={close}>
            <X size={21} />
          </button>
        </div>
        {telegramMode && <SyncStatus />}
        <div className="sheet-body">{children}</div>
        {footer && <div className="sheet-foot">{footer}</div>}
        <Toast />
      </div>
    </dialog>
  )
}
