import { endpoint, requestId, version, expect } from '../lib/access.js'
import { hasReceipt, readUserIfPresent, saveUser, saveDraftChanges } from '../lib/repository.js'
import { applyDiff, validateDraftChanges } from '../lib/protocol.js'
export default endpoint('save', 100, async (user, input) => {
  const base = version(input.revision)
  const key = 'saved:' + user.id + ':' + base + ':' + requestId(input.requestId)
  const replay = await hasReceipt(user.id, key)
  if (replay !== null) return { revision: replay }
  if (input.patch && Object.keys(input.patch).length === 1 && Object.hasOwn(input.patch, 'draftChanges')) {
    return saveDraftChanges(user, base, validateDraftChanges(input.patch.draftChanges), key)
  }
  const current = await readUserIfPresent(user.id)
  if (base !== current?.revision) throw Error('CONFLICT')
  const { data, revision } = current
  const next = applyDiff(data, input.patch)
  if (next.profile.ai && (!data.profile.ai || data.profile.aiProvider !== next.profile.aiProvider)) {
    expect(input.consent === (next.profile.aiProvider === 'cloudru' ? 'cloudru-v1' : 'gigachat-v1'))
  }
  return saveUser(user, next, revision, data, key)
})
