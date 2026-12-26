import { api } from 'sdk'
import { isPrivate, handleUpdate, onButton } from '../lib/bot.js'

export default async function callbackQuery(input, ctx) {
  try {
    await api.answerCallbackQuery({ callback_query_id: input.id })
  } catch {}
  const user = input.from
  if (
    !isPrivate(user, input.message?.chat) ||
    input.message.business_connection_id ||
    typeof input.data !== 'string'
  )
    return
  return handleUpdate(user, ctx, (update) => onButton(user, input.data, update))
}
