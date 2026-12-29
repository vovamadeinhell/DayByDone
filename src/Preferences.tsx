import { useState, type ReactNode } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  Bell,
  Check,
  ChevronRight,
  Download,
  Flag,
  FolderOpen,
  Layers3,
  ListChecks,
  Moon,
  PenLine,
  Plus,
  RotateCcw,
  Settings2,
  Sparkles,
  Sun,
  Target,
  Trash2,
  UserRound,
} from 'lucide-react'
import { type Profile, type Panel, today, uid, pretty, unique } from './model'
import { useApp, read, eraseCloud } from './store'
import { DocumentLinks, exportFile } from './Cloud'
import { telegram, telegramMode, botMode, describeError } from './telegram'
import { Sheet } from './ui'
const professions = [
  'Разработчик',
  'Дизайнер',
  'Вайбкодер',
  'Маркетолог',
  'Предприниматель',
  'Студент',
  'Фрилансер',
]
const targets = [
  'Отслеживать прогресс',
  'Развивать навыки',
  'Собирать портфолио',
  'Подготовиться к повышению',
  'Найти работу',
  'Развивать собственный проект',
  'Лучше понимать свою продуктивность',
]
type Editor = { value: Profile; patch: (p: Partial<Profile>) => void }
function Toggle({
  on,
  change,
  children,
  disabled,
}: {
  on: boolean
  change: (v: boolean) => void
  children: ReactNode
  disabled?: boolean
}) {
  return (
    <button
      role="switch"
      type="button"
      disabled={disabled}
      aria-checked={on}
      onClick={() => change(!on)}
      className="between toggle w-full"
    >
      {children}
      <span />
    </button>
  )
}
function Reminders({ value, patch }: Editor) {
  const toast = useApp((s) => s.toast)
  const [pending, setPending] = useState(false)
  function toggleMessages(enabled: boolean) {
    if (!enabled) {
      patch({ notifications: false })
      return
    }
    const app = telegram()
    if (app?.requestWriteAccess && app.isVersionAtLeast('6.9')) {
      setPending(true)
      try {
        app.requestWriteAccess((granted) => {
          setPending(false)
          if (granted) patch({ notifications: true })
          else toast('Для напоминаний разреши боту писать тебе.')
        })
      } catch {
        setPending(false)
        toast('Открой чат с ботом и отправь /start')
      }
    } else patch({ notifications: true })
  }
  const zones = unique([
    value.zone,
    'Europe/Moscow',
    'Asia/Yekaterinburg',
    'Asia/Novosibirsk',
    'Asia/Vladivostok',
    ...(Intl.supportedValuesOf?.('timeZone') ?? []),
  ])
  return (
    <div className="stack">
      {telegramMode && (
        <Toggle on={!!value.notifications} change={toggleMessages} disabled={pending}>
          Разрешить уведомления
        </Toggle>
      )}
      {(!telegramMode || value.notifications) && (
        <>
          <Toggle
            on={value.reminder}
            change={(reminder) =>
              patch({ reminder, ...(reminder && !value.days.length ? { days: [1, 2, 3, 4, 5] } : {}) })
            }
          >
            <span className="row">
              <Bell size={18} />
              Напоминать о записи
            </span>
          </Toggle>
          {value.reminder && (
            <>
              <div className="chips reminder-days">
                {['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'].map((day, i) => {
                  const on = value.days.includes(i + 1)
                  return (
                    <button
                      type="button"
                      key={day}
                      className={'chip' + (on ? ' active' : '')}
                      aria-pressed={on}
                      onClick={() =>
                        patch({ days: on ? value.days.filter((x) => x !== i + 1) : [...value.days, i + 1] })
                      }
                    >
                      {day}
                    </button>
                  )
                })}
              </div>
              <label className="field">
                Время
                <input
                  type="time"
                  required
                  value={value.time}
                  onChange={(e) => e.target.value && patch({ time: e.target.value })}
                />
              </label>
              {!value.days.length && <p className="muted small">Выбери хотя бы один день недели.</p>}
            </>
          )}
          {telegramMode && (
            <>
              <Toggle on={!!value.morning} change={(morning) => patch({ morning })}>
                Подсказка утром · 09:00
              </Toggle>
              <Toggle on={!!value.weekly} change={(weekly) => patch({ weekly })}>
                Итоги недели · Пн, 10:00
              </Toggle>
              <Toggle on={!!value.monthly} change={(monthly) => patch({ monthly })}>
                Итоги месяца · 1-го числа, 10:00
              </Toggle>
              <Toggle on={!!value.quiet} change={(quiet) => patch({ quiet })}>
                Тихие часы
              </Toggle>
              {value.quiet && (
                <>
                  <div className="row">
                    <label className="field">
                      С
                      <input
                        type="time"
                        value={value.quietStart ?? '22:00'}
                        onChange={(e) => e.target.value && patch({ quietStart: e.target.value })}
                      />
                    </label>
                    <label className="field">
                      До
                      <input
                        type="time"
                        value={value.quietEnd ?? '08:00'}
                        onChange={(e) => e.target.value && patch({ quietEnd: e.target.value })}
                      />
                    </label>
                  </div>
                  <p className="small muted">
                    Уведомления в это время пропускаются. Одинаковые часы отключают их на весь день.
                  </p>
                </>
              )}
            </>
          )}
        </>
      )}
      {(telegramMode || value.reminder) && (
        <label className="field">
          Часовой пояс
          <select value={value.zone} onChange={(e) => patch({ zone: e.target.value })}>
            {zones.map((z) => (
              <option key={z}>{z}</option>
            ))}
          </select>
        </label>
      )}
      <p className="small muted">
        {telegramMode
          ? telegram()?.initData === 'simulated'
            ? 'В симуляторе можно настроить расписание. Сообщения в Telegram не отправляются.'
            : 'Запусти бота командой /start. Напоминания об открытых вопросах приходят в выбранную дату в 09:00, если уведомления разрешены.'
          : 'Напоминание появится в открытом приложении. В демо уведомления в Telegram не отправляются.'}
      </p>
    </div>
  )
}
export function Onboarding({ step }: { step?: string }) {
  const { data, update, close, open } = useApp()
  const [n, set] = useState(step === '2' ? 2 : 1)
  const [profile, edit] = useState(data.profile)
  const [custom, other] = useState(!!profile.profession && !professions.includes(profile.profession))
  const patch = (p: Partial<Profile>) => edit({ ...profile, ...p })
  async function finish(start = false, save = true) {
    if (
      await update({
        onboarded: true,
        ...(save
          ? { profile: { ...profile, name: profile.name.trim(), profession: profile.profession.trim() } }
          : {}),
      })
    ) {
      close()
      if (start) open('editor')
    }
  }
  const headings = [
    'Посмотри, как далеко ты продвинулся',
    'Чем ты занимаешься?',
    'Что для тебя важно?',
    'Когда напомнить о дневнике?',
    'Как прошёл твой день?',
  ]
  return (
    <Sheet
      title={'Знакомство · ' + n + ' из 5'}
      footer={
        <div className="between">
          {n > 1 && (
            <button className="icon-btn" aria-label="Назад" onClick={() => set(n - 1)}>
              <ArrowLeft size={19} />
            </button>
          )}
          <button className="small muted" onClick={() => finish(false, n === 5)}>
            Пропустить
          </button>
          <button
            className="btn primary"
            disabled={
              n === 4 && (!telegramMode || profile.notifications) && profile.reminder && !profile.days.length
            }
            onClick={() => (n === 5 ? finish(true) : set(n + 1))}
          >
            {n === 5 ? 'Записать день' : 'Далее'}
            <ArrowRight size={17} />
          </button>
        </div>
      }
    >
      <div className="stack onboarding">
        <div className="on-progress">
          {headings.map((h, i) => (
            <span key={h} className={i < n ? 'active' : ''} />
          ))}
        </div>
        <h2>{headings[n - 1]}</h2>
        {n === 1 && (
          <>
            <img width={56} src="./logo.svg" alt="DayByDone" />
            <p>Записывай свой день, замечай достижения и собирай собственную историю развития.</p>
          </>
        )}
        {n === 2 && (
          <>
            <label className="field">
              Как тебя зовут?
              <input
                placeholder="Имя"
                value={profile.name}
                maxLength={56}
                onChange={(e) => patch({ name: e.target.value })}
              />
            </label>
            <div className="chips">
              {[...professions, 'Другое'].map((title) => {
                const isCustom = title === 'Другое'
                const on = isCustom ? custom : profile.profession === title && !custom
                return (
                  <button
                    key={title}
                    aria-pressed={on}
                    className={'chip' + (on ? ' active' : '')}
                    onClick={() => {
                      other(isCustom)
                      patch({ profession: isCustom ? (custom ? profile.profession : '') : title })
                    }}
                  >
                    {title}
                  </button>
                )
              })}
            </div>
            {custom && (
              <label className="field">
                Твоя профессия
                <input
                  maxLength={120}
                  value={profile.profession}
                  onChange={(e) => patch({ profession: e.target.value })}
                />
              </label>
            )}
          </>
        )}
        {n === 3 && (
          <>
            <p className="muted">Можно выбрать несколько целей.</p>
            {unique([...targets, ...profile.goals.map((g) => g.title)]).map((title) => {
              const on = profile.goals.some((g) => g.title === title)
              return (
                <label key={title} className="row">
                  <input
                    type="checkbox"
                    checked={on}
                    onChange={() =>
                      patch({
                        goals: on
                          ? profile.goals.filter((g) => g.title !== title)
                          : [...profile.goals, { id: uid(), title }],
                      })
                    }
                  />
                  {title}
                </label>
              )
            })}
          </>
        )}
        {n === 4 && <Reminders value={profile} patch={patch} />}
        {n === 5 && (
          <>
            <PenLine className="accent" size={32} />
            <p>Начни с пары строк. Что сегодня получилось? Что хочется запомнить?</p>
            <p className="small muted">
              {telegramMode
                ? 'Разбор с GigaChat можно включить в настройках.'
                : 'В демо всё хранится в этом браузере.'}{' '}
              Не указывай пароли, ключи, данные клиентов и коммерческие секреты.
            </p>
          </>
        )}
      </div>
    </Sheet>
  )
}
function Menu({ panel, icon, children }: { panel: Panel; icon: ReactNode; children: ReactNode }) {
  const open = useApp((s) => s.open)
  return (
    <button className="pref-link row" onClick={() => open(panel)}>
      {icon}
      {children}
      <ChevronRight size={17} />
    </button>
  )
}
export function ProfilePanel() {
  const {
    data: { profile },
    update,
    toast,
    mode,
    close,
  } = useApp()
  const [name, setName] = useState(profile.name)
  const [profession, setJob] = useState(profile.profession)
  return (
    <Sheet
      title="Профиль"
      footer={
        <button
          className="btn primary w-full"
          onClick={async () => {
            if (await update({ profile: { ...profile, name: name.trim(), profession: profession.trim() } })) {
              close()
              toast('Профиль сохранён')
            }
          }}
        >
          Сохранить профиль
        </button>
      }
    >
      <div className="stack">
        <p className="muted small">
          {mode === 'demo' ? 'Демопрофиль' : 'Личный профиль'} · с {pretty(profile.start)}
        </p>
        <label className="field">
          Имя
          <input
            placeholder="Как тебя зовут?"
            maxLength={56}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <label className="field">
          Профессия
          <input
            placeholder="Чем ты занимаешься?"
            maxLength={120}
            value={profession}
            onChange={(e) => setJob(e.target.value)}
          />
        </label>
        <div>
          <Menu panel="goals" icon={<Target />}>
            Мои цели
          </Menu>
          <Menu panel="plan" icon={<ListChecks />}>
            Мой план
          </Menu>
          <Menu panel="projects" icon={<FolderOpen />}>
            Проекты
          </Menu>
          <Menu panel="skills" icon={<Layers3 />}>
            Навыки
          </Menu>
          <Menu panel="settings" icon={<Settings2 />}>
            Настройки
          </Menu>
        </div>
      </div>
    </Sheet>
  )
}
export function Goals() {
  const {
    data: { profile },
    update,
    toast,
  } = useApp()
  const [name, set] = useState('')
  const goals = profile.goals
  function save(list: Profile['goals']) {
    return update({ profile: { ...profile, goals: list } })
  }
  return (
    <Sheet title="Мои цели">
      <div className="stack">
        <form
          className="row"
          onSubmit={async (e) => {
            e.preventDefault()
            if (!name.trim()) return
            if (goals.some((g) => g.title.toLowerCase() === name.trim().toLowerCase())) {
              toast('Такая цель уже есть')
              return
            }
            if (await save([...goals, { title: name.trim(), id: uid() }])) set('')
          }}
        >
          <input
            placeholder="Чего хочешь достичь?"
            aria-label="Новая цель"
            value={name}
            maxLength={200}
            onChange={(e) => set(e.target.value)}
          />
          <button className="btn primary" aria-label="Добавить цель">
            <Plus size={18} />
          </button>
        </form>
        <p className="muted small">Отметь достигнутую цель, чтобы добавить её на карту развития.</p>
        {goals.map((g) => (
          <div className="between" key={g.id}>
            <button
              className="row"
              aria-pressed={!!g.done}
              onClick={() => {
                if (g.done && !confirm('Убрать отметку о достижении с карты?')) return
                save(goals.map((x) => (x.id === g.id ? { ...x, done: g.done ? undefined : today() } : x)))
              }}
            >
              {g.done ? (
                <Check size={20} style={{ color: 'var(--success)' }} />
              ) : (
                <Flag size={20} className="accent" />
              )}
              <span>
                {g.title}
                {g.done && <small className="block muted">{pretty(g.done)}</small>}
              </span>
            </button>
            <button
              className="icon-btn muted"
              aria-label={'Удалить цель «' + g.title + '»'}
              onClick={() =>
                confirm('Удалить цель и её отметку на карте?') && save(goals.filter((x) => x.id !== g.id))
              }
            >
              <Trash2 size={17} />
            </button>
          </div>
        ))}
      </div>
    </Sheet>
  )
}
function TelegramSettings({ value, patch }: Editor) {
  const { data, aiAvailable, aiProvider, toast } = useApp()
  const [deleting, setDeleting] = useState(false)
  const [consent, setConsent] = useState(false)
  const providerChanged = value.ai && (value.aiProvider ?? 'sber') !== aiProvider
  const simulated = telegram()?.initData === 'simulated'
  const onBothost = botMode && import.meta.env.DAYBYDONE_BOTHOST === true
  async function remove() {
    if (
      !confirm(
        'Удалить профиль, все записи, цели и черновики? Отменить это действие невозможно. История переписки с ботом останется в Telegram.' +
          (onBothost ? ' Данные в резервных копиях останутся до замены этих копий.' : ''),
      )
    )
      return
    setDeleting(true)
    try {
      await eraseCloud()
    } catch (error) {
      toast(describeError(error))
      setDeleting(false)
    }
  }
  return (
    <>
      <h3>Сообщения от бота</h3>
      <Reminders value={value} patch={patch} />
      <div className="divider" />
      <h3>GigaChat{aiAvailable ? (aiProvider === 'cloudru' ? ' · Cloud.ru' : ' · Сбер') : ''}</h3>
      {onBothost && aiAvailable && aiProvider === 'cloudru' && (
        <p className="small muted">
          GigaChat 4 получает данные через Cloud.ru только с твоего согласия. Разбор можно отключить в любое
          время.
        </p>
      )}
      {providerChanged && (
        <p className="small muted">
          Поставщик изменился. Отправка приостановлена. Чтобы разрешить передачу новому поставщику, выключи и
          включи разбор заново.
        </p>
      )}
      <Toggle
        on={value.ai}
        disabled={!aiAvailable && !value.ai}
        change={(on) => {
          if (on) setConsent(true)
          else {
            setConsent(false)
            patch({ ai: false, ideas: false })
          }
        }}
      >
        <span className="row">
          <Sparkles size={18} />
          Разбор записей и вопросы
        </span>
      </Toggle>
      {!aiAvailable && (
        <p className="small muted">
          {simulated
            ? 'В симуляторе GigaChat отключён. Данные остаются на этом компьютере.'
            : 'Сервис пока не подключён. Можно вести дневник и заполнять итоги вручную.'}
        </p>
      )}
      {(consent || value.ai) && (
        <div className="stack card small">
          <p>
            Для разбора в GigaChat отправится текст выбранной записи. Бот будет автоматически отправлять текст
            новых записей и дополнений в чате.
          </p>
          <p>
            Для ответов и идей сервис получит вопрос, фрагменты и итоги до шести записей с датами и номерами,
            профессию, цели, названия проектов, отклонённые идеи и общие счётчики.
          </p>
          <p>
            Не указывай пароли, ключи, данные клиентов и коммерческие секреты. Проверяй выводы ИИ. Разрешение
            можно отозвать для будущих запросов.
          </p>
          {consent && (
            <>
              <button
                className="btn primary"
                onClick={() => {
                  patch({ ai: true, aiProvider })
                  setConsent(false)
                }}
              >
                Разрешить передачу в GigaChat ({aiProvider === 'cloudru' ? 'Cloud.ru' : 'Сбер'})
              </button>
              <button className="btn" onClick={() => setConsent(false)}>
                Отмена
              </button>
            </>
          )}
        </div>
      )}
      <Toggle on={value.ai && value.ideas} disabled={!value.ai} change={(ideas) => patch({ ideas })}>
        Предлагать идеи на завтра
      </Toggle>
      <div className="divider" />
      <h3>Данные дневника</h3>
      {onBothost && <DocumentLinks />}
      <p className="small muted">
        {simulated
          ? 'Локальная база очистится при перезапуске симулятора.'
          : onBothost
            ? 'Дневник хранится в базе SQLite на сервере Bothost. На том же диске хранятся до семи ежедневных резервных копий. Сведения об отдельных копиях и сроках хранения есть в политике конфиденциальности.'
            : botMode
              ? 'Дневник хранится в SQLite на компьютере владельца бота. Для тестирования используй примеры без личных данных.'
              : 'Дневник хранится в базе приложения в Telegram Serverless.'}{' '}
        Экспорт включает черновики. Сохрани файл в надёжном месте.
      </p>
      <button className="btn" onClick={() => exportFile(JSON.stringify(data, null, 2))}>
        <Download size={17} />
        Экспорт данных в JSON
      </button>
      <button className="btn danger" disabled={deleting} onClick={remove}>
        <Trash2 size={17} />
        {deleting ? 'Удаляем…' : 'Удалить аккаунт и дневник'}
      </button>
    </>
  )
}
export function Preferences() {
  const { data, update, mode, theme, setTheme, switchMode, storageError } = useApp()
  const { profile } = data
  function patch(p: Partial<Profile>) {
    update({ profile: { ...useApp.getState().data.profile, ...p } })
  }
  return (
    <Sheet title="Настройки">
      <div className="stack preferences">
        <div>
          <Menu icon={<UserRound />} panel="profile">
            Профиль{profile.name ? ' · ' + profile.name : ''}
          </Menu>
          <Menu icon={<RotateCcw />} panel="onboarding">
            Пройти знакомство заново
          </Menu>
        </div>
        <h3>Оформление</h3>
        <div className="tabs">
          <button className={theme === 'dark' ? 'active' : ''} onClick={() => setTheme('dark')}>
            <Moon size={16} />
            Тёмная
          </button>
          <button className={theme === 'light' ? 'active' : ''} onClick={() => setTheme('light')}>
            <Sun size={16} />
            Светлая
          </button>
        </div>
        <div className="divider" />
        {mode === 'telegram' ? (
          <TelegramSettings value={profile} patch={patch} />
        ) : (
          <>
            <Reminders
              value={profile}
              patch={(p) => {
                if (p.reminder && !profile.days.length) p.days = [1, 2, 3, 4, 5]
                if (p.days && !p.days.length) p.reminder = false
                patch(p)
              }}
            />
            <div className="divider" />
            <Toggle on={profile.ai} change={(ai) => patch({ ai })}>
              <span className="row">
                <Sparkles size={18} />
                Демо-ассистент
              </span>
            </Toggle>
            <Toggle
              on={profile.ideas && profile.ai}
              disabled={!profile.ai}
              change={(ideas) => patch({ ideas })}
            >
              Предлагать идеи на завтра
            </Toggle>
            <p className="small muted">
              Разбор текста и ответы работают по локальным правилам. Дневник не отправляется в GigaChat.
            </p>
            <div className="divider" />
            <h3>{mode === 'demo' ? 'Демонстрационный дневник' : 'Личный дневник'}</h3>
            <p className="small muted">
              Дневники хранятся отдельно и только в этом браузере. При очистке данных сайта записи будут
              потеряны. Экспорт содержит все записи, включая черновики.
            </p>
            <button
              className="btn"
              onClick={() => exportFile(storageError ? (read(mode) ?? '') : JSON.stringify(data, null, 2))}
            >
              <Download size={17} />
              Экспорт данных в JSON
            </button>
            <button className="btn primary" onClick={() => switchMode(mode === 'demo' ? 'personal' : 'demo')}>
              {mode === 'personal'
                ? 'Вернуться к демопрофилю'
                : read('personal')
                  ? 'Открыть личный дневник'
                  : 'Начать с пустого дневника'}
            </button>
            <button
              className="btn danger"
              onClick={() => {
                const demo = mode === 'demo'
                if (
                  confirm(
                    demo
                      ? 'Восстановить исходные демо-данные? Все изменения в демопрофиле будут удалены. Личный дневник сохранится.'
                      : 'Удалить все личные записи, черновики и профиль из этого браузера? Действие необратимо.',
                  )
                )
                  switchMode(mode, true)
              }}
            >
              <Trash2 size={17} />
              {mode === 'demo' ? 'Сбросить демонстрационные данные' : 'Удалить личные данные'}
            </button>
          </>
        )}
        <p className="small muted text-center">DayByDone · Small steps. Real growth.</p>
      </div>
    </Sheet>
  )
}
