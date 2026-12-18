import { createHash } from 'node:crypto'
import { lstatSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

// larksuite/cli v1.0.101, events/im/message_receive.go. Accept only the flat
// stdout records of the pinned profile's event consume im.message.receive_v1
// --as bot process. That stream is the trust boundary, not a public webhook.
// It omits app/tenant IDs, so the caller must verify the profile before spawn.
// A single forward rendered as unmarked plain text is indistinguishable here.
const plainFields = new Set([
  'type', 'event_id', 'timestamp', 'id', 'message_id', 'create_time', 'chat_id',
  'chat_type', 'message_type', 'sender_type', 'sender_id', 'content', 'mentions',
  'app_id', 'tenant_key'
])
const minute = 60_000
const maxAge = 5 * minute
const futureSkew = 30_000
const valid = (value, pattern) => typeof value === 'string' && pattern.test(value)
const fresh = (stamp, time) => valid(stamp, /^\d{13}$/) &&
  Number(stamp) >= time - maxAge && Number(stamp) <= time + futureSkew

// One exclusive-create marker per message also protects against overlapping
// listeners during restart. Cleanup is best-effort, well past the replay window.
function prune(dir, time) {
  for (const name of readdirSync(dir)) {
    if (!/^[a-f0-9]{64}$/.test(name)) continue
    try {
      const file = join(dir, name)
      const stat = lstatSync(file)
      if (!stat.isFile() || stat.size !== 13) continue
      const saved = readFileSync(file, 'ascii')
      if (/^\d{13}$/.test(saved) && Number(saved) < time - 2 * maxAge) unlinkSync(file)
    } catch {} // Another listener may have removed this marker.
  }
}

// store is the console's private data directory. Pass a parsed NDJSON object.
// Returns null on any rejection, including failure to reserve the message ID.
export function createEventGate({ ownerId, appId, tenantKey, store, now = Date.now }) {
  if (!valid(ownerId, /^ou_[A-Za-z0-9_-]{1,128}$/) || !valid(appId, /^cli_[A-Za-z0-9_-]{1,128}$/) ||
      (tenantKey && !valid(tenantKey, /^[A-Za-z0-9_-]{1,128}$/)) || !store) {
    throw new Error('请先绑定飞书应用和本人的 open_id，并检查本地数据目录。')
  }
  const dir = join(store, 'feishu-seen')
  let nextPrune = 0
  return event => {
    // Reject edited messages, replies, threads and extra fields such as
    // forwarding metadata. The CLI omits empty context fields.
    if (!event || Object.getPrototypeOf(event) !== Object.prototype ||
        Object.keys(event).some(k => !plainFields.has(k)) ||
        event.type !== 'im.message.receive_v1' || event.sender_type !== 'user' ||
        event.sender_id !== ownerId || event.chat_type !== 'p2p' ||
        !valid(event.chat_id, /^oc_[A-Za-z0-9_-]{1,128}$/) ||
        event.message_type !== 'text' || typeof event.content !== 'string' ||
        (event.mentions !== undefined && (!Array.isArray(event.mentions) || event.mentions.length)) ||
        (event.app_id !== undefined && event.app_id !== appId) ||
        (event.tenant_key !== undefined && (!tenantKey || event.tenant_key !== tenantKey))) return null
    const messageId = event.message_id
    const time = now()
    if (!valid(messageId, /^om_[A-Za-z0-9_-]{1,128}$/) ||
        (event.id !== undefined && event.id !== messageId) ||
        !Number.isSafeInteger(time) || !fresh(event.create_time, time) ||
        (event.timestamp !== undefined && !fresh(event.timestamp, time))) return null
    const text = event.content.trim()
    if (!text || text.length > 8192 || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(text)) return null
    const digest = createHash('sha256').update(appId + '\n' + messageId).digest('hex')
    try {
      mkdirSync(store, { recursive: true, mode: 0o700 })
      if (!lstatSync(store).isDirectory()) return null
      mkdirSync(dir, { recursive: true, mode: 0o700 })
      if (!lstatSync(dir).isDirectory()) return null
      if (time >= nextPrune) {
        prune(dir, time)
        nextPrune = time + minute
      }
      writeFileSync(join(dir, digest), String(time), { flag: 'wx', mode: 0o600, flush: true })
    } catch { return null }
    return { text, messageId }
  }
}
