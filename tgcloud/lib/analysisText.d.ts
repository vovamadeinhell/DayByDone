import type { Analysis } from '../../src/model'
export function analysisText(section: keyof Analysis, input: unknown): string | null
export function restoreAnalysisText(section: keyof Analysis, text: string): string
