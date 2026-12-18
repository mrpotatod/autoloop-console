import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'
import { diagnose, standardLayout } from '../doctor.mjs'

// Synthetic app metadata and a disposable loopback responder. Never contact a
// user's hub or execute an installed plugin, including for the CLI checks.
async function setup(t) {
  const base = resolve(tmpdir())
  const profile = mkdtempSync(join(base, 'autoloop-doctor-test-'))
  const root = join(profile, '.agent-autoloop')
  const requests = []
  const owner = 'owner-never-print'
  const state = {
    agents: [{ id: 'custom-codex', name: 'private-label', use: 'codex', worker: 'local', online: true }],
    runs: [{ summary: 'private-summary' }], cards: [{ text: 'private-card' }],
    lines: [], channels: [], timers: [], recentCards: [], spending: { today: {}, week: {} }, totals: {}
  }
  const response = { status: 200, state }
  const server = createServer((req, res) => {
    requests.push([req.method, req.url, req.headers.authorization === 'Bearer ' + owner])
    if (response.status === 0) return
    res.writeHead(response.status, { 'Content-Type': 'application/json', Location: '/forbidden' })
    res.end(JSON.stringify(response.status === 200 ? response.state : { error: 'private-error' }))
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    const finished = once(server, 'close')
    server.close()
    server.closeAllConnections()
    await finished
    assert.equal(dirname(profile), base)
    assert.ok(basename(profile).startsWith('autoloop-doctor-test-'))
    rmSync(profile, { recursive: true, maxRetries: 3 })
  })
  const put = (file, value) => {
    const target = join(root, file)
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, typeof value === 'string' ? value : '\uFEFF' + JSON.stringify(value))
  }
  const listen = '127.0.0.1:' + server.address().port
  const config = { owner, worker: { name: 'local', key: 'worker-never-print' }, hub: { listen }, url: 'http://' + listen }
  const rules = {
    sources: { local: { name: '本机' } },
    agents: { 'custom-codex': { name: 'private-label', use: 'codex', worker: 'local' } },
    rules: []
  }
  put('config.json', config)
  put('rules.json', rules)
  put('app/package.json', { name: 'agent-autoloop' })
  put('app/.git/HEAD', 'a'.repeat(40))
  put('app/.git/packed-refs', 'a'.repeat(40) + ' refs/tags/v1.13.4\n')
  // The preflight inspects capabilities without executing code from the selected directory.
  for (const file of ['bin/agent-autoloop.ts', 'plugins/codex/agent.ts', 'cli/why.ts', 'protocol/rules.ts', 'kernel/cron.ts']) {
    put('app/' + file, 'throw Error("unexpected execution")\n// parseRules formatWhy parseCron nextRun describeCron')
  }
  return { root, config, rules, requests, response, put }
}

test('standard layout accepts equivalent paths and rejects overrides of either location', () => {
  const root = resolve('fixture', '.agent-autoloop')
  const rules = join(root, 'rules.json')
  assert.equal(standardLayout(root, {}), true)
  assert.equal(standardLayout(root, {
    AGENT_AUTOLOOP_HOME: relative(process.cwd(), root),
    AGENT_AUTOLOOP_RULES: root + '/obsolete/../rules.json'
  }), true)
  assert.equal(standardLayout(root, { AGENT_AUTOLOOP_HOME: root + '-other' }), false)
  assert.equal(standardLayout(root, { AGENT_AUTOLOOP_RULES: rules + '.old' }), false)
  assert.equal(standardLayout(root, { AGENT_AUTOLOOP_RULES: '' }), false)
  assert.equal(standardLayout(root, {
    AGENT_AUTOLOOP_HOME: root.toUpperCase(), AGENT_AUTOLOOP_RULES: rules.toUpperCase()
  }), process.platform === 'win32')
})

