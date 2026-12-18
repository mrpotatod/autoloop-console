import assert from 'node:assert/strict'
import test from 'node:test'
import { poller } from '../web/reconnect.js'

// Every tick is driven manually. No browser, wall-clock sleeps or network calls.
function fixture() {
  let nextId = 0
  const timers = new Map()
  const state = { allowed:true, hidden:false, calls:0, result:()=>true }
  const clock = {
    setTimeout(fn, delay) {
      timers.set(++nextId, { fn, delay })
      return nextId
    },
    clearTimeout(id) { timers.delete(id) }
  }
  const client = poller({
    allowed: () => state.allowed,
    hidden: () => state.hidden,
    poll: () => { state.calls++; return state.result() },
    clock
  })
  function expect(ms) {
    assert.deepEqual([...timers.values()].map(v=>v.delay),ms === null ? [] : [ms])
  }
  function tick(ms) {
    expect(ms)
    const [id, timer] = timers.entries().next().value
    timers.delete(id)
    return timer.fn()
  }
  return {client, state, expect, tick}
}

test('failure retries back off to 30 seconds and reset after success', async () => {
  const {client, state, expect, tick} = fixture()
  client.start()
  state.result = () => {
    if (state.calls % 2) throw Error('offline')
    return false
  }
  for (const ms of [5000,1500,3000,6000,12000,24000,30000,30000]) await tick(ms)
  state.result = () => true
  await tick(30000)
  state.result = async () => { throw Error('no response') }
  await tick(5000)
  expect(1500)
})

test('online tabs slow down when hidden, and focus or online events promptly wake one refresh', async () => {
  const {client, state, expect, tick} = fixture()
  client.start()
  await tick(5000)
  state.hidden = true
  await tick(5000)
  await tick(25000)
  expect(25000)
  state.hidden = false
  client.wake()
  client.wake()
  client.wake()
  await tick(20)
  expect(5000)
  assert.equal(state.calls,4)
  state.result = () => false
  await tick(5000)
  await tick(1500)
  client.wake()
  state.result = () => true
  await tick(20)
  expect(5000)
})

test('busy skips retry soon without consuming or resetting the failure counter', async () => {
  const {client, state, expect, tick} = fixture()
  client.start()
  state.result = () => false
  await tick(5000)
  state.result = () => null
  await tick(1500)
  await tick(1200)
  state.result = () => false
  await tick(1200)
  expect(3000)
})

test('wake events never overlap outstanding polls, and stopping suppresses future scheduling', async () => {
  const {client, state, expect, tick} = fixture()
  const request = Promise.withResolvers()
  state.result = () => request.promise
  client.start()
  const pending = tick(5000)
  client.wake()
  await tick(20)
  assert.equal(state.calls,1)
  expect(null)
  client.stop()
  request.resolve(true)
  await pending
  client.wake()
  expect(null)
})

test('revoked access prevents any further polling, even if revocation occurs mid-request', async () => {
  const {client, state, expect, tick} = fixture()
  client.start()
  state.allowed = false
  await tick(5000)
  expect(null)
  assert.equal(state.calls,0)
  state.allowed = true
  client.wake()
  state.result = () => { state.allowed = false; return false }
  await tick(20)
  expect(null)
  client.wake()
  expect(null)
  assert.equal(state.calls,1)
})
