import { create } from 'zustand'
import { freshData } from './demo'
import {
  loadLocal,
  locked,
  merge,
  prefix,
  refreshLocal,
  unchanged,
  writeLocal,
  type Change,
  type LocalMode,
} from './browserDiary'
import { type Data, type Entry, type Layer, type Panel, type Tab, issueKey, questionId, today } from './model'
import { restoreAnalysisText } from '../tgcloud/lib/analysisText.js'
import { identifyQuestions } from './journalQuestions'
import { entrySchema } from './validation'
import { telegramMode, DiarySync, snapshot, navigateFromBot, type SyncState, type Welcome } from './telegram'
import { skillLimit, validateData, validateDrafts } from '../tgcloud/lib/protocol.js'
type Mode = LocalMode
let sync: DiarySync | undefined
export async function flushCloud() {
  if (!sync) throw Error('UNAVAILABLE')
  await sync.flush()
}
export async function eraseCloud() {
  if (!sync) throw Error('UNAVAILABLE')
  await sync.erase()
  sync = undefined
  useApp.setState({ data: freshData(), layers: [], message: '', hidden: [], aiAvailable: false })
}
let loading = false
export async function openCloud(refresh = false, accepted?: string) {
  if (loading || (refresh && (!sync || sync.dirty || useApp.getState().layers.length))) return
  const previousRevision = sync?.revision
  loading = true
  if (!refresh) useApp.setState({ syncState: 'opening' })
  try {
    const result = await snapshot(refresh ? sync?.revision : undefined, accepted)
    if (refresh && (sync?.revision !== previousRevision || sync?.dirty || useApp.getState().layers.length))
      return
    if ('welcome' in result) {
      sync = undefined
      useApp.setState({
        welcome: result.welcome,
        syncState: 'welcome',
        data: freshData(),
        tab: 'home',
        layers: [],
        hidden: [],
        aiAvailable: false,
      })
      return
    }
    if (!result.data) {
      if (!refresh) throw Error('UNAVAILABLE')
      useApp.setState({ aiAvailable: result.aiAvailable, aiProvider: result.aiProvider })
      return
    }
    const data = result.data
    sync = new DiarySync(data, result.revision, (syncState, syncHint) =>
      useApp.setState((s) => ({
        syncState,
        syncHint,
        ...(s.message === 'Сохраняем изменения…' && syncState !== 'saving'
          ? { message: syncState === 'ready' ? 'Изменения сохранены' : '' }
          : {}),
      })),
    )
    useApp.setState({
      data,
      welcome: undefined,
      aiAvailable: result.aiAvailable,
      aiProvider: result.aiProvider,
      syncState: 'ready',
      ...(!refresh ? navigateFromBot(result.start, data) : {}),
    })
  } catch {
    if (!refresh) useApp.setState({ syncState: 'offline' })
  } finally {
    loading = false
  }
}
type Theme = 'dark' | 'light'
type App = {
  hidden: string[]
  hideIdea: (title: string) => void
  data: Data
  mode: Mode | 'telegram'
  aiAvailable: boolean
  aiProvider: 'cloudru' | 'sber'
  syncState: SyncState
  welcome?: Welcome
  syncHint?: string
  theme: Theme
  tab: Tab
  layers: Layer[]
  message: string
  storageError: boolean
  portfolioDirty: boolean
  update: (patch: Partial<Data>) => Promise<boolean>
  saveDraft: (key: string, draft?: Data['drafts'][string]) => Promise<boolean>
  saveEntry: (entry: Entry) => Promise<boolean>
  deleteEntry: (id: string) => Promise<boolean>
  open: (panel: Panel, target?: string | { project: string }) => void
  close: () => void
  go: (tab: Tab) => void
  toast: (message: string) => void
  switchMode: (mode: Mode, reset?: boolean) => void
  setTheme: (theme: Theme) => void
}
export function read(key: string) {
  if (typeof window === 'undefined') return null
  try {
    return localStorage.getItem(prefix + key)
  } catch {
    return null
  }
}
export function write(key: string, value: string) {
  if (typeof window === 'undefined') return false
  try {
    localStorage.setItem(prefix + key, value)
    return true
  } catch {
    return false
  }
}
const storageMessage = 'Не удалось сохранить. Проверь свободное место и доступ к хранилищу.'
const conflict =
  'Дневник изменился в другой вкладке. Скопируй свои правки и обнови страницу перед сохранением.'

