import { api, cache, kv, tasks } from 'sdk'
import { hasReceipt, loadUser, readAIConsent, readUserIfPresent, saveUser } from './repository.js'
import { analyze } from './intelligence.js'
import { validEntry, validateData } from './protocol.js'
import { confirmDraft, manualDraft } from './analysisText.js'
import { wallClock, summarize, suggestion, normalize, disclaimer } from './botTime.js'

const commands = {
  start: 'Начало работы',
  today: 'Запись за сегодня',
  journal: 'Дневник',
  journey: 'Карта развития',
  stats: 'Статистика',
  week: 'Итоги недели',
  month: 'Итоги месяца',
  ideas: 'Идеи на завтра',
  projects: 'Проекты',
  settings: 'Настройки',
  check: 'Проверка GigaChat и уведомлений',
  help: 'Помощь',
}
const help = Object.entries(commands)
  .map(([k, v]) => '/' + k + ' — ' + v)
  .join('\n')
const warning = 'Не указывай пароли, ключи, данные клиентов и коммерческие секреты.'
const openRoutes = {
  journal: 'journal',
  journey: 'journey',
  stats: 'analytics',
  week: 'week',
  month: 'wrapped',
  ideas: 'ideas',
  projects: 'projects',
  settings: 'settings',
  today: 'editor',
}
const prompts = [
  'Что сегодня заняло больше всего времени?',
  'Какую задачу удалось закончить?',
  'Что ты попробовал впервые?',
  'Какую проблему удалось решить?',
  'Кому ты сегодня помог?',
  'Что нового ты узнал?',
  'Что хотелось бы продолжить завтра?',
]
const modeKey = (id) => 'bot:mode:' + id
const retryKey = (id) => 'bot:retry:' + id
const callback = (text, data) => ({ text, callback_data: data })
const common = [[callback('Помоги вспомнить', 'recall'), callback('Сегодня отдыхаю', 'rest')]]
const clip = (text, max) =>
  text.length <= max
    ? text
    : Array.from(text.slice(0, max - 1))
        .slice(0, -1)
        .join('') + '…'
const list = (items, max = 4) =>
  items
    .slice(0, max)
    .map((x) => '• ' + clip(x, 240))
    .join('\n') || '—'
const keyFor = (action, rev) => action + ':' + rev
async function appButton(route) {
  let username = await cache.get('bot:username')
  if (!username) {
    username = (await api.getMe()).username
    await cache.set('bot:username', username, { ttl: 1800 })
  }
  return { text: 'Открыть приложение', url: 'https://t.me/' + username + '?startapp=' + route }
}

export async function send(id, text, route = 'home', buttons = []) {
  const app = await appButton(route)
  await api.sendMessage({
    chat_id: id,
    text: clip(text, 4096),
    protect_content: true,
    link_preview_options: { is_disabled: true },
    reply_markup: { inline_keyboard: [...buttons, [app]] },
  })
}
export function isPrivate(user, chat) {
  return (
    Number.isSafeInteger(user?.id) &&
    user.id > 0 &&
    !user.is_bot &&
    chat?.type === 'private' &&
    chat.id === user.id
  )
}
const receipt = (update) => 'bot:update:' + update
export async function handleUpdate(user, ctx, process) {
  const update = ctx?.update?.update_id
  if (!Number.isSafeInteger(update) || update < 0) return
  const key = receipt(update)
  try {
    // Resume a pending SQLite write before checking its receipt. Do not count
    // retries of the same Telegram message against the user's burst limit.
    if (await hasReceipt(user.id, key)) return
    const fresh = await cache.add('bot:counted:' + update, true, { ttl: 60 })
    const count = fresh ? await cache.incr('bot:burst:' + user.id, 1, { ttl: 60 }) : 0
    if (count === 25) await send(user.id, 'Слишком много сообщений. Подожди минуту.')
    if (count <= 24) await process(update)
    // Mutations already persisted a receipt with their redo data. Read-only
    // commands and unsupported messages are acknowledged after handling.
    await kv.add(key, true, { ttl: 172800 })
  } catch (e) {
    // A rejected update leaves the poller's offset unchanged. Strip the SQL
    // and any personal data before crossing the runtime boundary.
    if (/SQLITE|DATABASE_BUSY|UNAVAILABLE/i.test(String(e?.code) + ' ' + e?.message))
      throw Error('RETRY_UPDATE')
    const msg =
      e?.message === 'CONFLICT'
        ? 'Дневник уже изменился. Проверь актуальную запись в приложении и повтори действие.'
        : 'Не удалось завершить действие. Проверь дневник и попробуй ещё раз.'
    // The platform logs unhandled errors. Never include payloads or API errors.
    try {
      await send(user.id, msg, 'journal')
    } catch {}
  }
}

