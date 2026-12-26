import { restoreAnalysisText } from '../tgcloud/lib/analysisText.js'
import { questionId, uid, type Entry } from './model'

// Match pre-ID drafts once, before cleaning or editing text. New rows never
// inherit an ID merely because a neighbouring question was deleted.
export function identifyQuestions(entry: Entry, source?: Entry): Entry {
  if (entry.questionIds || !entry.questions.length) return entry
  const previous = source ?? entry
  const old = previous.questions.map((q) => restoreAnalysisText('questions', q).trim())
  const used = new Set<number>()
  const matches = entry.questions.map((question) => {
    const title = restoreAnalysisText('questions', question).trim()
    const match = old.findIndex((text, i) => !used.has(i) && text === title)
    if (match !== -1) used.add(match)
    return match
  })
  const questionIds = matches.map((match, i) => {
    if (match !== -1) return questionId(previous, match)
    if (old.length === entry.questions.length && !used.has(i)) return questionId(previous, i)
    return uid()
  })
  return { ...entry, questionIds }
}
