import { endpoint } from '../lib/access.js'
import { loadUser, readUserIfPresent } from '../lib/repository.js'
import { available, provider } from '../lib/intelligence.js'
export default endpoint('open', 50, async (user, input, init) => {
  const policy = init.policy
  let current = policy
    ? await readUserIfPresent(user.id, input.revision)
    : await loadUser(user, input.revision)
  if (!current) {
    if (
      policy.existingOnly ||
      input.accept?.terms !== policy.revision ||
      input.accept?.processing !== policy.revision
    )
      return {
        welcome: {
          revision: policy.revision,
          existingOnly: policy.existingOnly,
          identity: policy.identity,
          storage: policy.storage,
        },
      }
    current = await loadUser(user, undefined, {
      terms: policy.revision,
      processing: policy.revision,
      at: new Date().toISOString(),
    })
  }
  const { data, revision } = current
  const start = typeof init.start_param === 'string' ? init.start_param.slice(0, 24) : ''
  let aiAvailable = false,
    aiProvider = 'sber'
  try {
    aiAvailable = await available()
    if (aiAvailable) aiProvider = await provider()
  } catch {
    /* Diary must work without AI. */
  }
  return { revision, data: input.revision === revision ? null : data, start, aiAvailable, aiProvider }
})