function blank(text, date, update) {
  return {
    id: 'bot-' + update,
    date,
    text,
    project: '',
    minutes: 0,
    mood: '',
    links: [],
    favorite: false,
    pinned: [],
    rest: false,
    tasks: [],
    achievements: [],
    knowledge: [],
    skills: [],
    difficulties: [],
    questions: [],
    solutions: [],
    next: [],
  }
}
function showDraft(id, state, note = '', retry = '') {
  const {
    data: {
      drafts: { bot: e },
      profile,
    },
    revision,
  } = state
  const idea = profile.ai && profile.ideas && e.next[0]
  const text = [
    'Черновик · ' + e.date.split('-').reverse().join('.'),
    clip(e.text, 620),
    'Выполненные задачи\n' + list(e.tasks, 3),
    'Навыки\n' + clip(e.skills.join(', ') || '—', 260),
    'Трудности и вопросы\n' + list([...e.difficulties, ...e.questions], 2),
    e.achievements.length ? 'Достижения\n' + list(e.achievements, 2) : '',
    idea ? 'Идея на завтра\n' + clip(idea, 260) + '\n' + disclaimer : '',
    note,
    'Проверь итог перед сохранением. Новые сообщения дополнят черновик.',
  ]
    .filter(Boolean)
    .join('\n\n')
  return send(id, text, 'botdraft', [
    ...(retry ? [[callback('Повторить разбор', retry)]] : []),
    [callback('Сохранить', keyFor('save', revision)), callback('Редактировать', keyFor('edit', revision))],
    [callback('Добавить ещё', keyFor('append', revision)), callback('Помоги вспомнить', 'recall')],
    [callback('Сегодня отдыхаю', 'rest')],
  ])
}
async function writeDraft(user, state, draft, update, drafts = state.data.drafts) {
  const data = { ...state.data, drafts: { ...drafts, bot: draft } }
  const { revision } = await saveUser(user, validateData(data), state.revision, state.data, receipt(update))
  return { data, revision }
}
const analysisFailures = {
  AI_TIMEOUT: 'GigaChat не успел ответить.',
  AI_BUSY: 'Сервис занят. Попробуй повторить разбор чуть позже.',
  AI_RESPONSE: 'Не удалось разобрать ответ GigaChat.',
  AI_LIMIT: 'Исчерпан суточный лимит запросов к GigaChat.',
  AI_DISABLED: 'Проверь согласие на разбор в настройках.',
  AI_REPLAY: 'Этот запрос уже обработан.',
  INVALID_INPUT: 'Проверь длину и содержимое текста.',
}
function failureReason(code) {
  return Object.hasOwn(analysisFailures, code) ? analysisFailures[code] : 'Разбор ИИ недоступен.'
}

// These two actions are opt-in, private and independent. Never use the
// user's entries or the text following /check as the diagnostic prompt.
const example = 'В Figma собрал макет формы входа и настроил автолейаут.'
async function offerChecks(id, update) {
  const account = await readAIConsent(id)
  if (!account) return send(id, 'Для проверки сначала открой приложение и создай дневник.')
  const { profile, revision } = account
  const buttons = []
  async function offer(action, label) {
    const token = keyFor(action, revision) + ':' + update
    await kv.set('bot:' + action + ':' + id, token, { ttl: 900 })
    buttons.push([callback(label, token)])
  }
  if (profile.ai) await offer('checkAI', 'Проверить GigaChat')
  await offer('checkBell', 'Напоминание через 15 с')
  return send(
    id,
    [
      'Проверка DayByDone',
      profile.ai
        ? 'GigaChat получит только этот пример и использует один запрос из дневного лимита.\n\n«' +
          example +
          '»'
        : 'Разбор отключён. Для проверки GigaChat нужно согласие в настройках приложения.',
      'Кнопка «Напоминание через 15 с» отправит одно сообщение даже при выключенных уведомлениях или в тихие часы.',
      'Записи, черновики и расписание не изменятся. Кнопки действуют 15 минут.',
    ].join('\n\n'),
    'settings',
    buttons,
  )
}

