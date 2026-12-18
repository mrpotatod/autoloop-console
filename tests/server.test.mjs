import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmdirSync, unlinkSync } from 'node:fs'
import { request } from 'node:http'
import { createServer as reserve } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createServer, launchURL, browserTargets } from '../server.mjs'

test('the desktop launcher passes a complete grant to a visible Edge app or the default handler', () => {
  const url='http://127.0.0.1:3351/#'+'1'.repeat(64)+'.'+'2'.repeat(64)
  const env={'ProgramFiles(x86)':'C:\\Program Files (x86)',SystemRoot:'C:\\Windows'}
  const edge='C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
  const targets=browserTargets(url,env,p=>p===edge)
  assert.deepEqual(targets[0],{name:'edge',file:edge,args:['--app='+url]})
  assert.deepEqual(targets[1].args,['url.dll,FileProtocolHandler',url])
  assert.deepEqual(browserTargets(url,env,()=>false),[targets[1]])
})

// The server checks its exact origin, including the port. Allocate one on loopback
// without using the production port or reading the local Autoloop credentials.
async function fixture(t, { persist = false } = {}) {
  const host = '127.0.0.1'
  const socket = reserve().listen(0, host)
  await once(socket, 'listening')
  const { port } = socket.address()
  const base = 'http://' + host + ':' + port
  let secret = randomBytes(32).toString('base64url')
  const folder = persist ? mkdtempSync(join(tmpdir(), 'autoloop-session-')) : null
  const sessionFile = persist ? join(folder, 'sessions.json') : null
  const calls = []
  const bridge = async (op, data) => {
    calls.push({ op, data })
    if (op === 'fail') throw new Error('Redact ' + secret)
    return { online: true }
  }
  let server
  async function close() {
    if (!server?.listening) return
    const closed = once(server, 'close')
    server.close()
    server.closeAllConnections()
    await closed
  }
  async function restart({rotate = false} = {}) {
    await close()
    if (rotate) secret = randomBytes(32).toString('base64url')
    server = createServer(bridge, secret, base, sessionFile, () => secret)
    server.listen(port, host)
    await once(server, 'listening')
  }
  function sessionIndex() {
    assert.deepEqual(readdirSync(folder), ['sessions.json'])
    const raw = readFileSync(sessionFile, 'utf8')
    assert.ok(!raw.includes(secret))
    return JSON.parse(raw)
  }
  const released = once(socket, 'close')
  socket.close()
  await released
  t.after(async () => {
    await close()
    if (sessionFile && existsSync(sessionFile)) unlinkSync(sessionFile)
    if (folder) rmdirSync(folder)
  })
  await restart()

  const send = async (path, headers, body) => {
    const method = body === undefined ? 'GET' : 'POST'
    const req = request({ host, port, path, headers, method, agent: false, signal: AbortSignal.timeout(4000) })
    const response = once(req, 'response')
    req.end(body === undefined ? undefined : JSON.stringify(body))
    const [res] = await response
    const raw = await res.setEncoding('utf8').toArray()
    assert.equal(res.headers['cache-control'], 'no-store')
    assert.equal(res.headers['access-control-allow-origin'], undefined)
    assert.equal(res.headers['referrer-policy'], 'no-referrer')
    assert.match(res.headers['content-security-policy'], /frame-ancestors 'none'/)
    assert.ok(!raw.join('').includes(secret))
    return { status: res.statusCode, value: JSON.parse(raw.join('')) }
  }
  const post = (op, body = {}, token, more = {}) => send('/api/' + op, {
    'content-type': 'application/json', 'x-autoloop': '1', origin: base,
    ...(token && { authorization: 'Bearer ' + token }), ...more
  }, body)
  const grant = async () => {
    const url = new URL(await launchURL(secret, base))
    assert.equal(url.origin, base)
    assert.equal(url.search, '')
    assert.equal(url.pathname, '/')
    assert.ok(!url.href.includes(secret))
    const [nonce, proof] = url.hash.slice(1).split('.')
    return { nonce, proof }
  }
  const rotateOwner = () => {secret = randomBytes(32).toString('base64url')}
  return { base, calls, send, post, grant, restart, sessionIndex, rotateOwner }
}

test('owner rotation revokes browser sessions and grants even before restarting', async t => {
  const { calls, grant, post, sessionIndex, rotateOwner } = await fixture(t, { persist:true })
  const { token } = (await post('unlock', await grant())).value
  const unused = await grant()
  rotateOwner()
  assert.equal((await post('submit', {}, token)).status, 403)
  assert.deepEqual(sessionIndex(), [])
  assert.equal((await post('unlock', unused)).status, 403)
  assert.deepEqual(calls, [])
  const fresh = (await post('unlock', await grant())).value.token
  assert.equal((await post('state', {}, fresh)).status, 200)
})

