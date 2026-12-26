import type { Data, Entry, Issue, Profile } from '../../src/model'
export function wallClock(zone: string, now?: Date): { date: string; time: string } | null
export function quietAt(profile: Profile, time: string): boolean
export const questionTimes: readonly string[]
export function normalize(text: string): string
export function solutionId(entry: Entry, title: string, date?: string): string
type Question = { entry: Entry; issue: Issue; id: string; title: string; questionId: string }
export function getQuestions(data: Data): Question[]
export function collectSolutions(
  entries: Entry[],
  questions: Question[],
): {
  id: string
  date: string
  title: string
  detail: string
  sources: Entry[]
  issue?: string
}[]
