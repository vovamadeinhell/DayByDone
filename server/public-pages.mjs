import { createHash } from 'node:crypto'

const names = {
  '/privacy': 'Политика конфиденциальности',
  '/terms': 'Условия использования',
  '/consent': 'Согласие на обработку данных',
}
const escape = (value) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
const version = '26 декабря 2026 года'

function render(path, sections) {
  const nav = Object.entries(names)
    .filter(([url]) => url !== path)
    .map(([url, name]) => '<a href="' + url + '">' + name + '</a>')
    .join('')
  const content = sections
    .map(([title, text]) => '<section><h2>' + escape(title) + '</h2><p>' + escape(text) + '</p></section>')
    .join('')
  return `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${names[path]} · DayByDone</title>
<style>
:root{color-scheme:dark light;--bg:#0b0d12;--text:#f3f5fa;--muted:#c0c6d5;--accent:#b4a3ff;--line:#323644}
@media(prefers-color-scheme:light){:root{--bg:#fff;--text:#171921;--muted:#465064;--accent:#5839a6;--line:#dcdfe7}}
body{margin:0;padding:24px max(20px,env(safe-area-inset-right)) 48px;background:var(--bg);color:var(--text);font:1rem/1.6 system-ui,sans-serif;overflow-wrap:anywhere}
main{max-width:680px;margin:auto}
header{display:flex;gap:10px;align-items:center;font-size:20px;font-weight:750}
h1,h2{line-height:1.2;letter-spacing:-.025em;text-wrap:balance;hyphens:auto}
h1{font-size:clamp(1.5rem,6.7vw,2.15rem);margin:32px 0 8px}h2{font-size:1.21em;margin:28px 0 8px}
p{margin:0;color:var(--muted)}small{color:var(--accent)}
nav{border-top:1px solid var(--line);margin-top:32px;padding-top:12px}
a{display:flex;align-items:center;min-height:46px;color:var(--accent);text-underline-offset:4px}
</style>
</head>
<body><main><header><img src="/logo.svg" width="36" height="36" alt="">DayByDone</header>
<h1>${names[path]}</h1><small>Редакция от ${version}</small>
${content}
<nav aria-label="Другие документы">${nav}</nav>
</main></body></html>`
}