test('a restarted console restores hashed sessions but never persists an unused launch grant', async t => {
  const { calls, grant, post, restart, sessionIndex } = await fixture(t, { persist:true })
  const { token } = (await post('unlock', await grant())).value
  const unused = await grant()
  const index = sessionIndex()
  assert.equal(index.length,1)
  assert.equal(index[0].length,2)
  assert.match(index[0][0],/^[0-9a-f]{64}$/)
  assert.ok(Number.isSafeInteger(index[0][1]))
  for (const privateValue of [token, unused.nonce, unused.proof]) {
    assert.ok(!JSON.stringify(index).includes(privateValue))
  }
  await restart()
  assert.equal((await post('unlock', unused)).status,403)
  assert.equal((await post('state', {}, token)).status,200)
  assert.deepEqual(sessionIndex(),index)
  await restart({rotate:true})
  assert.equal((await post('state', {}, token)).status,403)
  assert.deepEqual(calls,[{op:'state', data:{}}])
})

test('logout invalidates only its own session immediately and across restarts', async t => {
  const { calls, grant, post, restart, sessionIndex } = await fixture(t, { persist:true })
  const login = async () => (await post('unlock', await grant())).value.token
  const a = await login(), b = await login()
  assert.notEqual(a,b)
  assert.equal(sessionIndex().length,2)
  await restart()
  assert.equal((await post('logout')).status,403)
  assert.equal((await post('logout',{},a,{origin:'null'})).status,403)
  assert.deepEqual(await post('logout',{},a),{status:200,value:{ok:true}})
  assert.equal((await post('state',{},a)).status,403)
  assert.equal((await post('logout',{},a)).status,403)
  assert.equal(sessionIndex().length,1)
  await restart()
  assert.equal((await post('submit',{},a)).status,403)
  assert.equal((await post('state',{},b)).status,200)
  assert.equal((await post('logout',{},b)).status,200)
  assert.deepEqual(sessionIndex(),[])
  await restart()
  assert.equal((await post('state',{},b)).status,403)
  assert.deepEqual(calls,[{op:'state',data:{}}])
})

test('restoring and using a session does not extend its original expiry', async t => {
  const { grant, post, restart, sessionIndex } = await fixture(t, { persist:true })
  const { token } = (await post('unlock',await grant())).value
  const expires = sessionIndex()[0][1]
  let now = expires - 1
  t.mock.method(Date,'now',()=>now)
  await restart()
  assert.equal((await post('state',{},token)).status,200)
  assert.equal(sessionIndex()[0][1],expires)
  now = expires
  assert.equal((await post('state',{},token)).status,403)
  await restart()
  assert.equal((await post('state',{},token)).status,403)
})

test('only a single signed browser launch is accepted, and a server proof cannot unlock the UI', async t => {
  const { base, calls, send, post, grant } = await fixture(t)
  await assert.rejects(launchURL('unrelated test key', base))
  assert.equal((await send('/challenge', {})).status, 403)
  const challenge = await send('/challenge', { 'x-autoloop-launch': '1' })
  assert.equal(challenge.status, 200)
  assert.equal((await post('unlock', challenge.value)).status, 403)
  const link = await grant()
  const attempts = await Promise.all([post('unlock', link), post('unlock', link)])
  assert.deepEqual(attempts.map(r => r.status).sort(), [200, 403])
  const { token } = attempts.find(r => r.status === 200).value
  assert.match(token, /^[a-f0-9]{64}$/)
  assert.equal((await post('state', {}, link.proof)).status, 403)
  assert.deepEqual(await post('state', {}, token), { status: 200, value: { online: true } })
  assert.deepEqual(calls, [{ op: 'state', data: {} }])
  assert.equal((await post('fail', {}, token)).status, 400)
})

test('no session, fake session or separate console instance can dispatch work', async t => {
  const { post, calls } = await fixture(t)
  const other = await fixture(t)
  const link = await other.grant()
  assert.equal((await post('unlock', link)).status, 403)
  const { token } = (await other.post('unlock', link)).value
  assert.ok(token)
  assert.equal((await post('submit', {}, token)).status, 403)
  assert.equal((await post('submit')).status, 403)
  assert.equal((await post('submit', {}, '0'.repeat(64))).status, 403)
  assert.equal(calls.length, 0)
})

test('a valid token cannot override browser boundaries or request limits', async t => {
  const { base, calls, post, grant } = await fixture(t)
  const { token } = (await post('unlock', await grant())).value
  assert.ok(token)
  for (const headers of [
    { origin: 'https://other.invalid' }, { origin: 'null' }, { origin: '' },
    { host: 'other.invalid:' + new URL(base).port },
    { 'content-type': 'text/plain' }, { 'x-autoloop': '' },
    { authorization: 'Custom ' + token }, { authorization: 'Bearer  ' + token }
  ]) assert.equal((await post('submit', {}, token, headers)).status, 403)
  assert.equal((await post('submit', [], token)).status, 403)
  assert.equal((await post('submit', { prompt: 'x'.repeat(100001) }, token)).status, 413)
  assert.deepEqual(calls, [])
})

test('unused launch grants and active sessions expire', async t => {
  const { calls, post, grant } = await fixture(t)
  const { token } = (await post('unlock', await grant())).value
  const unused = await grant()
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  now += 2 * 60000
  assert.equal((await post('unlock', unused)).status, 403)
  assert.equal((await post('state', {}, token)).status, 200)
  now += 13 * 3600000
  assert.equal((await post('state', {}, token)).status, 403)
  assert.equal(calls.length, 1)
})
