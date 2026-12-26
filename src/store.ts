import { create } from 'zustand'
import { demoData, freshData } from './demo'
import { type Data, type Entry, type Layer, type Panel, type Tab, issueKey, questionId, today } from './model'
import { restoreAnalysisText } from '../tgcloud/lib/analysisText.js'
import { identifyQuestions } from './journalQuestions'
import { dataSchema, entrySchema } from './validation'
import { telegramMode, DiarySync, snapshot, navigateFromBot, type SyncState, type Welcome } from './telegram'
import { skillLimit, validateData, validateDrafts } from '../tgcloud/lib/protocol.js'
type Mode = 'demo' | 'personal'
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
  update: (patch: Partial<Data>) => boolean
  saveEntry: (entry: Entry) => boolean
  deleteEntry: (id: string) => boolean
  open: (panel: Panel, target?: string | { project: string }) => void
  close: () => void
  go: (tab: Tab) => void
  toast: (message: string) => void
  switchMode: (mode: Mode, reset?: boolean) => void
  setTheme: (theme: Theme) => void
}
const prefix = 'daybydone.v1.'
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
function load(mode: Mode) {
  const raw = read(mode)
  if (raw !== null) {
    try {
      return { data: dataSchema.parse(JSON.parse(raw)), storageError: false }
    } catch {
      return { data: freshData(), storageError: true }
    }
  }
  const data = mode === 'demo' ? demoData() : freshData()
  return { data, storageError: !write(mode, JSON.stringify(data)) }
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
  ...(telegramMode ? { data: freshData(), storageError: false } : load(initial)),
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
    const { data, mode, storageError, toast } = get()
    const merged = { ...data, ...patch }
    if (merged.planSources?.length && (patch.entries || patch.plan)) {
      const remain = merged.planSources.filter(
        (s) => merged.plan.includes(s.title) && merged.entries.some((e) => e.id === s.entryId),
      )
      if (remain.length !== merged.planSources.length) merged.planSources = remain
    }
    if (mode === 'telegram') {
      if (!sync || get().syncState === 'deleted') return false
      const draftOnly = Object.keys(patch).length === 1 && Object.hasOwn(patch, 'drafts')
      try {
        if (draftOnly) validateDrafts(merged.drafts)
        else validateData(merged)
      } catch {
        toast(`Проверь данные. До 16 000 знаков в записи, ${skillLimit} в навыке и 800 в остальных пунктах.`)
        return false
      }
      set({ data: merged })
      sync.schedule(merged, draftOnly)
      return true
    }
    if (storageError || !write(mode, JSON.stringify(merged))) {
      toast('Не удалось сохранить. Проверь свободное место и доступ к хранилищу.')
      return false
    }
    set({ data: merged })
    return true
  },
  saveEntry(entry) {
    if (!entrySchema.safeParse(entry).success || entry.date > today()) {
      get().toast('Проверь дату, ссылки и время записи')
      return false
    }
    return get().update(changeEntry(get().data, entry.id, entry))
  },
  deleteEntry(id) {
    return get().update(changeEntry(get().data, id))
  },
  open(panel, target) {
    const layer = typeof target === 'object' ? { panel, project: target.project } : { panel, id: target }
    set((s) => ({ message: '', layers: [...s.layers, layer] }))
  },
  close() {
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
  switchMode(mode, reset = false) {
    if (telegramMode) return
    if (reset) {
      try {
        localStorage.removeItem(prefix + mode)
        localStorage.removeItem(prefix + 'reminded.' + mode)
      } catch {
        get().toast('Нет доступа к хранилищу')
        return
      }
    }
    set({ ...load(mode), mode, hidden: [] })
    write('mode', mode)
    get().go('home')
    if (mode === 'personal' && !get().data.onboarded) get().open('onboarding')
  },
}))
