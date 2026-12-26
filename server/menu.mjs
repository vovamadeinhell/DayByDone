import { setTimeout as wait } from 'node:timers/promises'

export function pointsTo(menu, url) {
  return (
    menu?.type === 'web_app' && (menu.web_app?.url === url || menu.web_app?.url === url.replace(/\/$/, ''))
  )
}

export async function confirmDiaryMenu(api, url, signal) {
  // Bot API can return the previous default menu briefly after the update.
  let menu
  for (const ms of [0, 1500, 3500, 7000, 12000, 18000, 23000, 30000, 30000, 30000]) {
    if (ms) await wait(ms, undefined, { signal }).catch(() => {})
    if (signal.aborted) throw Error('STOPPED')
    menu = await api.getChatMenuButton({}, signal)
    if (pointsTo(menu, url) && menu.text === 'Дневник') return
  }
  console.warn(
    menu?.type === 'web_app'
      ? pointsTo(menu, url)
        ? 'Telegram вернул другую подпись кнопки.'
        : 'Telegram вернул другую ссылку приложения.'
      : 'Telegram пока показывает меню команд.',
  )
  throw Error('MENU')
}
