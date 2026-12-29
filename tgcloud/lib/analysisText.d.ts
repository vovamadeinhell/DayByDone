import type { Analysis, Draft, Entry } from '../../src/model'
export function manualDraft(draft: Draft): Entry
export function confirmDraft(draft: Draft): Entry
export function analysisText(section: keyof Analysis, input: unknown): string | null
export function restoreAnalysisText(section: keyof Analysis, text: string): string
