import type { Data, Entry } from '../../src/model'
export const skillLimit: number
export type Patch = Partial<Omit<Data, 'entries'>> & {
  upsert?: Entry[]
  remove?: string[]
  draftChanges?: { put: Data['drafts']; drop: string[] }
}
export function validateData(value: Data): Data
export function validateDrafts(drafts: Data['drafts']): void
export function validEntry(value: Entry, draft?: boolean): boolean
export function diffData(base: Data, data: Data): Patch
export function applyDiff(base: Data, patch: Patch): Data