let pendingWrites = 0

function warnWhileSaving(event: BeforeUnloadEvent) {
  event.preventDefault()
  event.returnValue = true
}

async function commit(change: Change) {
  const { mode, data, syncState, toast } = useApp.getState()
  if (mode === 'telegram') {
    if (!sync || syncState === 'deleted') return false
    const patch = change(data, data)
    if (!patch) return false
    const merged = merge(data, patch)
    const draftOnly = Object.keys(patch).length === 1 && Object.hasOwn(patch, 'drafts')
    try {
      if (draftOnly) validateDrafts(merged.drafts)
      else validateData(merged)
    } catch {
      toast(`Проверь данные. До 16 000 знаков в записи, ${skillLimit} в навыке и 800 в остальных пунктах.`)
      return false
    }
    useApp.setState({ data: merged })
    sync.schedule(merged, draftOnly)
    return true
  }
  if (++pendingWrites === 1) window.addEventListener('beforeunload', warnWhileSaving)
  try {
    return await locked(() => {
      const current = useApp.getState()
      if (current.mode !== mode || current.storageError) {
        toast(storageMessage)
        return false
      }
      const next = writeLocal(mode, current.data, change)
      if (!next) {
        toast(conflict)
        return false
      }
      useApp.setState({ data: next })
      return true
    })
  } catch {
    toast(storageMessage)
    return false
  } finally {
    if (--pendingWrites === 0) {
      window.removeEventListener('beforeunload', warnWhileSaving)
      refreshBrowser()
    }
  }
}

function changeSavedEntry(id: string, entry?: Entry) {
  return commit((latest, base) => (unchanged(latest, base, id) ? changeEntry(latest, id, entry) : null))
}