// Only explicitly public text is used. No Telegram identity, host account or environment dump.
export function publication(site, env = {}) {
  const author = (env.DAYBYDONE_PUBLIC_AUTHOR || '').trim()
  const contact = (env.DAYBYDONE_PUBLIC_CONTACT || '').trim()
  const location = (env.DAYBYDONE_PUBLIC_REGION || 'Нидерланды').trim()
  const offsite = env.DAYBYDONE_OFFSITE === '1'
  const existingOnly = env.DAYBYDONE_ACCESS === 'existing'
  if (env.DAYBYDONE_ACCESS && !['existing', 'consent'].includes(env.DAYBYDONE_ACCESS))
    throw Error('ACCESS_CONFIG')
  if ([author, contact, location].some((s) => s.length > 180 || /[\u0000-\u001f]/.test(s)))
    throw Error('PUBLIC_CONFIG')
  const identity =
    author && contact
      ? 'Владелец проекта — ' +
        author +
        '. Контакт для вопросов, исправления и удаления данных — ' +
        contact +
        '.'
      : 'Это личный проект для портфолио. Для демонстрации используй вымышленные примеры.'
  const storage =
    'Профиль, записи и черновики хранятся в SQLite на сервере Bothost. Регион сервера — ' +
    location +
    '. Данные нужны для синхронизации приложения и чата между устройствами.'
  const backups =
    'На диске сервера остаются семь последних успешных автоматических копий базы. Снимок создаётся раз в сутки. После удаления данные могут оставаться в прежних снимках до их замены. При сбое замена может занять больше недели.' +
    (offsite
      ? ' Владелец также сохраняет зашифрованные копии в отдельном хранилище. Их удалением управляет владелец хранилища.'
      : '')
  const rights =
    'В настройках открой «Данные дневника», чтобы скачать JSON с черновиками или удалить аккаунт и дневник. Удаление прекращает работу с профилем и отзывает согласие на дальнейшее ведение дневника. Переписку с ботом и скачанные файлы нужно удалить отдельно.'
  const ai =
    'GigaChat 4 через Cloud.ru выключен для новых дневников. При отдельном разрешении текст для разбора из Mini App и текст новых записей и дополнений из чата передаются модели. Для ответов и идей могут передаваться вопрос, фрагменты и итоги до шести записей с датами и идентификаторами, профессия, цели, проекты, отклонённые идеи и общие счётчики. Отключи разбор в настройках, чтобы остановить будущие отправки. Уже отправленные запросы отозвать нельзя.'
  const info = {
    '/privacy': [
      ['Кто ведёт проект', identity],
      [
        'Что получает бот',
        'Telegram передаёт сообщения и нажатия кнопок, а при открытии приложения — подписанные данные входа. Для привязки дневника используется Telegram ID. Имя из Telegram предлагается при создании профиля. Приложение не запрашивает телефон и не скачивает голосовые сообщения.',
      ],
      [
        'Для чего нужны данные',
        'Текст сохраняется в черновике ещё до подтверждения записи. Даты, проекты, навыки, цели, ссылки, настроение, затраченное время, вопросы и решения нужны для дневника, отчётов и портфолио. Часовой пояс и расписание нужны для выбранных уведомлений. При включённых уведомлениях бот может присылать итоги в Telegram.',
      ],
      [
        'Где хранятся записи',
        storage +
          ' Профиль хранится до удаления аккаунта или закрытия проекта. Доступ к серверу и его копиям есть у администратора.',
      ],
      ['Когда текст получает ИИ', ai],
      [
        'Технические данные',
        'Для работы сервиса сохраняются версия согласия новых пользователей и время его выдачи, счётчики запросов и временные отметки обработки сообщений. Сведения о доставке и повторах нужны до двух суток. В журнале доступности фиксируются типы сбоев и их количество. Оператор хостинга и Telegram обрабатывают технические данные соединений по своим правилам.',
      ],
      ['Как управлять данными', rights + ' Записи можно исправлять и удалять в дневнике.'],
      ['Резервные копии', backups],
    ],
    '/terms': [
      [
        'О проекте',
        'DayByDone — экспериментальный дневник профессионального развития в Telegram. В нём можно вести записи, собирать итоги и готовить портфолио. Сервис предоставляется для личного использования. ' +
          identity,
      ],
      [
        'Твои материалы',
        'Ты сохраняешь права на свои тексты. Вводя материалы, разрешаешь обрабатывать их для работы функций дневника. Используй только данные, которыми вправе распоряжаться. Не отправляй пароли, данные клиентов, чужие личные сведения, медицинскую информацию и коммерческие тайны.',
      ],
      [
        'Черновики и публикация',
        'Бот и приложение сохраняют черновики автоматически. Перед подтверждением проверь текст. Самостоятельно решай, какие записи включать в портфолио и кому отправлять экспорт.',
      ],
      [
        'Подсказки ИИ',
        'ИИ доступен по отдельному согласию и может ошибаться. Проверяй факты и формулировки перед использованием. При отключении ИИ дневник можно вести вручную.',
      ],
      [
        'Доступ и завершение работы',
        'Возможны перерывы, ограничения запросов и изменения функций. Скачивай важные записи отдельно. ' +
          rights,
      ],
    ],
    '/consent': [
      ['Кому я разрешаю обработку', identity],
      [
        'На что я соглашаюсь',
        'Я разрешаю владельцу DayByDone получать, записывать, хранить, обновлять и удалять мой Telegram ID, имя, сведения профиля, тексты записей и черновиков, цели, проекты, итоги и настройки для ведения дневника, подготовки отчётов и синхронизации в Telegram. Уведомления включаются отдельно.',
      ],
      ['Хранение', storage + ' ' + backups],
      [
        'Мой выбор',
        'Согласие действует до отзыва или прекращения работы проекта. Для передачи текста в GigaChat потребуется отдельное разрешение. Без создания дневника документы остаются доступны.',
      ],
      ['Как отозвать согласие', rights],
    ],
  }
  const pages = new Map(Object.entries(info).map(([path, sections]) => [path, render(path, sections)]))
  const revision = createHash('sha256').update(JSON.stringify(info)).digest('hex').slice(0, 24)
  return {
    pages,
    policy: { site, revision, existingOnly, identity, storage: 'Регион хранения — ' + location + '.' },
  }
}