async function runCheck(user, action, payload, rev, update) {
  const id = user.id
  const current = await readAIConsent(id)
  const expired = () => send(id, 'Кнопка уже использована или устарела. Новая проверка — /check.')
  if (!current || String(current.revision) !== rev) return expired()
  const { profile, revision } = current
  if (action === 'checkAI' && !profile.ai) return send(id, analysisFailures.AI_DISABLED, 'settings')
  const used = await kv.compareAndSwap('bot:' + action + ':' + id, payload, 'used', { ttl: 1 })
  if (!used.ok) return expired()
  if (action === 'checkBell') {
    // One explicit request, separate from the recurring notification settings.
    if (!(await cache.add('bot:checkBellLimit:' + id, true, { ttl: 60 })))
      return send(id, 'Проверить доставку можно один раз в минуту.')
    await kv.set('bot:checkPending:' + id, update, { ttl: 120 })
    await tasks.enqueue('reminders', { test: { id, revision, update } }, { delay: 15 })
    return send(id, 'Через 15 секунд пришлю одно тестовое напоминание в этот чат.')
  }
  const started = Date.now()
  let result
  try {
    result = await analyze(user, example, profile, 'check-' + update, revision)
  } catch (error) {
    return send(id, failureReason(error?.message) + ' Проверить ещё раз — /check.', 'settings')
  }
  if ((await readAIConsent(id))?.revision !== revision) return expired()
  const elapsed = ((Date.now() - started) / 1000).toFixed(1).replace('.', ',')
  return send(
    id,
    [
      'GigaChat ответил за ' + elapsed + ' с.',
      result.tasks.length ? 'Задачи\n' + list(result.tasks, 2) : 'В примере не выделены задачи.',
      result.skills.length ? 'Навыки\n' + list(result.skills, 2) : '',
      'Тестовый пример в дневник не добавлен.',
    ]
      .filter(Boolean)
      .join('\n\n'),
    'settings',
  )
}
async function preview(user, state, update, keepFields = false) {
  const {
    profile,
    drafts: { bot: draft },
  } = state.data
  let note = ''
  if (profile.ai) {
    let result
    try {
      result = await analyze(user, draft.text, profile, 'bot-' + update, state.revision)
    } catch (error) {
      const current = await readUserIfPresent(user.id)
      if (current?.revision !== state.revision)
        return send(user.id, 'Черновик изменился. Проверь его в приложении.', 'journal')
      const code = error?.message
      const reason = failureReason(code)
      let retry = ''
      if (['AI_TIMEOUT', 'AI_BUSY', 'AI_RESPONSE', 'AI_UNAVAILABLE'].includes(code)) {
        // Bind the original preview mode to this user and revision. No text in the token.
        retry = keyFor(keepFields ? 'retryTips' : 'retry', state.revision) + ':' + update
        await kv.set(retryKey(user.id), retry, { ttl: 1800 })
      }
      return showDraft(user.id, state, reason + ' Текст остался в черновике. Можно сохранить без ИИ.', retry)
    }
    if (result) {
      const fields = Object.fromEntries(Object.entries(result).map(([k, v]) => [k, v.slice(0, 8)]))
      if (!profile.ideas) fields.next = []
      if (
        keepFields ||
        !Object.values(fields).some((items) => items.length) ||
        draft.questionIds ||
        draft.pinned.length ||
        Object.keys(fields).some((key) => draft[key].length)
      ) {
        const current = await readUserIfPresent(user.id)
        if (current?.revision !== state.revision)
          return send(user.id, 'Черновик изменился. Проверь его в приложении.', 'journal')
        // The preview flattens all sections into a single list. Deduplicate
        // across sections and against manual edits without modifying the draft.
        const seen = new Set(Object.keys(fields).flatMap((key) => draft[key].map(normalize)))
        const tips = Object.values(fields)
          .flat()
          .filter((item) => {
            const key = normalize(item)
            if (!key || seen.has(key)) return false
            seen.add(key)
            return true
          })
        note = tips.length
          ? 'Варианты GigaChat для проверки. В черновик они не добавлены.\n' + list(tips, 3)
          : 'GigaChat не предложил новых итогов. Черновик сохранён.'
      } else {
        const suggested = Object.fromEntries(
          Object.entries(fields).map(([key, values]) => [key, values.map((_, i) => i)]),
        )
        state = await writeDraft(user, state, { ...draft, ...fields, suggested }, update)
        note = 'Разбор GigaChat может содержать ошибки. Разделы можно изменить в приложении.'
      }
    }
  } else note = 'Разбор ИИ отключён. Итоги можно заполнить вручную в приложении.'
  return showDraft(user.id, state, note)
}