test('default install rejects a redirected rules file before contacting the hub', async t => {
  const { root, requests } = await setup(t)
  const cli = join(import.meta.dirname, '..', 'doctor.mjs')
  const env = {
    ...process.env, HOME: dirname(root), USERPROFILE: dirname(root),
    AGENT_AUTOLOOP_HOME: root, AGENT_AUTOLOOP_RULES: join(root, 'private-location.json')
  }
  const run = () => promisify(execFile)(process.execPath, [cli, '--json'], { env, windowsHide: true })
  await assert.rejects(run(), e => {
    assert.equal(e.code, 1)
    const result = JSON.parse(e.stdout)
    assert.equal(result.ok, false)
    assert.equal(result.checks.at(-1).id, 'home')
    assert.match(result.checks.at(-1).fix, /AGENT_AUTOLOOP_RULES/)
    assert.doesNotMatch(e.stdout + e.stderr, /private-|never-print/)
    return true
  })
  assert.deepEqual(requests, [])
  env.AGENT_AUTOLOOP_RULES = join(root, 'rules.json')
  assert.equal(JSON.parse((await run()).stdout).ok, true)
  assert.deepEqual(requests, [['GET', '/v1/state', true]])
})

test('preflight uses local Codex aliases and release tags without displaying sensitive information', async t => {
  const { root, put, requests } = await setup(t)
  const original = readFileSync(join(root, 'config.json'))
  const result = await diagnose({ root })
  assert.equal(result.ok, true)
  assert.equal(result.version, 'v1.13.4')
  assert.equal(result.checks.at(-1).status, 'ok')
  assert.doesNotMatch(JSON.stringify(result), /private-|never-print/)
  assert.deepEqual(requests, [['GET', '/v1/state', true]])
  put('app/.git/HEAD', 'b'.repeat(40))
  put('app/.git/refs/tags/v1.13.5', 'b'.repeat(40))
  const cli = join(import.meta.dirname, '..', 'doctor.mjs')
  const options = { env: { ...process.env, AGENT_AUTOLOOP_HOME: root }, windowsHide: true }
  const { stdout } = await promisify(execFile)(process.execPath, [cli, '--json'], options)
  assert.doesNotMatch(stdout, /private-|never-print/)
  assert.equal(JSON.parse(stdout).version, 'v1.13.5')
  assert.deepEqual(readFileSync(join(root, 'config.json')), original)
  put('app/cli/why.ts', '')
  await assert.rejects(promisify(execFile)(process.execPath, [cli], options), e =>
    e.code === 1 && e.stdout.includes('官方程序') && !/private-|never-print/.test(e.stdout + e.stderr))
})

test('reject nonlocal URLs, inconsistent ports and bad local rules before sending credentials', async t => {
  const { root, config, rules, requests, put } = await setup(t)
  for (const url of ['https://example.invalid', config.url + '@example.invalid', config.url + '/extra', 'http://127.0.0.1:65536']) {
    put('config.json', { ...config, url })
    assert.equal((await diagnose({ root })).ok, false)
  }
  put('config.json', { ...config, hub: { listen: '0.0.0.0:3350' } })
  assert.equal((await diagnose({ root })).ok, false)
  put('config.json', config)
  put('rules.json', { ...rules, agents: { codex: { use: 'codex', name: 'test', worker: 'remote' } } })
  assert.equal((await diagnose({ root })).ok, false)
  put('rules.json', '{ "private-summary": ')
  const failed = await diagnose({ root })
  assert.equal(failed.ok, false)
  assert.doesNotMatch(JSON.stringify(failed), /private-/)
  assert.deepEqual(requests, [])
})

test('reject redirects and authorization failures, distinguish stale state, offline workers and timeouts', async t => {
  const { root, requests, response } = await setup(t)
  for (const status of [302, 401, 403, 500]) {
    response.status = status
    const failed = await diagnose({ root })
    assert.equal(failed.ok, false)
    assert.doesNotMatch(JSON.stringify(failed), /private-|never-print/)
  }
  assert.equal(requests.length, 4)
  assert.ok(requests.every(([, url]) => url === '/v1/state'))
  response.status = 200
  response.state.agents[0].online = false
  const offline = await diagnose({ root })
  assert.equal(offline.ok, true)
  assert.equal(offline.checks.at(-1).status, 'warn')
  response.state.agents[0].worker = 'wrong-machine'
  assert.equal((await diagnose({ root })).ok, false)
  response.status = 0
  const timeout = await diagnose({ root, timeoutMs: 100 })
  assert.equal(timeout.ok, true)
  assert.equal(timeout.checks.at(-1).status, 'warn')
})
