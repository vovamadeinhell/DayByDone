// This small script runs before the full UI and needs no libraries or fonts.
;(function () {
  const byId = (id) => document.getElementById(id)
  const sdk = byId('telegram-sdk')
  const launch = new URLSearchParams(location.hash.slice(1))
  const credentials = () => window.Telegram?.WebApp?.initData || launch.get('tgWebAppData')
  function ready() {
    try {
      const app = window.Telegram?.WebApp
      if (app) app.ready()
      else window.TelegramWebviewProxy?.postEvent('web_app_ready', '{}')
    } catch {
      /* Some webviews use the SDK bridge only. */
    }
  }
  ready()
  const status = byId('opening-text')
  const retry = byId('opening-reload')
  const form = byId('quick-form')
  const note = byId('quick-note')
  const save = byId('quick-save')
  const cancel = byId('quick-cancel')
  const feedback = byId('quick-feedback')
  const create = byId('quick-new')
  const full = byId('quick-full')
  const progress = byId('quick-progress')
  const assets = document.currentScript.dataset
  let diary,
    mount,
    busy = false,
    saving = false,
    edited = false,
    pending
  let loading = false
  const localDay = () => {
    const now = new Date()
    return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10)
  }
  const pretty = (date) =>
    new Date(date + 'T12:00:00').toLocaleDateString('ru-RU', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    })
  byId('quick-date').textContent = pretty(localDay())
  async function call(method, input) {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 15000)
    try {
      const response = await fetch('/api/' + method, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ initData: credentials(), input }),
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'error',
        signal: controller.signal,
      })
      if (!response.ok) throw Error(String(response.status))
      return (await response.json()).result
    } finally {
      clearTimeout(timeout)
    }
  }
  function entries() {
    const list = byId('quick-entries')
    list.replaceChildren()
    const records = diary.data.entries.slice(0, 4)
    if (!records.length) {
      list.className = 'quick-empty'
      list.textContent = 'Здесь появится первая запись.'
      return
    }
    list.className = ''
    for (const entry of records) {
      const card = document.createElement('article')
      const date = document.createElement('time')
      date.textContent = pretty(entry.date)
      const text = document.createElement('p')
      text.textContent = entry.text
      card.append(date, text)
      list.append(card)
    }
  }
  function openEditor(value) {
    create.hidden = value
    form.hidden = !value
    full.disabled = value
    if (value) note.focus()
  }
  create.onclick = () => {
    edited = true
    feedback.textContent = ''
    openEditor(true)
  }
  cancel.onclick = () => {
    if (note.value.trim() && !confirm('Отменить запись и удалить введённый текст?')) return
    note.value = ''
    save.disabled = true
    pending = undefined
    openEditor(false)
  }
  note.oninput = () => {
    save.disabled = !note.value.trim()
  }
  form.onsubmit = async (event) => {
    event.preventDefault()
    const text = note.value.trim()
    if (!text || saving) return
    saving = true
    note.readOnly = save.disabled = cancel.disabled = true
    feedback.textContent = 'Сохраняем…'
    try {
      // Never accept a cached success for an earlier version of the text.
      if (pending && pending.text !== text) {
        diary = await call('openDiary', {})
        const saved = diary.data.entries.find((e) => e.id === pending.id)
        pending = undefined
        if (saved) {
          entries()
          feedback.textContent =
            'Предыдущий текст уже сохранён. Нажми «Сохранить», чтобы добавить изменённый текст отдельной записью.'
          return
        }
      }
      pending ??= { id: crypto.randomUUID(), date: localDay(), text }
      const entry = {
        ...pending,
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
        solutions: [],
        questions: [],
        next: [],
      }
      const input = { revision: diary.revision, requestId: entry.id, patch: { upsert: [entry] } }
      const result = await call('saveDiary', input)
      diary.revision = result.revision
      diary.data.entries.unshift(entry)
      entries()
      note.value = ''
      pending = undefined
      feedback.textContent = 'Запись сохранена'
      openEditor(false)
    } catch (error) {
      feedback.textContent = 'Не удалось подтвердить сохранение. Текст остался в поле. Попробуй ещё раз.'
      try {
        diary = await call('openDiary', {})
        const found = diary.data.entries.find((e) => e.id === pending?.id)
        if (found) {
          pending = undefined
          if (found.text === text) {
            feedback.textContent = 'Запись сохранена'
            note.value = ''
            openEditor(false)
          }
        }
        entries()
      } catch {
        /* Keep the unsaved text and retry ID. */
      }
    } finally {
      saving = false
      cancel.disabled = note.readOnly = false
      save.disabled = !note.value.trim()
    }
  }
  function loadFull() {
    if (loading || mount) return
    loading = true
    full.hidden = true
    progress.textContent = 'Остальные разделы загружаются в фоне'
    const patience = setTimeout(() => {
      if (!mount && loading)
        progress.textContent = 'Загрузка ещё идёт. Дневник уже работает, можно добавлять записи.'
    }, 15000)
    // Don't start these large files until the user's diary is interactive.
    for (const href of [assets.main, ...assets.preload.split(' ').filter(Boolean)]) {
      const link = document.createElement('link')
      link.rel = 'modulepreload'
      link.href = href
      link.crossOrigin = 'anonymous'
      link.fetchPriority = 'low'
      document.head.append(link)
    }
    window.dayByDoneMount = (start) => {
      clearTimeout(patience)
      mount = start
      progress.textContent = ''
      full.textContent = 'Все разделы'
      full.hidden = false
      if (!edited) mount()
    }
    function failed() {
      clearTimeout(patience)
      loading = false
      progress.textContent = 'Часть разделов не загрузилась. Записи доступны здесь.'
      full.hidden = false
      full.textContent = 'Попробовать ещё раз'
    }
    const style = document.createElement('link')
    style.rel = 'stylesheet'
    style.href = assets.styles
    style.media = 'print'
    const script = document.createElement('script')
    script.type = 'module'
    script.src = assets.main
    script.fetchPriority = 'low'
    script.onerror = failed
    style.onload = () => {
      style.media = 'all'
      document.head.append(script)
    }
    style.onerror = failed
    document.head.append(style)
  }
  full.onclick = () => {
    if (!saving && form.hidden) mount ? mount() : loadFull()
  }
  async function open() {
    if (busy || diary) return
    if (!credentials()) {
      status.textContent = 'Открой DayByDone из чата с ботом в Telegram.'
      status.setAttribute('role', 'alert')
      retry.hidden = false
      return
    }
    busy = true
    status.textContent = 'Открываем записи…'
    status.removeAttribute('role')
    retry.hidden = true
    try {
      diary = await call('openDiary', {})
      entries()
      status.hidden = true
      byId('quick').hidden = false
      loadFull()
    } catch (error) {
      diary = undefined
      status.setAttribute('role', 'alert')
      status.textContent =
        error.message === '401'
          ? 'Открой дневник заново через /start в Telegram.'
          : 'Сервер не ответил. Проверь подключение и повтори попытку.'
      retry.hidden = false
    } finally {
      busy = false
    }
  }
  retry.onclick = () => (credentials() ? open() : location.reload())
  sdk.addEventListener(
    'load',
    () => {
      ready()
      if (credentials()) void open()
    },
    { once: true },
  )
  void open()
})()
