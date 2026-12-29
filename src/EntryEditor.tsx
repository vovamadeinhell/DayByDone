import { useLayoutEffect, useId, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft,
  BadgeCheck,
  ChevronDown,
  CircleHelp,
  ClipboardCheck,
  FilePenLine,
  ListChecks,
  Plus,
  Sparkles,
  Trophy,
  X,
} from 'lucide-react'
import {
  type Analysis,
  type Draft,
  type Entry,
  type Layer,
  emptyEntry,
  issueKey,
  labels,
  pretty,
  questionId,
  today,
  uid,
  unique,
} from './model'
import { identifyQuestions } from './journalQuestions'
import { manualDraft } from '../tgcloud/lib/analysisText.js'
import { analyzeDraft, editDraft, keepDraft, projectDraftKey, visibleDraft } from './entryDrafts'
import { disclaimer } from './ai'
import { Sheet } from './ui'
import { useApp } from './store'
import { telegramMode, describeError } from './telegram'
import { assistant } from './assistant'
import {
  entryDate,
  prepareEntry,
  prompts,
  recallDraft,
  repairAnalysis,
  sections,
  skillError,
  skillLimit,
  validateDraft,
} from './journalLogic'

type Edit = { entry: Entry; patch: (values: Partial<Entry>, removed?: number) => void }
const moods = ['Вдохновение', 'Радость', 'Спокойствие', 'Усталость', 'Грусть', 'Тревога']

function ContextFields({ entry, patch }: Edit) {
  const projects = useApp((s) => s.data.projects)
  const list = useId()
  return (
    <div className="jd-fields">
      <label className="field">
        Дата
        <input
          type="date"
          value={entry.date}
          max={today()}
          onChange={(e) => patch({ date: e.target.value })}
        />
      </label>
      <label className="field">
        Проект
        <input
          list={list}
          maxLength={telegramMode ? 150 : undefined}
          autoComplete="off"
          placeholder="Выбрать или создать"
          value={entry.project}
          onChange={(e) => patch({ project: e.target.value })}
        />
        <datalist id={list}>
          {projects.map((p) => (
            <option key={p.name} value={p.name} />
          ))}
        </datalist>
      </label>
    </div>
  )
}

function SkillHint({ id, skills }: { id: string; skills: string[] }) {
  const warning = skillError(skills)
  const longest = Math.max(0, ...skills.map((v) => v.trim().length))
  return (
    <span id={id} className={warning ? 'jd-invalid small' : 'muted small'} aria-live="polite">
      {warning ??
        (longest
          ? `Самый длинный навык — ${longest} из ${skillLimit} знаков`
          : `До ${skillLimit} знаков на навык`)}
    </span>
  )
}

function SkillsInput({ entry, patch }: Edit) {
  const hint = useId()
  return (
    <label className="field">
      Навыки
      <input
        placeholder="Перечисли через запятую"
        aria-label="Навыки"
        aria-invalid={!!skillError(entry.skills)}
        aria-describedby={hint}
        value={entry.skills.join(',')}
        onChange={(e) => patch({ skills: e.target.value.split(',') })}
      />
      <SkillHint id={hint} skills={entry.skills} />
    </label>
  )
}

function Extras({ entry, patch }: Edit) {
  const [expanded, setExpanded] = useState(
    Boolean(entry.links.length || entry.skills.length || entry.minutes || entry.mood),
  )
  return (
    <div className="jd-extras">
      <button
        type="button"
        className="between w-full"
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
      >
        <span>Навыки, время, настроение и ссылки</span>
        <ChevronDown size={18} className={expanded ? 'rotate-180' : ''} />
      </button>
      {expanded && (
        <div className="stack pt-4">
          <SkillsInput entry={entry} patch={patch} />
          <div className="jd-fields">
            <label className="field">
              Время, мин
              <input
                type="number"
                min="0"
                max="1440"
                inputMode="numeric"
                placeholder="60"
                value={entry.minutes || ''}
                onChange={(e) => patch({ minutes: Number(e.target.value) })}
              />
            </label>
            <label className="field">
              Настроение
              <select value={entry.mood} onChange={(e) => patch({ mood: e.target.value })}>
                <option value="">Не выбрано</option>
                {unique([...moods, entry.mood]).map((m) => (
                  <option key={m}>{m}</option>
                ))}
              </select>
            </label>
          </div>
          <label className="field">
            Ссылки на результат
            <textarea
              rows={2}
              inputMode="url"
              placeholder="https://… по одной ссылке в строке"
              value={entry.links.join('\n')}
              onChange={(e) => patch({ links: e.target.value.split('\n') })}
            />
          </label>
        </div>
      )}
    </div>
  )
}

