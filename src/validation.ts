import { z } from 'zod'
import { labels, type Data } from './model'

// Set this before the first object schema. Zod's code-generation probe violates the Mini App CSP.
z.config({ jitless: true })

const s = z.string(),
  list = s.array(),
  bool = z.boolean(),
  date = z.iso.date()
export const entrySchema = z.object({
  id: s.min(1),
  date,
  text: s,
  project: s,
  minutes: z.number().nonnegative(),
  mood: s,
  links: z.array(z.url({ protocol: /^https?$/i })),
  favorite: bool,
  pinned: list,
  rest: bool,
  tasks: list,
  achievements: list,
  knowledge: list,
  skills: list,
  difficulties: list,
  solutions: list,
  questions: list,
  questionIds: list.optional(),
  next: list,
})
const section = z.enum(Object.keys(labels) as (keyof typeof labels)[])
const draftSchema = entrySchema.extend({
  links: list,
  date: s,
  minutes: z.number(),
  suggested: z.partialRecord(section, z.number().int().nonnegative().array()).optional(),
  skipped: z.partialRecord(section, list).optional(),
})
export const dataSchema: z.ZodType<Data> = z.object({
  entries: entrySchema.array(),
  drafts: z.record(s, draftSchema),
  levels: z.record(s, s),
  projects: z.array(
    z.object({ name: s, start: date, end: date.optional(), description: s, url: s, manual: bool.optional() }),
  ),
  issues: z.record(
    s,
    z.object({
      solutionEntryId: s.optional(),
      status: z.enum(['open', 'working', 'solved', 'dismissed']),
      solution: s.optional(),
      remind: s.optional(),
      solvedAt: date.optional(),
    }),
  ),
  profile: z.object({
    name: s,
    profession: s,
    start: date,
    goals: z.array(z.object({ id: s, title: s, done: date.optional() })),
    ai: bool,
    aiProvider: z.enum(['sber', 'cloudru']).optional(),
    ideas: bool,
    notifications: bool.optional(),
    morning: bool.optional(),
    weekly: bool.optional(),
    monthly: bool.optional(),
    quiet: bool.optional(),
    quietStart: s.optional(),
    quietEnd: s.optional(),
    reminder: bool,
    days: z.number().array(),
    time: s,
    zone: s,
  }),
  dismissed: list,
  plan: list,
  planSources: z.array(z.object({ title: s, entryId: s })).optional(),
  onboarded: bool,
})
