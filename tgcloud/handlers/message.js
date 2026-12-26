import { isPrivate, handleUpdate, onMessage, send } from '../lib/bot.js'

// A future speech service may supply transcribed text at this boundary.
// Voice files are neither fetched nor forwarded.
export default async function message(input, ctx) {
  const user = input.from
  if (!isPrivate(user, input.chat) || input.business_connection_id) return
  return handleUpdate(user, ctx, async (update) => {
    const text = input.text?.trim()
    if (!text)
      return send(
        user.id,
        'Сейчас дневник принимает только текстовые сообщения. Напиши пару строк о своём дне.',
        'editor',
      )
    return onMessage(user, text, update, ctx.policy)
  })
}
