// Client ↔ relational rows. Never use client field names as SQL identifiers.
// row_key is unique per owner, and compounds are JSON tuples so punctuation
// and Unicode in a user's text can't cause a collision.
export const sources = [
  'user_settings',
  'projects',
  'goals',
  'skills',
  'journal_entries',
  'entry_skills',
  'achievements',
  'open_questions',
  'recommendations',
  'drafts',
]
export const tables = [...sources, 'daily_summaries', 'reports', 'milestones', 'milestone_sources']
const key = (...values) => JSON.stringify(values)
const norm = (title) =>
  title
    .trim()
    .toLowerCase()
    .replace(/[.!?]+$/, '')
const byPosition = (a, b) => a.position - b.position
const missing = () => {
  throw Error('INVALID_INPUT')
}

export function settings(profile, onboarded) {
  const { goals, ...attributes } = profile
  return { row_key: 'settings', profile: JSON.stringify(attributes), onboarded: Number(onboarded) }
}

export function encode(data) {
  const rows = Object.fromEntries(tables.map((t) => [t, new Map()]))
  function put(table, row) {
    if (rows[table].has(row.row_key)) missing()
    rows[table].set(row.row_key, row)
  }
  put('user_settings', settings(data.profile, data.onboarded))
  data.projects.forEach((p, position) =>
    put('projects', {
      row_key: p.name,
      position,
      start_date: p.start,
      end_date: p.end ?? null,
      description: p.description,
      url: p.url,
      manual: p.manual == null ? null : Number(p.manual),
    }),
  )
  data.profile.goals.forEach((g, position) =>
    put('goals', {
      row_key: g.id,
      position,
      title: g.title,
      done_date: g.done ?? null,
    }),
  )
  for (const [name, level] of Object.entries(data.levels)) put('skills', { row_key: name, level })
  for (const [id, draft] of Object.entries(data.drafts))
    put('drafts', { row_key: id, body: JSON.stringify(draft) })

  const planLinks = new Map(data.planSources?.map((x) => [x.title, x.entryId]))
  function ideas(kind, list, entry_id = null) {
    list.forEach((title, position) =>
      put('recommendations', {
        row_key: key(kind, entry_id, title),
        position,
        entry_id: kind === 'plan' ? (planLinks.get(title) ?? null) : entry_id,
        kind,
        title,
      }),
    )
  }
  ideas('plan', data.plan)
  ideas('dismissed', data.dismissed)

  const days = new Map()
  for (const e of data.entries) {
    if (e.project && !rows.projects.has(e.project)) missing()
    if (!days.has(e.date)) days.set(e.date, { count: 0, minutes: 0, tasks: new Set(), awards: new Set() })
    const day = days.get(e.date)
    const { tasks, knowledge, difficulties, solutions } = e
    put('journal_entries', {
      row_key: e.id,
      day: e.date,
      position: day.count++,
      project: e.project || null,
      original: e.text,
      minutes: e.minutes,
      mood: e.mood,
      links: JSON.stringify(e.links),
      favorite: Number(e.favorite),
      rest: Number(e.rest),
      analysis: JSON.stringify({ tasks, knowledge, difficulties, solutions, questionIds: e.questionIds }),
    })
    if (!e.rest) day.minutes += e.minutes
    for (const t of tasks) day.tasks.add(key(e.project, norm(t)))
    for (const [position, skill] of e.skills.entries()) {
      if (!rows.skills.has(skill)) put('skills', { row_key: skill, level: null })
      put('entry_skills', { row_key: key(e.id, skill), entry_id: e.id, position, skill })
    }
    if (e.pinned.some((t) => !e.achievements.includes(t)) || new Set(e.pinned).size !== e.pinned.length)
      missing()
    for (const [position, title] of e.achievements.entries()) {
      const pin = e.pinned.indexOf(title)
      put('achievements', {
        row_key: key(e.id, title),
        entry_id: e.id,
        position,
        title,
        pinned_position: pin < 0 ? null : pin,
      })
      day.awards.add(key(e.project, norm(title)))
      // One confirmed achievement can have several source entries.
      const milestone = key('achievement', e.date, e.project, norm(title))
      if (!rows.milestones.has(milestone))
        put('milestones', {
          row_key: milestone,
          kind: 'achievement',
          day: e.date,
          title,
          project: e.project || null,
        })
      put('milestone_sources', { row_key: key(milestone, e.id), milestone, entry_id: e.id })
    }
    for (const [position, title] of e.questions.entries()) {
      const row_key = key(e.id, title)
      const q = data.issues[row_key]
      put('open_questions', {
        row_key,
        entry_id: e.id,
        position,
        title,
        status: q?.status ?? null,
        remind: q?.remind ?? null,
        solution: q?.solution ?? null,
        solved_at: q?.solvedAt ?? null,
        solution_entry_id: q?.solutionEntryId ?? null,
      })
    }
    ideas('suggested', e.next, e.id)
  }
  for (const [id, issue] of Object.entries(data.issues)) {
    if (
      !rows.open_questions.has(id) ||
      (issue.solutionEntryId && !rows.journal_entries.has(issue.solutionEntryId))
    )
      missing()
  }
  for (const g of data.profile.goals) {
    if (g.done)
      put('milestones', {
        row_key: key('goal', g.id),
        kind: 'goal',
        day: g.done,
        title: g.title,
        project: null,
      })
  }
  // Calendar projections use the local journal date (not the server date).
  for (const [date, day] of days) {
    const totals = {
      entry_count: day.count,
      minutes: day.minutes,
      task_count: day.tasks.size,
      award_count: day.awards.size,
    }
    put('daily_summaries', { row_key: date, ...totals })
    const monday = new Date(date + 'T00:00:00Z')
    monday.setUTCDate(monday.getUTCDate() + 1 - (monday.getUTCDay() || 7))
    for (const [kind, start_date] of [
      ['month', date.slice(0, 7) + '-01'],
      ['week', monday.toISOString().slice(0, 10)],
    ]) {
      const row_key = key(kind, start_date)
      const report = rows.reports.get(row_key)
      if (!report) put('reports', { row_key, kind, start_date, active_days: 1, ...totals })
      else {
        report.active_days++
        for (const [column, n] of Object.entries(totals)) report[column] += n
      }
    }
  }
  return rows
}

