import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { test } from 'node:test'
import { createEventGate } from '../feishu-events.mjs'

// Synthetic flattened ImMessageReceiveOutput, larksuite/cli v1.0.101.
function fixture(t) {
  const base = resolve(tmpdir())
  const store = mkdtempSync(join(base, 'autoloop-feishu-events-'))
  t.after(() => {
    assert.equal(dirname(store), base)
    assert.ok(basename(store).startsWith('autoloop-feishu-events-'))
    rmSync(store, { recursive: true, maxRetries: 3 })
  })
  let time = 1776409469273
  const options = {
    ownerId: 'ou_private_owner', appId: 'cli_private_app', tenantKey: 'private_tenant',
    store, now: () => time
  }
  const event = {
    type: 'im.message.receive_v1', event_id: 'private_delivery', timestamp: String(time),
    id: 'om_private_message', message_id: 'om_private_message', create_time: String(time - 286),
    chat_id: 'oc_private_chat', chat_type: 'p2p', sender_id: options.ownerId,
    sender_type: 'user', message_type: 'text', content: '  /任务 私密内容\n第二行  '
  }
  return {
    gate: createEventGate(options), options, event, dir: join(store, 'feishu-seen'),
    advance: ms => { time += ms }
  }
}

test('accepts flat CLI text once, including across listener overlap and restart, stores only digest and time', t => {
  const { gate, options, event, dir } = fixture(t)
  const second = createEventGate(options)
  assert.deepEqual(gate(event), { text: '/任务 私密内容\n第二行', messageId: event.message_id })
  assert.equal(gate(event), null)
  assert.equal(second({ ...event, event_id: 'another_delivery' }), null)
  assert.equal(createEventGate(options)({ ...event, content: '/任务 改写' }), null)
  const files = readdirSync(dir)
  assert.equal(files.length, 1)
  assert.match(files[0], /^[a-f0-9]{64}$/)
  assert.equal(readFileSync(join(dir, files[0]), 'utf8'), String(options.now()))
  assert.equal(gate({ ...event, id: 'om_new', message_id: 'om_new' }).messageId, 'om_new')
})

test('requires the bound app and sender, binds tenant and app metadata when present', t => {
  const { options, event, gate } = fixture(t)
  for (const override of [{ ownerId: '' }, { ownerId: 'user' }, { appId: undefined }, { appId: 'other' }]) {
    assert.throws(() => createEventGate({ ...options, ...override }), /绑定飞书应用/)
  }
  for (const extra of [
    { app_id: 'cli_other' }, { tenant_key: 'wrong' }, { app_id: null }, { tenant_key: '' },
    { sender_id: 'ou_someone_else' }, { sender_id: { open_id: options.ownerId } }
  ]) assert.equal(gate({ ...event, ...extra }), null)
  const withoutTenant = createEventGate({ ...options, tenantKey: undefined })
  assert.equal(withoutTenant({ ...event, tenant_key: options.tenantKey }), null)
  assert.equal(gate({ ...event, app_id: options.appId, tenant_key: options.tenantKey }).messageId, event.message_id)
})

test('refuses groups, bots, forwarded or non-text messages, edits, replies, aliases and malformed input', t => {
  const { gate, event, dir } = fixture(t)
  for (const value of [null, undefined, false, [], { event }, JSON.stringify(event)]) assert.equal(gate(value), null)
  for (const key of ['type', 'message_id', 'sender_id', 'sender_type', 'chat_type', 'chat_id', 'message_type', 'content', 'create_time']) {
    const copy = { ...event }
    delete copy[key]
    assert.equal(gate(copy), null, key)
  }
  for (const extra of [
    { type: 'card.action.trigger' }, { chat_type: 'group' }, { sender_type: 'bot' }, { sender_type: 'app' },
    { message_type: 'merge_forward' }, { message_type: 'interactive' }, { message_type: 'post' },
    { is_forward: true }, { forward_message_id: 'om_old' }, { mentions: [{ id: 'ou_someone' }] },
    { root_id: 'om_old' }, { reply_to: 'om_old' }, { thread_id: 'omt_old' }, { update_time: event.timestamp },
    { id: 'om_other' }, { id: '../id', message_id: '../id' }, { chat_id: 'other' },
    { content: { text: '任务' } }, { content: ' \n\t' }, { content: 'a\0b' }, { content: 'a'.repeat(8193) }
  ]) assert.equal(gate({ ...event, ...extra }), null, JSON.stringify(Object.keys(extra)))
  assert.equal(existsSync(dir), false)
})

test('rejects stale messages despite fresh delivery and prunes only old replay markers', t => {
  const { gate, options, event, dir, advance } = fixture(t)
  const now = options.now()
  for (const value of [String(now - 300001), String(now + 30001), String(now / 1000), now, '0', null]) {
    assert.equal(gate({ ...event, create_time: value }), null)
    assert.equal(gate({ ...event, timestamp: value }), null)
  }
  assert.ok(gate(event))
  const marker = join(dir, readdirSync(dir)[0])
  const keep = join(dir, 'unrelated.txt')
  writeFileSync(keep, String(now))
  advance(601000)
  assert.equal(gate({ ...event, timestamp: String(options.now()) }), null)
  assert.ok(gate({
    ...event, id: 'om_next', message_id: 'om_next',
    timestamp: String(options.now()), create_time: String(options.now())
  }))
  assert.equal(existsSync(marker), false)
  assert.equal(existsSync(keep), true)
  assert.equal(gate(event), null)
})

test('does not authorize a message when durable deduplication is unavailable', t => {
  const { event, gate, dir } = fixture(t)
  writeFileSync(dir, 'unrelated')
  assert.equal(gate(event), null)
  assert.equal(readFileSync(dir, 'utf8'), 'unrelated')
})
