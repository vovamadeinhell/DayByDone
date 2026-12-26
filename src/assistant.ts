import { z } from 'zod'
import { type Data, uid } from './model'
import { entrySchema } from './validation'
import { flushCloud, useApp } from './store'
import { callEndpoint, telegramMode } from './telegram'
import { demoAI, type AIProvider } from './ai'
const analysis = entrySchema.pick({
  tasks: true,
  achievements: true,
  knowledge: true,
  skills: true,
  difficulties: true,
  solutions: true,
  questions: true,
  next: true,
})
const reply = z.object({ text: z.string(), sourceIds: z.string().array() })
const idea = z.object({
  title: z.string(),
  reason: z.string(),
  minutes: z.number().int().positive(),
  source: z.string().optional(),
})

async function request(action: 'analyze' | 'ask' | 'suggest', text?: string) {
  await flushCloud()
  const {
    data: { profile },
    aiAvailable,
    aiProvider,
  } = useApp.getState()
  if (!profile.ai || (profile.aiProvider ?? 'sber') !== aiProvider) throw Error('AI_DISABLED')
  if (!aiAvailable) throw Error('AI_UNAVAILABLE')
  return callEndpoint('assistant', { action, text, requestId: uid() })
}
export async function analyzeText(text: string) {
  return analysis.parse(await request('analyze', text))
}
export async function askDiary(text: string, data: Data) {
  const answer = reply.parse(await request('ask', text))
  const sources = answer.sourceIds.flatMap((id) => data.entries.filter((e) => e.id === id))
  if (sources.length !== answer.sourceIds.length) throw Error('CONFLICT')
  return { text: answer.text, sources }
}
export async function suggestIdeas() {
  return idea
    .array()
    .max(3)
    .parse(await request('suggest'))
}

const gigaChat: AIProvider = { analyze: analyzeText, ideas: suggestIdeas, ask: askDiary }
export const assistant: AIProvider = telegramMode ? gigaChat : demoAI