export function decode(rows) {
  const settings = rows.user_settings[0]
  if (!settings) throw Error('MISSING_SETTINGS')
  const entries = new Map()
  for (const row of rows.journal_entries.sort((a, b) =>
    a.day === b.day ? byPosition(a, b) : a.day > b.day ? -1 : 1,
  )) {
    entries.set(row.row_key, {
      id: row.row_key,
      date: row.day,
      text: row.original,
      minutes: row.minutes,
      project: row.project ?? '',
      mood: row.mood,
      links: JSON.parse(row.links),
      favorite: !!row.favorite,
      rest: !!row.rest,
      ...JSON.parse(row.analysis),
      skills: [],
      questions: [],
      achievements: [],
      pinned: [],
      next: [],
    })
  }
  const issues = []
  for (const r of rows.entry_skills.sort(byPosition)) entries.get(r.entry_id).skills.push(r.skill)
  for (const r of rows.achievements.sort(byPosition)) {
    const entry = entries.get(r.entry_id)
    entry.achievements.push(r.title)
    if (r.pinned_position !== null) entry.pinned[r.pinned_position] = r.title
  }
  for (const r of rows.open_questions.sort(byPosition)) {
    entries.get(r.entry_id).questions.push(r.title)
    if (r.status !== null) {
      const state = {
        status: r.status,
        remind: r.remind,
        solution: r.solution,
        solvedAt: r.solved_at,
        solutionEntryId: r.solution_entry_id,
      }
      issues.push([
        r.row_key,
        Object.fromEntries(Object.entries(state).filter(([, value]) => value !== null)),
      ])
    }
  }
  const items = { plan: [], dismissed: [] }
  const planSources = []
  for (const r of rows.recommendations.sort(byPosition)) {
    if (r.kind === 'suggested') entries.get(r.entry_id).next.push(r.title)
    else {
      items[r.kind].push(r.title)
      if (r.kind === 'plan' && r.entry_id) planSources.push({ title: r.title, entryId: r.entry_id })
    }
  }
  const goals = rows.goals
    .sort(byPosition)
    .map((r) => ({ id: r.row_key, title: r.title, done: r.done_date ?? undefined }))
  return {
    entries: [...entries.values()],
    ...items,
    ...(planSources.length ? { planSources } : {}),
    issues: Object.fromEntries(issues),
    profile: { ...JSON.parse(settings.profile), goals },
    onboarded: !!settings.onboarded,
    projects: rows.projects.sort(byPosition).map((r) => ({
      name: r.row_key,
      start: r.start_date,
      end: r.end_date ?? undefined,
      description: r.description,
      url: r.url,
      manual: r.manual === null ? undefined : !!r.manual,
    })),
    levels: Object.fromEntries(rows.skills.filter((r) => r.level !== null).map((r) => [r.row_key, r.level])),
    drafts: Object.fromEntries(rows.drafts.map((r) => [r.row_key, JSON.parse(r.body)])),
  }
}

export function diff(previous, next) {
  const delta = {}
  for (const table of tables) {
    const old = previous[table],
      current = next[table]
    const drop = [...old.keys()].filter((id) => !current.has(id))
    const put = [...current.values()].filter(
      (row) => JSON.stringify(row) !== JSON.stringify(old.get(row.row_key)),
    )
    if (drop.length || put.length) delta[table] = { drop, put }
  }
  return delta
}
