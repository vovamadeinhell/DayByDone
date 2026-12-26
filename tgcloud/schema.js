import { table, integer, text, uniqueIndex } from 'sdk/db'

// Telegram SQLite has no foreign keys. Every logical reference includes the
// owner, even for client-generated entry IDs. Relations are rebuilt in the
// repository from confirmed records and deleted in reverse dependency order.
export const users = table('users', {
  userId: integer('user_id').primaryKey(),
  revision: integer('revision').notNull(),
  pending: text('pending'),
})

function owned(name, fields) {
  return table(
    name,
    {
      userId: integer('user_id').notNull(),
      key: text('row_key').notNull(),
      ...fields,
    },
    (t) => ({ ownerKey: uniqueIndex('uq_' + name + '_owner_key').on(t.userId, t.key) }),
  )
}

export const userSettings = owned('user_settings', {
  profile: text('profile').notNull(),
  onboarded: integer('onboarded').notNull(),
})
export const projects = owned('projects', {
  position: integer('position').notNull(),
  start: text('start_date').notNull(),
  end: text('end_date'),
  description: text('description').notNull(),
  url: text('url').notNull(),
  manual: integer('manual'),
})
export const goals = owned('goals', {
  position: integer('position').notNull(),
  title: text('title').notNull(),
  done: text('done_date'),
})
export const skills = owned('skills', { level: text('level') })

export const journalEntries = owned('journal_entries', {
  day: text('day').notNull(),
  position: integer('position').notNull(),
  project: text('project'),
  original: text('original').notNull(),
  minutes: integer('minutes').notNull(),
  mood: text('mood').notNull(),
  links: text('links').notNull(),
  favorite: integer('favorite').notNull(),
  rest: integer('rest').notNull(),
  // The remaining structured lists stay together, separate from the original text.
  analysis: text('analysis').notNull(),
})

function entryLink() {
  return { entryId: text('entry_id').notNull(), position: integer('position').notNull() }
}
export const entrySkills = owned('entry_skills', { ...entryLink(), skill: text('skill').notNull() })
export const achievements = owned('achievements', {
  ...entryLink(),
  title: text('title').notNull(),
  pinnedPosition: integer('pinned_position'),
})
export const openQuestions = owned('open_questions', {
  ...entryLink(),
  title: text('title').notNull(),
  status: text('status'),
  remind: text('remind'),
  solution: text('solution'),
  solvedAt: text('solved_at'),
  solutionEntryId: text('solution_entry_id'),
})
export const recommendations = owned('recommendations', {
  position: integer('position').notNull(),
  source: text('entry_id'),
  kind: text('kind').notNull(),
  title: text('title').notNull(),
})
export const drafts = owned('drafts', { body: text('body').notNull() })

// Rebuildable projections, never a separate source of truth.
export const dailySummaries = owned('daily_summaries', {
  entries: integer('entry_count').notNull(),
  minutes: integer('minutes').notNull(),
  tasks: integer('task_count').notNull(),
  awards: integer('award_count').notNull(),
})
export const reports = owned('reports', {
  kind: text('kind').notNull(),
  start: text('start_date').notNull(),
  days: integer('active_days').notNull(),
  entries: integer('entry_count').notNull(),
  minutes: integer('minutes').notNull(),
  tasks: integer('task_count').notNull(),
  awards: integer('award_count').notNull(),
})
export const milestones = owned('milestones', {
  kind: text('kind').notNull(),
  day: text('day').notNull(),
  title: text('title').notNull(),
  project: text('project'),
})
export const milestoneSources = owned('milestone_sources', {
  milestone: text('milestone').notNull(),
  entryId: text('entry_id').notNull(),
})

export const aiUsage = table(
  'ai_usage',
  {
    userId: integer('user_id').notNull(),
    day: text('day').notNull(),
    kind: text('kind').notNull(),
    hits: integer('hits').notNull(),
  },
  (t) => ({ usage: uniqueIndex('uq_ai_usage_owner_day_kind').on(t.userId, t.day, t.kind) }),
)
