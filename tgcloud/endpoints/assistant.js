import { endpoint, requestId, expect } from '../lib/access.js'
import { readUserIfPresent } from '../lib/repository.js'
import { analyze, ask, suggest } from '../lib/intelligence.js'
import { selectContext } from '../lib/context.js'
export default endpoint('ai', 12, async (user, input) => {
  const id = requestId(input.requestId)
  const current = await readUserIfPresent(user.id)
  if (!current?.data.profile.ai) throw Error('AI_DISABLED')
  const { data } = current
  const { action, text } = input
  if (action === 'analyze') {
    expect(typeof text === 'string' && text.trim() && text.length <= 16000)
    const result = await analyze(user, text, data.profile, id, current.revision)
    if (!data.profile.ideas) result.next = []
    return result
  }
  expect(
    action === 'suggest' ||
      (action === 'ask' && typeof text === 'string' && text.trim() && text.length <= 500),
  )
  const context = selectContext(data, action === 'ask' ? text : '')
  const known = new Set(context.entries.map((e) => e.id))
  if (action === 'ask') {
    if (!known.size) return { text: 'Для ответа пока недостаточно записей.', sourceIds: [] }
    const answer = await ask(user, text, context, data.profile, id, current.revision)
    return { text: answer.text, sourceIds: answer.sourceIds.filter((candidate) => known.has(candidate)) }
  }
  if (!data.profile.ideas) throw Error('AI_DISABLED')
  if (!known.size) return []
  const ideas = await suggest(user, context, data.profile, id, current.revision)
  return ideas
    .filter(
      (i) =>
        !data.dismissed.includes(i.title) &&
        !data.plan.includes(i.title) &&
        (!i.source || known.has(i.source)),
    )
    .slice(0, 3)
})
