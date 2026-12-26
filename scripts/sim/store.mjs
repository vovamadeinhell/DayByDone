// Telegram cache and KV for the simulator and isolated test runs.
export class Store {
  values = new Map()
  read(key) {
    const item = this.values.get(key)
    if (item && (!item.expiry || item.expiry > Date.now())) return structuredClone(item.value)
    this.values.delete(key)
    return null
  }
  async get(key) {
    return this.read(key)
  }
  async getMany(keys) {
    return keys.map((k) => this.read(k))
  }
  async set(key, value, { ttl } = {}) {
    if (
      value == null ||
      !/^[a-zA-Z0-9_.:/-]{1,128}$/.test(key) ||
      Buffer.byteLength(JSON.stringify(value)) > 65536
    )
      throw new Error('Invalid KV input')
    this.values.set(key, { value: structuredClone(value), expiry: ttl && Date.now() + ttl * 1000 })
  }
  async add(key, value, opts) {
    if (this.read(key) !== null) return false
    await this.set(key, value, opts)
    return true
  }
  async replace(key, value, opts) {
    if (this.read(key) === null) return false
    await this.set(key, value, opts)
    return true
  }
  async incr(key, delta = 1, opts = {}) {
    const was = this.read(key)
    if (was === null && opts.create === false) return null
    const v = (was ?? 0) + delta
    if (was === null) await this.set(key, v, opts)
    else this.values.get(key).value = v
    return v
  }
  async decr(key, delta = 1) {
    return this.incr(key, -delta, { create: false })
  }
  async delete(key) {
    return this.values.delete(key)
  }
  async compareAndSwap(key, expected, value, opts) {
    const actual = this.read(key)
    if (JSON.stringify(expected) !== JSON.stringify(actual)) return { ok: false, value: actual }
    await this.set(key, value, opts)
    return { ok: true, value }
  }
}