function Review({ entry, patch, withAI }: Edit & { withAI: boolean }) {
  const skillHint = useId()
  return (
    <div className="stack">
      <div className="jd-notice">
        {withAI ? <Sparkles /> : <ListChecks />}
        <p>
          {withAI && <strong>{telegramMode ? 'Разбор GigaChat. ' : 'Демо-анализ по правилам. '}</strong>}
          Проверь пункты и оставь только верные. Достижения появятся на карте, а вопросы сохранятся в
          отдельном списке.
        </p>
      </div>
      <details className="jd-original">
        <summary>Исходный текст</summary>
        <p>{entry.text}</p>
      </details>
      {sections.map((key) => {
        const set = (list: string[], removed?: number) => {
          if (key !== 'questions') return patch({ [key]: list }, removed)
          const ids = entry.questions.map((_, i) => questionId(entry, i))
          if (removed !== undefined) ids.splice(removed, 1)
          else if (list.length > ids.length) ids.push(uid())
          patch({ questions: list, questionIds: ids }, removed)
        }
        const items = entry[key]
        return (
          <section className="jd-section" key={key}>
            <div className="between">
              <h3>{labels[key]}</h3>
              <button
                type="button"
                className="icon-btn"
                aria-label={'Добавить в раздел «' + labels[key] + '»'}
                onClick={() => set([...items, ''])}
              >
                <Plus size={19} />
              </button>
            </div>
            {items.map((value, index) => (
              <div key={key === 'questions' ? questionId(entry, index) : index} className="jd-edit-line">
                <textarea
                  rows={1}
                  aria-label={labels[key] + ' ' + (index + 1)}
                  aria-invalid={key === 'skills' && value.trim().length > skillLimit}
                  aria-describedby={key === 'skills' ? skillHint : undefined}
                  value={value}
                  placeholder="Ввести свой пункт"
                  onChange={(e) => set(items.map((s, i) => (i === index ? e.target.value : s)))}
                />
                <button
                  className="icon-btn"
                  type="button"
                  aria-label={'Удалить пункт «' + (value || labels[key]) + '»'}
                  onClick={() =>
                    set(
                      items.filter((_, i) => i !== index),
                      index,
                    )
                  }
                >
                  <X size={17} />
                </button>
              </div>
            ))}
            {key === 'skills' && items.length > 0 && <SkillHint id={skillHint} skills={items} />}
            {key === 'next' && items.length > 0 && withAI && <p className="muted small">{disclaimer}</p>}
          </section>
        )
      })}
    </div>
  )
}

function Recall({
  entry,
  replace,
  finish,
}: {
  entry: Draft
  replace: (draft: Draft) => void
  finish: () => void
}) {
  const [index, setIndex] = useState(0)
  const [base] = useState(entry)
  const [answers, setAnswers] = useState(() => prompts.map(() => ''))
  function change(answer: string) {
    const values = answers.map((s, i) => (index === i ? answer : s))
    setAnswers(values)
    replace(recallDraft(base, values))
  }
  const next = () => (index < prompts.length - 1 ? setIndex(index + 1) : finish())
  return (
    <div className="stack jd-recall">
      <div className="between small muted">
        <span>
          Вопрос {index + 1} из {prompts.length}
        </span>
        <button type="button" className="link" onClick={finish}>
          Завершить
        </button>
      </div>
      <div className="jd-progress">
        {prompts.map((text, i) => (
          <i key={text} className={i <= index ? 'active' : ''} />
        ))}
      </div>
      <h2 id="jd-prompt">{prompts[index]}</h2>
      <textarea
        rows={5}
        key={index}
        aria-labelledby="jd-prompt"
        value={answers[index]}
        onChange={(e) => change(e.target.value)}
        placeholder="Можно ответить парой слов…"
      />
      <div className="jd-recall-actions">
        <button type="button" className="btn ghost" onClick={() => (index ? setIndex(index - 1) : finish())}>
          <ArrowLeft size={16} />
          Назад
        </button>
        <button
          type="button"
          className="btn ghost"
          onClick={() => {
            change('')
            next()
          }}
        >
          Пропустить
        </button>
        <button type="button" className="btn primary" onClick={next}>
          {index === prompts.length - 1 ? 'К записи' : 'Далее'}
        </button>
      </div>
    </div>
  )
}

