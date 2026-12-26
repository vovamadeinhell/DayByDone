import { createHmac, timingSafeEqual } from 'node:crypto'

const maxAge = 6 * 60 * 60
const allowedSkew = 30
const controls = /[\u0000-\u001f\u007f]/

function requireValid(ok) {
  if (!ok) throw Error('UNAUTHORIZED')
}

// Decode exactly once. URLSearchParams alone would silently repair invalid UTF-8.
function decode(part) {
  return decodeURIComponent(part.replaceAll('+', ' '))
}

function parseFields(raw) {
  requireValid(typeof raw === 'string' && raw.length <= 32768 && raw.isWellFormed())
  const fields = new Map()
  for (const pair of raw.split('&')) {
    const split = pair.indexOf('=')
    requireValid(split > 0)
    const name = decode(pair.slice(0, split))
    const value = decode(pair.slice(split + 1))
    requireValid(/^[a-zA-Z_][a-zA-Z_0-9]{0,63}$/.test(name) && !fields.has(name))
    requireValid(!controls.test(value))
    fields.set(name, value)
  }
  return fields
}

// https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app
export function verifyInitData(raw, token, nowSeconds = Math.floor(Date.now() / 1000)) {
  try {
    requireValid(typeof token === 'string' && token.length > 0 && !/\s/.test(token))
    const fields = parseFields(raw)
    const hash = fields.get('hash')
    requireValid(/^[0-9a-f]{64}$/i.test(hash))
    // Telegram's bot-token HMAC covers signature when present. Only its
    // third-party verification procedure excludes both hash and signature.
    fields.delete('hash')
    const check = [...fields.keys()]
      .sort()
      .map((key) => key + '=' + fields.get(key))
      .join('\n')
    const key = createHmac('sha256', 'WebAppData').update(token).digest()
    const expected = createHmac('sha256', key).update(check).digest()
    requireValid(timingSafeEqual(expected, Buffer.from(hash, 'hex')))

    const stamp = fields.get('auth_date')
    requireValid(/^[1-9]\d{0,11}$/.test(stamp) && Number.isSafeInteger(nowSeconds))
    const auth_date = Number(stamp)
    const age = nowSeconds - auth_date
    requireValid(age >= -allowedSkew && age <= maxAge)

    const user = JSON.parse(fields.get('user'), (key, value, context) => {
      // A decimal must not become an integer through floating-point rounding.
      if (key === 'id') requireValid(/^[1-9]\d*$/.test(context.source))
      return value
    })
    requireValid(Number.isSafeInteger(user?.id) && user.id > 0 && user.id < 2 ** 52)
    requireValid(user.is_bot === undefined || user.is_bot === false)
    const name = user.first_name
    requireValid(typeof name === 'string' && name.trim() && name.isWellFormed() && !controls.test(name))
    return {
      user: { id: user.id, first_name: name, is_bot: false },
      start_param: fields.get('start_param') ?? '',
      auth_date,
    }
  } catch {
    // Never propagate parser exceptions containing pieces of initData.
    throw Error('UNAUTHORIZED')
  }
}
