// Local runs only. Supply a previously built release as argv[2] for comparison.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve, join } from 'node:path'
import { strict as assert } from 'node:assert'
const root = resolve(process.argv[2] ?? '.')
const { loadRuntime } = await import(join(root, 'server/runtime.mjs'))
const { diffData } = await import(join(root, 'tgcloud/lib/protocol.js'))
const dir = mkdtempSync(join(tmpdir(), 'daybydone-benchmark-'))
process.env.DAYBYDONE_DB = join(dir, 'bot-101.sqlite')
process.env.DAYBYDONE_SQLITE_JOURNAL = 'delete'
const entry = {
  id: 'new',
  date: '2026-05-02',
  text: 'Макет',
  project: '',
  minutes: 30,
  mood: '',
  links: [],
  favorite: false,
  pinned: [],
  rest: false,
  tasks: ['Подготовить макет'],
  achievements: [],
  knowledge: [],
  skills: ['Figma'],
  difficulties: [],
  solutions: [],
  questions: [],
  next: [],
}
const measurement = (values) => {
  const ordered = values.slice(4).sort((a, b) => a - b)
  const percentile = (p) => Number(ordered[Math.ceil(ordered.length * p) - 1].toFixed(2))
  return { samples: ordered.length, median: percentile(0.5), p95: percentile(0.95) }
}
let runtime
try {
  runtime = await loadRuntime({
    api: {},
    bot: { username: 'TestBot', id: 101 },
    origin: 'https://example.org',
  })
  const { saveUser, loadUser } = await import(join(root, 'tgcloud/lib/repository.js'))
  for (const count of [100, 2000]) {
    const user = { id: count, first_name: 'Тест' }
    const ctx = { initData: { user } }
    const initial = await loadUser(user)
    let data = {
      ...initial.data,
      entries: Array.from({ length: count }, (_, i) => ({ ...entry, id: 'e' + i })),
    }
    let { revision } = await saveUser(user, data, initial.revision, initial.data)
    const open = [],
      save = []
    for (let i = 0; i < 34; i++) {
      const next = { ...data, drafts: { new: { ...entry, text: 'Черновик ' + i } } }
      const patch = diffData(data, next)
      const start = performance.now()
      const checked = await runtime.endpoints.get('openDiary')({ revision }, ctx)
      const mid = performance.now()
      const result = await runtime.endpoints.get('saveDiary')(
        { revision, requestId: 'benchmark_' + i, patch },
        ctx,
      )
      const end = performance.now()
      assert.equal(checked.data, null)
      assert.equal(result.revision, revision + 1)
      open.push(mid - start)
      save.push(end - mid)
      revision = result.revision
      data = next
    }
    const final = await loadUser(user)
    assert.equal(final.data.entries.length, count)
    assert.deepEqual(final.data.drafts, data.drafts)
    console.log(
      JSON.stringify({ count, unit: 'ms', readUnchanged: measurement(open), saveDraft: measurement(save) }),
    )
  }
} finally {
  runtime?.close()
  rmSync(dir, { recursive: true, force: true })
}
