// Loaded instead of telegram-web-app.js by scripts/simulator.mjs only.
;(() => {
  const start = new URLSearchParams(location.search).get('start') ?? ''
  const back = new Set()
  const tell = (kind, value) => parent.postMessage({ kind, value }, location.origin)
  addEventListener('message', (event) => {
    if (event.origin !== location.origin || event.source !== parent) return
    if (event.data?.kind === 'back') for (const handler of back) handler()
    if (event.data?.kind === 'refresh') window.dispatchEvent(new Event('focus'))
  })
  addEventListener('beforeunload', (event) => {
    if (!app.isClosingConfirmationEnabled) return
    event.preventDefault()
    event.returnValue = true
  })
  const app = {
    initData: 'simulated',
    isClosingConfirmationEnabled: false,
    ready() {
      tell('ready')
    },
    expand() {},
    isVersionAtLeast() {
      return true
    },
    BackButton: {
      show() {
        tell('showBack', true)
      },
      hide() {
        tell('showBack', false)
      },
      onClick(fn) {
        back.add(fn)
      },
      offClick(fn) {
        back.delete(fn)
      },
    },
    enableClosingConfirmation() {
      app.isClosingConfirmationEnabled = true
    },
    disableClosingConfirmation() {
      app.isClosingConfirmationEnabled = false
    },
    requestWriteAccess(callback) {
      callback(true)
    },
    close() {
      tell('close')
    },
    Serverless: {
      async call(name, input, callback) {
        let response
        try {
          const result = await fetch('/call', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-DayByDone-Simulator': '1' },
            body: JSON.stringify({ name, input, start }),
          })
          if (!result.ok) throw Error()
          response = await result.json()
        } catch {
          response = { error: { type: 'UNAVAILABLE' } }
        }
        callback(response.error ?? null, response.result)
      },
    },
  }
  window.Telegram = { WebApp: app }
})()
