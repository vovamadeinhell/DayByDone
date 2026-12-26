import { kv } from 'sdk'
import { endpoint, version, expect } from '../lib/access.js'
import { eraseUser } from '../lib/repository.js'
export default endpoint('erase', 4, async (user, input) => {
  expect(input.confirm === 'DELETE')
  await eraseUser(user, version(input.revision))
  await kv.delete('bot:mode:' + user.id)
  await kv.delete('bot:retry:' + user.id)
  for (const action of ['checkAI', 'checkBell', 'checkPending'])
    await kv.delete('bot:' + action + ':' + user.id)
  return { deleted: true }
})
