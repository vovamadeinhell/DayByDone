import { demoData, freshData } from './demo'
import { uid, type Data } from './model'
import { dataSchema } from './validation'

export type LocalMode = 'demo' | 'personal'
export const prefix = 'daybydone.v1.'
export type Change = (latest: Data, base: Data) => Partial<Data> | null

// The serialized snapshot is the revision, including for existing v1 diaries.
// A reset changes the generation, so a stale editor cannot resurrect erased data.
let snapshot: string | null = null
let generation = ''

function decode(raw: string) {
  const parsed = JSON.parse(raw)
  const data = dataSchema.parse(parsed)
  return { data, generation: typeof parsed._generation === 'string' ? parsed._generation : '' }
}

function persist(mode: LocalMode, data: Data, id: string) {
  const raw = JSON.stringify({ ...data, _generation: id })
  localStorage.setItem(prefix + mode, raw)
  snapshot = raw
  generation = id
}

// Called under the same lock as writes, including the first visit from two tabs.
export function loadLocal(mode: LocalMode, reset = false) {
  const raw = localStorage.getItem(prefix + mode)
  if (reset && raw !== snapshot) return null
  if (raw === null || reset) {
    const data = mode === 'demo' ? demoData() : freshData()
    if (reset) localStorage.removeItem(prefix + 'reminded.' + mode)
    persist(mode, data, uid())
    return data
  }
  const saved = decode(raw)
  snapshot = raw
  generation = saved.generation
  return saved.data
}

export function refreshLocal(mode: LocalMode) {
  const raw = localStorage.getItem(prefix + mode)
  if (raw === snapshot || raw === null) return
  const saved = decode(raw)
  snapshot = raw
  generation = saved.generation
  return saved.data
}

// A storage event can arrive after another write has already started. Serialize
// the entire read/check/modify/write transaction, never just the final setItem.
export function locked<T>(action: () => T): Promise<T> {
  return navigator.locks.request(prefix + 'write', action)
}

export function writeLocal(mode: LocalMode, base: Data, change: Change) {
  const raw = localStorage.getItem(prefix + mode)
  if (raw === null) return null
  let latest = base
  if (raw !== snapshot) {
    const saved = decode(raw)
    if (generation !== saved.generation) return null
    latest = saved.data
  }
  const patch = change(latest, base)
  if (!patch) return null
  const data = merge(latest, patch)
  persist(mode, data, generation)
  return data
}

export function merge(data: Data, patch: Partial<Data>) {
  const merged = { ...data, ...patch }
  if (merged.planSources?.length && (patch.entries || patch.plan)) {
    const remain = merged.planSources.filter(
      (s) => merged.plan.includes(s.title) && merged.entries.some((e) => e.id === s.entryId),
    )
    if (remain.length !== merged.planSources.length) merged.planSources = remain
  }
  return merged
}

// Validation can change property order. Compare values, not the insertion order
// of object keys. This runs only for a conflicting revision.
function ordered(value: unknown) {
  return JSON.stringify(value, (_, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, v[k]]),
        )
      : v,
  )
}

export function unchanged(latest: Data, base: Data, id: string, key?: string) {
  if (latest === base) return true
  const related = (data: Data) => ({
    entry: data.entries.find((e) => e.id === id),
    drafts: Object.fromEntries(Object.entries(data.drafts).filter(([k, d]) => k === key || d.id === id)),
  })
  return ordered(related(latest)) === ordered(related(base))
}
