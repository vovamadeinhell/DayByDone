import './style.css'
import { lazy, Suspense, useEffect, useLayoutEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { MotionConfig, motion } from 'motion/react'
import { ChartNoAxesColumn, BookOpen, House, Route, Plus, Sparkles, Settings2, UserRound } from 'lucide-react'
import { useApp, read, write, startLocal, refreshBrowser } from './store'
import { type Layer, type Tab, today } from './model'
import { Toast } from './ui'
import Home from './Home'
import { reminderDay } from './reminder'
import { telegramMode } from './telegram'
import { useTelegram, CloudStart, SyncStatus } from './Cloud'
import './shell.css'

const Journal = lazy(() => import('./Journal'))
const Journey = lazy(() => import('./Journey'))
const Analytics = lazy(() => import('./Analytics'))
const JournalPanel = lazy(() => import('./Journal').then((m) => ({ default: m.JournalPanel })))
const JourneyPanel = lazy(() => import('./Journey').then((m) => ({ default: m.JourneyPanel })))
const AnalyticsPanel = lazy(() => import('./Analytics').then((m) => ({ default: m.AnalyticsPanel })))
const Extras = lazy(() => import('./Extras'))

function Panel(props: Layer) {
  if (['editor', 'entry', 'recall', 'achievement'].includes(props.panel)) return <JournalPanel {...props} />
  if (['milestone', 'projects', 'project', 'skills', 'skill', 'questions'].includes(props.panel))
    return <JourneyPanel {...props} />
  if (['wrapped', 'portfolio'].includes(props.panel)) return <AnalyticsPanel {...props} />
  return <Extras {...props} />
}
const icons = { home: House, journal: BookOpen, journey: Route, analytics: ChartNoAxesColumn }
const names = { home: 'Главная', journal: 'Дневник', journey: 'Путь', analytics: 'Аналитика' }
const pages = { home: Home, journal: Journal, journey: Journey, analytics: Analytics }
function BottomNav() {
  const { tab, open, go } = useApp()
  const button = (key: Tab) => {
    const Icon = icons[key]
    return (
      <button onClick={() => go(key)} aria-current={tab === key ? 'page' : undefined}>
        <Icon size={22} />
        {names[key]}
      </button>
    )
  }
  return (
    <nav className="bottom-nav" aria-label="Разделы">
      {button('home')}
      {button('journal')}
      <button className="new-action" aria-label="Добавить запись" onClick={() => open('editor')}>
        <Plus size={28} />
      </button>
      {button('journey')}
      {button('analytics')}
    </nav>
  )
}
function Avatar() {
  const profile = useApp((s) => s.data.profile)
  return <span className="avatar">{profile.name.charAt(0).toUpperCase() || <UserRound size={20} />}</span>
}
function Top() {
  const {
    open,
    go,
    mode,
    data: { profile },
  } = useApp()
  return (
    <header className="topbar">
      <div className="wrap between">
        <div className="row">
          <button className="brand" onClick={() => go('home')}>
            <img width="35" height="35" src="./logo.svg" alt="" />
            DayByDone
          </button>
          {mode === 'demo' && (
            <button className="demo-mark" onClick={() => open('settings')}>
              Демо
            </button>
          )}
        </div>
        <div className="row tools">
          {profile.ai && (
            <button className="assistant-launch" onClick={() => open('assistant')} aria-label="ИИ-ассистент">
              <Sparkles size={18} />
              <span>ИИ-ассистент</span>
            </button>
          )}
          <button className="icon-btn" onClick={() => open('settings')} aria-label="Настройки">
            <Settings2 size={21} />
          </button>
          <button onClick={() => open('profile')} aria-label="Профиль" className="profile">
            <Avatar />
          </button>
        </div>
      </div>
    </header>
  )
}
function Loading() {
  return (
    <div className="skeleton" role="status" aria-label="Загрузка">
      <div />
      <div />
      <div />
    </div>
  )
}

function App() {
  useTelegram()
  const { tab, layers, theme, storageError, mode, toast, data, syncState } = useApp()
  useEffect(() => {
    if (mode === 'telegram' || layers.length) return
    refreshBrowser()
    window.addEventListener('storage', refreshBrowser)
    return () => window.removeEventListener('storage', refreshBrowser)
  }, [mode, layers.length])
  useEffect(() => {
    if (mode === 'telegram' || layers.length || !data.profile.reminder) return
    const check = () => {
      if (document.hidden) return
      const day = reminderDay(data)
      const key = 'reminded.' + mode
      if (day && read(key) !== day) {
        toast('Время для дневника. Как прошёл твой день?')
        write(key, day)
      }
    }
    check()
    const timer = setInterval(check, 30000)
    document.addEventListener('visibilitychange', check)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', check)
    }
  }, [mode, data, layers, toast])
  const [date, setDate] = useState(today)
  useEffect(() => {
    const tick = setInterval(() => setDate(today()), 30000)
    return () => clearInterval(tick)
  }, [])
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme
    document
      .querySelector('meta[name=theme-color]')
      ?.setAttribute('content', theme === 'dark' ? '#0B0D12' : '#F3F4FA')
  }, [theme])
  if (mode === 'telegram' && ['opening', 'welcome', 'offline', 'deleted'].includes(syncState))
    return <CloudStart />
  const Page = pages[tab]
  return (
    <MotionConfig reducedMotion="user">
      <Top />
      {mode === 'telegram' && !layers.length && <SyncStatus />}
      <main className="wrap contents-main" key={date}>
        {storageError && (
          <p role="alert" className="card">
            {navigator.locks
              ? 'Не удалось открыть локальные данные. Сохранение приостановлено. Проверь доступ к хранилищу браузера.'
              : 'Безопасное сохранение в нескольких вкладках недоступно. Открой дневник по HTTPS в современном браузере.'}
          </p>
        )}
        <Suspense fallback={<Loading />}>
          <motion.div
            key={tab}
            initial={{ opacity: 0.6, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.2 }}
          >
            <Page />
          </motion.div>
        </Suspense>
      </main>
      <BottomNav />
      {!layers.length && <Toast />}
      {layers.map((layer, i) => (
        <Suspense key={layer.panel + i} fallback={<div className="notice">Загрузка…</div>}>
          <Panel {...layer} />
        </Suspense>
      ))}
    </MotionConfig>
  )
}
const mountApp = () => createRoot(document.getElementById('root')!).render(<App />)
const launch = (window as Window & { dayByDoneMount?: (start: () => void) => void }).dayByDoneMount
if (import.meta.env.MODE === 'bot' && launch) launch(mountApp)
else if (telegramMode) mountApp()
else void startLocal().then(mountApp)