export function changeEntry(data: Data, id: string, next?: Entry): Partial<Data> {
  const previous = data.entries.find((e) => e.id === id)
  if (next) next = identifyQuestions(next, previous)
  const entries = data.entries.filter((e) => e.id !== id)
  if (next) entries.unshift(next)
  entries.sort((a, b) => b.date.localeCompare(a.date))
  const projects = data.projects
    .filter((p) => p.manual || p.name !== previous?.project || entries.some((e) => e.project === p.name))
    .map((p) => {
      if (p.manual || ![previous?.project, next?.project].includes(p.name)) return p
      const first = entries.findLast((e) => e.project === p.name)
      return first ? { ...p, start: first.date } : p
    })
  if (next?.project && !projects.some((p) => p.name === next.project))
    projects.push({ name: next.project, start: next.date, description: '', url: '' })
  const drafts = Object.fromEntries(Object.entries(data.drafts).filter(([, e]) => e.id !== id))
  const issues = { ...data.issues }
  for (const [key, issue] of Object.entries(issues)) {
    if (issue.solutionEntryId !== id) continue
    if (!next) {
      delete issues[key]
      continue
    }
    const original = issue.solution ?? ''
    const restored = restoreAnalysisText('solutions', original)
    if (next.solutions.includes(original) || next.solutions.includes(restored)) {
      issues[key] = {
        ...issue,
        solution: next.solutions.includes(original) ? original : restored,
        solvedAt: previous?.date === next.date ? issue.solvedAt : next.date,
      }
    } else if (previous?.solutions.includes(original)) {
      // Removing the source line must not erase the separate answer on the question.
      const { solutionEntryId, ...answer } = issue
      issues[key] = answer
    }
  }
  if (previous) {
    // Keep the legacy lookup key for older clients. Re-key in two passes so a
    // swap of two titles cannot overwrite an answer before it is copied.
    const byId = new Map<string, Data['issues'][string]>()
    previous.questions.forEach((q, i) => {
      const key = issueKey(id, q)
      if (issues[key]) byId.set(questionId(previous, i), issues[key])
      delete issues[key]
    })
    next?.questions.forEach((q, i) => {
      const issue = byId.get(questionId(next, i))
      if (issue) issues[issueKey(id, q)] = issue
    })
  }
  return { entries, projects, drafts, issues }
}
const initial: Mode = read('mode') === 'personal' ? 'personal' : 'demo'
let notice: ReturnType<typeof setTimeout>
export const useApp = create<App>((set, get) => ({
  hidden: [],
  hideIdea(title) {
    set((s) => ({ hidden: [...s.hidden, title] }))
  },
  data: freshData(),
  storageError: false,
  portfolioDirty: false,
  mode: telegramMode ? 'telegram' : initial,
  syncState: telegramMode ? 'opening' : 'ready',
  aiAvailable: false,
  aiProvider: 'sber',
  theme: read('theme') === 'light' ? 'light' : 'dark',
  tab: 'home',
  layers: [],
  message: '',
  setTheme(theme) {
    set({ theme })
    write('theme', theme)
  },
  update(patch) {
    const expected = get().data
    return commit((latest) => (latest === expected ? patch : null))
  },
  saveDraft(key, draft) {
    return commit((latest, base) => {
      const id = draft?.id ?? base.drafts[key]?.id ?? key
      if (!unchanged(latest, base, id, key)) return null
      const drafts = { ...latest.drafts }
      if (draft) drafts[key] = draft
      else delete drafts[key]
      return { drafts }
    })
  },
  async saveEntry(entry) {
    if (!entrySchema.safeParse(entry).success || entry.date > today()) {
      get().toast('Проверь дату, ссылки и время записи')
      return false
    }
    return changeSavedEntry(entry.id, entry)
  },
  deleteEntry(id) {
    return changeSavedEntry(id)
  },
  open(panel, target) {
    const layer = typeof target === 'object' ? { panel, project: target.project } : { panel, id: target }
    set((s) => ({ message: '', layers: [...s.layers, layer] }))
  },
  close() {
    const { layers, portfolioDirty } = get()
    if (
      layers.at(-1)?.panel === 'portfolio' &&
      portfolioDirty &&
      !window.confirm('Закрыть портфолио? Правки в тексте будут потеряны.')
    )
      return
    set((s) => ({ layers: s.layers.slice(0, -1) }))
  },
  go(tab) {
    set({ tab, layers: [], message: '' })
    window.scrollTo(0, 0)
  },
  toast(message) {
    clearTimeout(notice)
    if (telegramMode && get().syncState !== 'ready' && /сохран[её]н/i.test(message))
      message = 'Сохраняем изменения…'
    set({ message })
    notice = setTimeout(() => set({ message: '' }), 3400)
  },
  async switchMode(mode, reset = false) {
    if (telegramMode) return
    try {
      await locked(() => {
        const data = loadLocal(mode, reset)
        if (!data) return get().toast(conflict)
        set({ data, mode, hidden: [], storageError: false })
        write('mode', mode)
        get().go('home')
        if (mode === 'personal' && !data.onboarded) get().open('onboarding')
      })
    } catch {
      get().toast(storageMessage)
    }
  },
}))

export async function startLocal() {
  try {
    await locked(() => {
      const data = loadLocal(initial)
      if (data) useApp.setState({ data })
    })
  } catch {
    useApp.setState({ storageError: true })
  }
}

// Never replace an editor's base revision under a form the user is filling in.
export function refreshBrowser() {
  const { mode, layers } = useApp.getState()
  if (mode === 'telegram' || layers.length || pendingWrites) return
  try {
    const data = refreshLocal(mode)
    if (data) useApp.setState({ data, storageError: !navigator.locks })
  } catch {
    useApp.setState({ storageError: true })
  }
}
