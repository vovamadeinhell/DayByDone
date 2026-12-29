import { useEffect, useState } from 'react'
import { CloudOff, RefreshCw, CheckCircle2, CloudUpload } from 'lucide-react'
import { useApp, openCloud, flushCloud } from './store'
import { telegram, telegramMode, botMode, launchData, type Welcome } from './telegram'
import { today } from './model'

export function exportFile(content: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([content], { type: 'application/json' }))
  a.download = 'DayByDone-' + today() + '.json'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}

export function useTelegram() {
  const { tab, layers, syncState, portfolioDirty } = useApp()
  const [sdk, setSdk] = useState(() => telegram())
  const canGoBack = tab !== 'home' || layers.length > 0
  useEffect(() => {
    if (!telegramMode) return
    const script = document.getElementById('telegram-sdk')
    function connected() {
      const app = telegram()
      setSdk(app)
      app?.ready()
      app?.expand()
      if (app?.initData && useApp.getState().syncState === 'offline') void openCloud()
    }
    script?.addEventListener('load', connected)
    connected()
    void openCloud()
    function refresh() {
      if (document.hidden) {
        if (useApp.getState().syncState === 'saving') void flushCloud().catch(() => {})
      } else void openCloud(true)
    }
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      script?.removeEventListener('load', connected)
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [])
  useEffect(() => {
    if (!telegramMode) return
    const app = sdk
    if (!app?.isVersionAtLeast('6.1')) return
    const back = app.BackButton
    function handle() {
      const s = useApp.getState()
      if (s.layers.length) s.close()
      else s.go('home')
    }
    back.onClick(handle)
    if (canGoBack) back.show()
    else back.hide()
    return () => back.offClick(handle)
  }, [canGoBack, sdk])
  useEffect(() => {
    if (!telegramMode) return
    const app = sdk
    if (!app?.isVersionAtLeast('6.2')) return
    if (portfolioDirty || ['saving', 'failed', 'conflict'].includes(syncState))
      app.enableClosingConfirmation()
    else app.disableClosingConfirmation()
  }, [syncState, sdk, portfolioDirty])
}

export function DocumentLinks() {
  return (
    <nav className="diary-docs" aria-label="Документы DayByDone">
      <a href="/privacy" target="_blank" rel="noreferrer">
        Политика конфиденциальности
      </a>
      <a href="/terms" target="_blank" rel="noreferrer">
        Условия использования
      </a>
      <a href="/consent" target="_blank" rel="noreferrer">
        Согласие на обработку данных
      </a>
    </nav>
  )
}

function WelcomeScreen({ info }: { info: Welcome }) {
  const [terms, setTerms] = useState(false)
  const [data, setData] = useState(false)
  return (
    <main className="diary-welcome stack">
      <div className="row">
        <img src="./logo.svg" width={34} alt="" />
        <b>DayByDone</b>
      </div>
      <h1>{info.existingOnly ? 'Личный дневник' : 'Твой дневник развития'}</h1>
      <p>
        {info.existingOnly
          ? 'Создание новых дневников закрыто. Если у тебя уже есть дневник, открой его из своего аккаунта Telegram.'
          : 'Записывай, что получилось за день, и следи за прогрессом по проектам.'}
      </p>
      <p className="small muted">{info.identity}</p>
      {!info.existingOnly && (
        <p className="small muted">
          Дневник привязан к твоему Telegram ID. {info.storage} ИИ и напоминания выключены.
        </p>
      )}
      <DocumentLinks />
      {!info.existingOnly && (
        <div className="diary-choices">
          <label>
            <input type="checkbox" checked={terms} onChange={(e) => setTerms(e.target.checked)} />
            Принимаю условия использования
          </label>
          <label>
            <input type="checkbox" checked={data} onChange={(e) => setData(e.target.checked)} />
            Даю согласие на обработку данных для ведения дневника
          </label>
          <button
            className="btn primary"
            disabled={!data || !terms}
            onClick={() => void openCloud(false, info.revision)}
          >
            Создать дневник
          </button>
        </div>
      )}
      {telegram()?.close && (
        <button className="btn ghost" onClick={() => telegram()?.close()}>
          Закрыть
        </button>
      )}
    </main>
  )
}

export function CloudStart() {
  const state = useApp((s) => s.syncState)
  const welcome = useApp((s) => s.welcome)
  const app = telegram()
  if (state === 'welcome' && welcome) return <WelcomeScreen info={welcome} />
  return (
    <main className="cloud-start stack">
      {state === 'opening' ? (
        <>
          <img src="./logo.svg" width={50} alt="DayByDone" />
          <h2 role="status">Открываем дневник…</h2>
        </>
      ) : state === 'deleted' ? (
        <>
          <CheckCircle2 className="accent" size={42} />
          <h2>Дневник удалён</h2>
          <p>Записи и профиль удалены. Сообщения в чате с ботом можно удалить отдельно в Telegram.</p>
          <button className="btn primary" onClick={() => app?.close()}>
            Закрыть
          </button>
        </>
      ) : (
        <>
          <CloudOff size={42} className="accent" />
          <h2>Не удалось открыть дневник</h2>
          <p role="alert">
            {!launchData()
              ? 'Открой DayByDone из чата с ботом в Telegram.'
              : !botMode && !app?.Serverless
                ? 'Обнови Telegram и открой приложение ещё раз.'
                : 'Проверь подключение и попробуй ещё раз. Если ошибка повторится, открой приложение заново из чата с ботом.'}
          </p>
          <button className="btn primary" onClick={() => void openCloud()}>
            <RefreshCw size={18} />
            Повторить
          </button>
        </>
      )}
    </main>
  )
}

export function SyncStatus() {
  const { syncState: state, data, syncHint } = useApp()
  if (state === 'saving')
    return (
      <div className="cloud-progress" role="status">
        <CloudUpload size={15} />
        Сохраняем…
      </div>
    )
  if (state !== 'failed' && state !== 'conflict') return null
  const conflict = state === 'conflict'
  return (
    <section className="cloud-error" role="alert">
      <strong>{conflict ? 'Дневник изменился в другом окне.' : 'Изменения пока не сохранены.'}</strong>
      <p>
        {conflict
          ? 'Скачай свою копию перед обновлением. Изменения из этого окна будут потеряны.'
          : syncHint || 'Проверь соединение и повтори сохранение.'}
      </p>
      <div className="chips">
        <button className="chip" onClick={() => exportFile(JSON.stringify(data, null, 2))}>
          Скачать копию
        </button>
        {conflict ? (
          <button
            className="chip active"
            onClick={() => {
              if (confirm('Загрузить последнюю версию? Несохранённые изменения будут потеряны.'))
                void openCloud()
            }}
          >
            Обновить
          </button>
        ) : (
          <button className="chip active" onClick={() => void flushCloud().catch(() => {})}>
            Повторить
          </button>
        )}
      </div>
    </section>
  )
}
