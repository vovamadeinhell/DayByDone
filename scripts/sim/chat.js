const pick = (selector) => document.querySelector(selector)
const log = pick('#log')
const frame = pick('iframe')
const box = pick('textarea')
const send = pick('#send')
let busy = false
let timer
function notify(text) {
  const notice = pick('#notice')
  notice.textContent = text
  notice.hidden = false
  clearTimeout(timer)
  timer = setTimeout(() => (notice.hidden = true), 4000)
}
function view(name) {
  document.body.dataset.view = name
  pick('#chatTab').setAttribute('aria-pressed', String(name === 'chat'))
  pick('#appTab').setAttribute('aria-pressed', String(name === 'app'))
}
function dirty() {
  return frame.contentWindow?.Telegram?.WebApp?.isClosingConfirmationEnabled
}
function refresh() {
  frame.contentWindow?.postMessage({ kind: 'refresh' }, location.origin)
}
function openApp(start = 'home') {
  view('app')
  if (dirty()) return notify('Сначала дождись сохранения изменений в приложении.')
  pick('#back').hidden = true
  pick('#reopen').hidden = true
  frame.hidden = false
  frame.src = '/app/?start=' + encodeURIComponent(start)
}
pick('#chatTab').onclick = () => view('chat')
pick('#appTab').onclick = () => {
  if (frame.hidden) return openApp()
  view('app')
  refresh()
}
pick('#reopen').onclick = pick('#open').onclick = () => openApp()
pick('#reload').onclick = () => openApp(new URL(frame.src).searchParams.get('start') ?? 'home')
pick('#back').onclick = () => frame.contentWindow.postMessage({ kind: 'back' }, location.origin)
addEventListener('message', (event) => {
  if (event.origin !== location.origin || event.source !== frame.contentWindow) return
  if (event.data?.kind === 'showBack') pick('#back').hidden = !event.data.value
  if (event.data?.kind === 'close' && !dirty()) {
    frame.hidden = true
    frame.src = 'about:blank'
    pick('#reopen').hidden = false
    pick('#back').hidden = true
    view('chat')
  }
})
function element(tag, parent, name, text) {
  const el = document.createElement(tag)
  if (name) el.className = name
  if (text) el.textContent = text
  parent.append(el)
  return el
}
function render({ text, buttons = [] }, own = false) {
  const message = element('div', log, own ? 'message self' : 'message')
  const bubble = element('div', message, 'bubble')
  if (!own && text.includes('/start — ')) {
    for (const part of text.split(/(^\/[a-z]+)(?= — )/m)) {
      if (/^\/[a-z]+$/.test(part))
        element('button', bubble, 'command', part).onclick = () => chat({ text: part })
      else bubble.append(part)
    }
  } else bubble.textContent = text
  element('time', bubble, '', new Date().toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' }))
  for (const row of buttons) {
    const group = element('div', message, 'options')
    for (const item of row) {
      const button = element('button', group, '', item.text)
      if (item.url) {
        const start = new URL(item.url).searchParams.get('startapp')
        button.onclick = () => openApp(start || 'home')
      } else button.onclick = () => chat({ callback: item.callback_data })
    }
  }
  log.scrollTop = log.scrollHeight
}
function update() {
  box.style.height = 'auto'
  box.style.height = Math.min(110, box.scrollHeight) + 'px'
  send.disabled = busy || !box.value.trim()
}
async function chat(input, initial = false) {
  if (busy) return
  if (dirty() && !initial) return notify('В Mini App есть несохранённые изменения. Сначала сохрани их.')
  busy = true
  const submitted = input.text && box.value.trim() === input.text
  if (input.text && !initial) render(input, true)
  update()
  pick('.status').textContent = 'печатает…'
  try {
    const request = await fetch('/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-DayByDone-Simulator': '1' },
      body: JSON.stringify(input),
    })
    if (!request.ok) throw Error()
    const { messages } = await request.json()
    if (!messages?.length) throw Error()
    if (submitted && box.value.trim() === input.text) box.value = ''
    for (const message of messages) render(message)
    if (!initial) refresh()
  } catch {
    notify('Нет ответа от бота. Проверь сервер или попробуй через минуту.')
  } finally {
    busy = false
    pick('.status').textContent = 'бот'
    update()
  }
}
for (const button of document.querySelectorAll('.shortcuts button')) {
  button.onclick = () => chat({ text: button.textContent })
}
box.oninput = update
box.onkeydown = (event) => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault()
    if (!send.disabled) pick('form').requestSubmit()
  }
}
pick('form').onsubmit = (event) => {
  event.preventDefault()
  const text = box.value.trim()
  if (text) chat({ text })
  box.focus()
}
chat({ text: '/start' }, true)