export function EntryEditor({ panel, id, project }: Layer) {
  const { data, saveEntry, close, open, toast, saveDraft } = useApp()
  const standalone = panel === 'achievement'
  const original = useMemo(
    () => (id ? data.entries.find((e) => e.id === (id.startsWith('draft:') ? id.slice(6) : id)) : undefined),
    [data.entries, id],
  )
  const requestedDate = entryDate.safeParse(id).success ? id : undefined
  const [key] = useState(() => {
    if (standalone) return 'achievement'
    if (original) return original.id
    if (id?.startsWith('draft:')) return id.slice(6)
    if (project) return projectDraftKey(data.drafts, project)
    const current = visibleDraft(data.drafts, 'new')
    if (requestedDate && current && current.date !== requestedDate) return 'day:' + requestedDate
    return 'new'
  })
  const [entry, setEntry] = useState<Draft>(() => {
    const source = visibleDraft(data.drafts, key) ??
      original ?? { ...emptyEntry(requestedDate), project: project ?? '' }
    const initial = identifyQuestions(source, original)
    return telegramMode && !standalone ? repairAnalysis(initial) : initial
  })
  const [view, setView] = useState<'write' | 'review' | 'recall'>(panel === 'recall' ? 'recall' : 'write')
  const withAI = !!entry.suggested
  const latest = useRef(entry)
  const autosave = useRef<Promise<boolean> | null>(null)
  const [showDay, setShowDay] = useState(false)
  const [error, setError] = useState('')
  const [pending, setPending] = useState('')
  const [draftFailed, setDraftFailed] = useState(false)
  const title = entry.achievements[0] ?? ''
  const hasDay = useMemo(
    () => data.entries.some((e) => e.id !== entry.id && e.date === entry.date),
    [data.entries, entry.id, entry.date],
  )
  const saved = Boolean(visibleDraft(data.drafts, key)) && !draftFailed
  const hasSummary =
    withAI || sections.some((section) => section !== 'skills' && entry[section].some((s) => s.trim()))
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    ref.current?.closest('.sheet-body')?.scrollTo({ top: 0 })
  }, [view])
  function patch(fields: Partial<Entry>, removed?: number) {
    replace(editDraft(latest.current, fields, removed))
  }
  function replace(changed: Draft) {
    setError('')
    latest.current = changed
    setEntry(changed)
    if (skillError(changed.skills)) {
      setDraftFailed(true)
      return
    }
    const draft = { ...changed, skills: changed.skills.map((s) => s.trim()) }
    autosave.current = saveDraft(key, keepDraft(key, draft) ? draft : undefined)
    void autosave.current.then((ok) => {
      if (latest.current === changed) setDraftFailed(!ok)
    })
  }
  function validate() {
    if (standalone && !title.trim()) {
      setError('Дай достижению название.')
      return false
    }
    const msg = validateDraft(standalone ? { ...entry, text: entry.text.trim() || title } : entry)
    setError(msg ?? '')
    return !msg
  }
  async function review(analyze: boolean) {
    if (!validate()) return
    if (analyze) {
      let result: Analysis
      if (pending) return
      if (telegramMode) setPending('GigaChat разбирает запись…')
      try {
        result = await assistant.analyze(entry.text)
        if (!ref.current || latest.current !== entry) return
      } catch (e) {
        setError(describeError(e) + ' Можно сохранить без ИИ и повторить разбор при редактировании.')
        return
      } finally {
        setPending('')
      }
      if (!data.profile.ideas) result.next = []
      replace(analyzeDraft(entry, result))
    }
    setView('review')
  }
  async function save() {
    if (!validate()) return
    const prepared = prepareEntry(
      standalone ? { ...entry, text: entry.text.trim() || title } : entry,
      data.entries,
      data.projects,
    )
    if (new Set(prepared.questions).size !== prepared.questions.length) {
      setError('Два вопроса совпадают. Измени формулировку одного из них, чтобы сохранить оба решения.')
      return
    }
    if (
      original?.questions.some(
        (q, i) =>
          data.issues[issueKey(original.id, q)] && !prepared.questionIds?.includes(questionId(original, i)),
      ) &&
      !window.confirm('Удалить вопрос вместе с сохранённым статусом, решением и напоминанием?')
    )
      return
    setPending('Сохраняем запись…')
    const ok = await saveEntry(prepared)
    setPending('')
    if (!ok || !ref.current || latest.current !== entry) return
    close()
    if (hasDay && showDay) open('entry', entry.date)
    toast(
      standalone ? 'Достижение добавлено на карту' : original ? 'Изменения сохранены' : 'Запись сохранена',
    )
  }
  async function clearDraft() {
    if (!window.confirm('Удалить черновик? Несохранённые изменения будут потеряны.')) return
    setPending('Удаляем черновик…')
    const ok = await saveDraft(key)
    setPending('')
    if (!ok || !ref.current || latest.current !== entry) return
    close()
    toast('Черновик удалён')
  }
  const sheetTitle =
    view === 'recall'
      ? 'Помоги вспомнить'
      : view === 'review'
        ? 'Итоги записи'
        : standalone
          ? 'Новое достижение'
          : original
            ? 'Редактирование'
            : 'Новая запись'
  const editor = { entry, patch }
  const analyzeAvailable = data.profile.ai && !standalone
  const footer =
    view !== 'recall' ? (
      <div className="jd-footer">
        {error && (
          <p className="small" role="alert">
            {error}
          </p>
        )}
        {hasDay && (
          <label className="jd-merge">
            <input type="checkbox" checked={showDay} onChange={(e) => setShowDay(e.target.checked)} />
            <span>
              Собрать итог за {pretty(entry.date, 'd MMMM')}
              <br />
              <span className="muted">Исходные записи останутся в дневнике</span>
            </span>
          </label>
        )}
        {view === 'review' ? (
          <div className="jd-action-row">
            <button type="button" className="btn" onClick={() => setView('write')}>
              <ArrowLeft size={17} />К тексту
            </button>
            <button type="button" className="btn primary" onClick={save}>
              <ClipboardCheck size={17} />
              Подтвердить и сохранить
            </button>
          </div>
        ) : standalone ? (
          <button type="button" className="btn primary w-full" onClick={save}>
            <Trophy size={18} />
            Сохранить достижение
          </button>
        ) : (
          <div className="jd-action-row">
            {analyzeAvailable && (
              <button type="button" className="btn primary" onClick={() => review(true)}>
                <Sparkles size={18} />
                {telegramMode ? 'Разобрать с GigaChat' : 'Разобрать с AI'}
              </button>
            )}
            <button
              type="button"
              className={'btn ' + (analyzeAvailable ? '' : 'primary')}
              onClick={hasSummary ? () => review(false) : save}
            >
              {hasSummary
                ? 'Проверить итоги'
                : original
                  ? 'Сохранить изменения'
                  : analyzeAvailable
                    ? 'Сохранить без AI'
                    : 'Сохранить'}
            </button>
          </div>
        )}
      </div>
    ) : undefined
  return (
    <Sheet title={sheetTitle} footer={pending ? <p role="status">{pending}</p> : footer}>
      <div ref={ref} inert={!!pending} className="stack jd-editor">
        {draftFailed && !skillError(entry.skills) && (
          <p role="alert" className="small">
            Изменения черновика не сохранены. Скопируй текст перед закрытием.
          </p>
        )}
        {view === 'recall' ? (
          <Recall entry={entry} replace={replace} finish={() => setView('write')} />
        ) : view === 'review' ? (
          <>
            <Review {...editor} withAI={withAI} />
            {withAI && (
              <button
                type="button"
                className="btn ghost"
                onClick={() => {
                  replace(manualDraft(entry))
                  setView('write')
                }}
              >
                Отменить разбор и вернуться к тексту
              </button>
            )}
          </>
        ) : (
          <>
            {standalone && (
              <label className="field">
                Чем гордишься?
                <textarea
                  rows={2}
                  value={title}
                  placeholder="Например, выступил на конференции"
                  onChange={(e) => patch({ achievements: [e.target.value] })}
                />
              </label>
            )}
            <label className="field">
              <span className="between">
                <strong>{standalone ? 'Подробности' : 'Как прошёл твой день?'}</strong>
                {saved && (
                  <span className="jd-saved">
                    <BadgeCheck size={14} />
                    Черновик
                  </span>
                )}
              </span>
              <textarea
                className="jd-main-text"
                maxLength={telegramMode ? 16000 : undefined}
                rows={standalone ? 3 : 5}
                value={entry.text}
                onChange={(e) => patch({ text: e.target.value })}
                placeholder={
                  standalone
                    ? 'Что помогло достичь результата?'
                    : 'Расскажи, чем ты сегодня занимался, что получилось и чему научился...'
                }
              />
            </label>
            {!standalone && (
              <div className="jd-tools">
                <button type="button" className="link" onClick={() => setView('recall')}>
                  <CircleHelp size={16} />
                  Помоги вспомнить
                </button>
                <button type="button" className="link" onClick={() => review(false)}>
                  <ListChecks size={16} />
                  Итоги вручную
                </button>
              </div>
            )}
            <ContextFields {...editor} />
            {standalone ? <SkillsInput {...editor} /> : <Extras {...editor} />}
            {analyzeAvailable && (
              <p className="muted small">
                {telegramMode
                  ? 'При разборе текст записи будет отправлен в GigaChat.'
                  : 'Демо AI работает в браузере.'}{' '}
                Не вводи пароли, ключи, данные клиентов и коммерческие тайны.
              </p>
            )}
            <div className="jd-draft-actions">
              <button
                type="button"
                disabled={!saved}
                className="btn small ghost"
                onClick={async () => {
                  if (autosave.current && !(await autosave.current)) return
                  if (!ref.current || latest.current !== entry || !keepDraft(key, entry)) return
                  close()
                  toast('Черновик сохранён')
                }}
              >
                <FilePenLine size={16} />
                Сохранить черновик
              </button>
              {saved && (
                <button type="button" className="small muted" onClick={clearDraft}>
                  Удалить черновик
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </Sheet>
  )
}