async function question(user, step, revision) {
  await kv.set(modeKey(user.id), { type: 'recall', step, revision }, { ttl: 1800 })
  const buttons = [
    [
      callback('Пропустить', 'skip:' + revision + ':' + step),
      callback('Завершить', 'finish:' + revision + ':' + step),
    ],
  ]
  return send(
    user.id,
    step + 1 + ' из ' + prompts.length + ' · ' + prompts[step] + '\nОтветь сообщением или пропусти вопрос.',
    'editor',
    buttons,
  )
}
async function finishRecall(user, state, update) {
  await kv.delete(modeKey(user.id))
  return state.data.drafts.bot
    ? preview(user, state, update)
    : send(user.id, 'Ни одного ответа не записано. Начать заново можно через /today.', 'editor')
}
async function compose(user, state, text, update, date) {
  const id = user.id
  const pending = state.data.drafts.bot
  const mode = await kv.get(modeKey(id), { consistent: true })
  if (mode && mode.revision !== state.revision) {
    await kv.delete(modeKey(id))
    return send(
      id,
      'Черновик изменился. Проверь его в приложении и отправь ответ заново.',
      pending ? 'botdraft' : 'editor',
    )
  }
  if (pending && pending.date !== date && !['append', 'edit'].includes(mode?.type)) {
    const key = 'chat-' + update
    const drafts = state.data.drafts
    if (Object.hasOwn(drafts, key) || Object.keys(drafts).length >= 128)
      return send(
        id,
        'В дневнике нет места для нового черновика. Освободи место и отправь текст заново.',
        'journal',
      )
    // Keep both texts in the diary until a revision-bound explicit choice.
    const next = await writeDraft(user, state, blank(text, date, update), update, {
      ...drafts,
      [key]: pending,
    })
    if (mode) await kv.delete(modeKey(id))
    return send(
      id,
      'Начался новый день. Сохранил оба текста отдельно. Продолжить сегодняшнюю запись или дополнить черновик за ' +
        pending.date.split('-').reverse().join('.') +
        '?',
      'botdraft',
      [
        [
          callback('Новая запись', keyFor('separate', next.revision)),
          callback('Дополнить прошлый', keyFor('combine', next.revision) + ':' + update),
        ],
      ],
    )
  }
  const combined = pending && mode?.type !== 'edit' ? pending.text + '\n' + text : text
  if (combined.length > 16000)
    return send(
      id,
      'В черновике может быть до 16 000 знаков. Сохрани предыдущую запись через /today и отправь текст заново.',
      'botdraft',
    )
  // The draft is durable before any call to GigaChat. Only explicit confirmation promotes it to a fact.
  const draft = pending ? { ...manualDraft(pending), text: combined } : blank(combined, date, update)
  const next = await writeDraft(user, state, draft, update)
  if (mode?.type === 'recall' && mode.step + 1 < prompts.length)
    return question(user, mode.step + 1, next.revision)
  if (mode) await kv.delete(modeKey(id))
  return preview(user, next, update, Boolean(pending) && mode?.type !== 'recall')
}
async function confirm(user, state, draft, update) {
  const { data, revision } = state
  const { bot: pending, ...remaining } = data.drafts
  if (!validEntry(draft) || data.entries.some((e) => e.id === draft.id))
    return send(user.id, 'Проверь дату, ссылки и поля черновика в приложении.', 'botdraft')
  const existing = data.entries.filter((e) => e.date === draft.date)
  const seen = new Set(
    existing.filter((e) => e.project === draft.project).flatMap((e) => e.tasks.map(normalize)),
  )
  const tasks = draft.tasks.filter((t) => {
    const key = normalize(t)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
  const entries = [{ ...draft, tasks }, ...data.entries].sort((a, b) => b.date.localeCompare(a.date))
  const projects = [...data.projects]
  if (draft.project && !projects.some((p) => p.name === draft.project))
    projects.push({ name: draft.project, start: draft.date, description: '', url: '' })
  await saveUser(
    user,
    validateData({ ...data, projects, entries, drafts: draft.rest ? data.drafts : remaining }),
    revision,
    data,
    receipt(update),
  )
  await kv.delete(modeKey(user.id))
  const note = draft.rest
    ? 'День отдыха отмечен.' + (pending ? ' Черновик сохранён отдельно.' : '')
    : 'Запись сохранена.' + (existing.length ? ' В дневнике можно посмотреть общий итог дня.' : '')
  return send(user.id, note, 'journal')
}
async function command(user, state, cmd, date, policy) {
  const guide = policy ? help + '\n/privacy — Конфиденциальность\n/terms — Условия использования' : help
  const { data } = state
  const id = user.id
  const route = Object.hasOwn(openRoutes, cmd) ? openRoutes[cmd] : undefined
  const { profile, drafts, entries } = data
  if (cmd === 'today' && drafts.bot) return showDraft(id, state)
  if (cmd === 'today')
    return send(
      id,
      'Как прошёл твой день? Напиши, что получилось и чему ты научился.\n' + warning,
      route,
      common,
    )
  if (cmd === 'start')
    return send(
      id,
      'DayByDone · Small steps. Real growth.\n\nРасскажи о дне в сообщении. Я сохраню черновик. В дневник он попадёт только после подтверждения.\n' +
        warning +
        '\n\n' +
        guide,
      'home',
      common,
    )
  if (cmd === 'help' || !route)
    return send(
      id,
      guide + '\n\nТекст становится черновиком. Отредактируй его и подтверди сохранение.\n' + warning,
    )
  if (cmd === 'week' || cmd === 'month' || cmd === 'stats') return send(id, summarize(data, cmd, date), route)
  if (cmd === 'journal')
    return send(
      id,
      'Последние записи\n' +
        list(
          entries.slice(0, 5).map((e) => e.date + ' · ' + e.text),
          5,
        ),
      route,
    )
  if (cmd === 'journey')
    return send(
      id,
      'Последние достижения\n' + list(entries.flatMap((e) => e.achievements.map((a) => e.date + ' · ' + a))),
      route,
    )
  if (cmd === 'projects')
    return send(
      id,
      'Твои проекты\n' +
        list(
          data.projects.map((p) => p.name + ' · ' + (p.end ? 'завершён' : 'в работе')),
          10,
        ),
      route,
    )
  if (cmd === 'ideas') {
    if (!profile.ai || !profile.ideas)
      return send(id, 'Идеи выключены. Управлять ими можно в настройках.', 'settings')
    return send(
      id,
      suggestion(data) || 'В недавних записях пока нет следующих шагов. Выбери идею в приложении.',
      route,
    )
  }
  const notifications = profile.notifications ? 'Уведомления включены.' : 'Уведомления выключены.'
  const buttons = profile.notifications
    ? [[callback('Отключить уведомления', keyFor('mute', state.revision))]]
    : []
  return send(
    id,
    notifications +
      '\nЧасовой пояс · ' +
      profile.zone +
      '\nИзменить время, дни недели, тихие часы и доступ к ИИ можно в приложении.',
    route,
    buttons,
  )
}
export async function onMessage(user, text, update, policy) {
  const cmd = text.startsWith('/') ? text.split(/[\s@]/)[0].slice(1).toLowerCase() : null
  if (cmd === 'check') return offerChecks(user.id, update)
  if (policy && ['privacy', 'terms', 'consent', 'developer_info'].includes(cmd)) {
    const path = cmd === 'developer_info' ? 'privacy' : cmd
    return send(
      user.id,
      policy.identity +
        '\n\n' +
        policy.site +
        '/' +
        path +
        '\n\nЭкспорт и удаление доступны в настройках дневника.',
      'settings',
    )
  }
  const state = policy ? await readUserIfPresent(user.id) : await loadUser(user)
  if (!state)
    return send(
      user.id,
      'DayByDone · Дневник развития\n\n' +
        (policy.existingOnly
          ? 'Это личный проект. Создание новых дневников закрыто.'
          : 'Сначала открой приложение и создай дневник. До этого я не сохраняю сообщения в дневник. После регистрации отправь запись ещё раз.') +
        '\n\n/privacy — Конфиденциальность\n/terms — Условия использования\n/consent — Согласие на обработку данных',
    )
  const clock = wallClock(state.data.profile.zone)
  if (cmd !== null) await kv.delete(modeKey(user.id))
  if (!clock && (!cmd || cmd === 'month' || cmd === 'week'))
    return send(user.id, 'Не удалось определить дату. Проверь часовой пояс в настройках.', 'settings')
  if (cmd !== null) return command(user, state, cmd, clock?.date, policy)
  return compose(user, state, text, update, clock.date)
}
export async function onButton(user, payload, update) {
  const id = user.id
  const [action, rev, step] = payload.split(':')
  if (action === 'checkAI' || action === 'checkBell') return runCheck(user, action, payload, rev, update)
  const state = await readUserIfPresent(id)
  if (!state)
    return send(id, 'У этой кнопки больше нет активного дневника. Начать заново можно через /start.')
  const { data, revision } = state
  const pending = data.drafts.bot
  const stale = () => send(id, 'Эта кнопка устарела. Для текущей записи используй /today.', 'journal')
  if (action === 'rest') {
    const date = wallClock(data.profile.zone)?.date
    if (!date) return send(id, 'Проверь часовой пояс в настройках.', 'settings')
    if (data.entries.some((e) => e.date === date && e.rest))
      return send(id, 'День отдыха уже отмечен.', 'journal')
    return send(
      id,
      'Отметить сегодня как день отдыха? Существующие записи останутся в дневнике.',
      'journal',
      [[callback('Отметить день отдыха', 'restYes:' + revision + ':' + date)]],
    )
  }
  if (action === 'recall') return question(user, 0, revision)
  if (rev !== String(revision)) return stale()
  if (action === 'restYes') {
    if (wallClock(data.profile.zone)?.date !== step || data.entries.some((e) => e.date === step && e.rest))
      return stale()
    return confirm(user, state, { ...blank('Сегодня отдыхаю', step, update), rest: true }, update)
  }
  if (action === 'mute') {
    await saveUser(
      user,
      { ...data, profile: { ...data.profile, notifications: false } },
      revision,
      data,
      receipt(update),
    )
    return send(id, 'Уведомления выключены.', 'settings')
  }
  if (action === 'skip' || action === 'finish') {
    const mode = await kv.get(modeKey(id), { consistent: true })
    if (mode?.type !== 'recall' || mode.revision !== revision || String(mode.step) !== step) return stale()
    if (action === 'finish' || mode.step + 1 === prompts.length) return finishRecall(user, state, update)
    return question(user, mode.step + 1, revision)
  }
  if (!pending || !pending.text.trim()) return stale()
  if (action === 'retry' || action === 'retryTips') {
    if (!data.profile.ai || (await kv.get(modeKey(id), { consistent: true }))?.revision === revision)
      return stale()
    // Only one tap may consume this button, even when a retry produces no changes.
    const used = await kv.compareAndSwap(retryKey(id), payload, 'used', { ttl: 1 })
    if (!used.ok) return stale()
    return preview(user, state, update, action === 'retryTips')
  }
  if (action === 'separate') return preview(user, state, update)
  if (action === 'combine') {
    if (!/^\d+$/.test(step) || pending.id !== 'bot-' + step) return stale()
    const { ['chat-' + step]: previous, ...drafts } = data.drafts
    if (!previous) return stale()
    const text = previous.text + '\n' + pending.text
    if (text.length > 16000)
      return send(id, 'Вместе тексты длиннее 16 000 знаков. Оставил их в отдельных черновиках.', 'journal')
    const next = await writeDraft(user, state, { ...manualDraft(previous), text }, update, drafts)
    return preview(user, next, update, true)
  }
  if (action === 'save') return confirm(user, state, confirmDraft(pending), update)
  if (action === 'edit' || action === 'append') {
    await kv.set(modeKey(id), { type: action, revision }, { ttl: 1800 })
    return send(
      id,
      action === 'edit'
        ? 'Пришли новый текст целиком. Он заменит текст черновика.'
        : 'Отправь дополнение к черновику.',
      'botdraft',
    )
  }
  return stale()
}
