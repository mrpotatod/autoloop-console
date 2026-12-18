import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createRules, resolveLocalCodex } from '../rules.mjs'

// The real parser is pure. Everything else runs against a private temp folder and a stub hub.
function fixture(t) {
  const home = realpathSync.native(mkdtempSync(join(tmpdir(), 'autoloop-rules-')))
  const file = join(home, 'rules.json')
  const backup = join(home, 'rules.console.bak')
  const config = join(home, 'config.json')
  t.after(() => {
    for (const f of [file, backup, config]) if (existsSync(f)) unlinkSync(f)
    rmdirSync(home)
  })
  const original = {
    sources: { local: { name: '本机' } },
    agents: { codex: { name: 'Codex', worker: 'test-host', use: 'codex', access: 'full' } },
    rules: [{ name: '已存在', when: { source: 'local', types: ['try.*'] }, cwd: home, to: 'codex', prompt: '原任务' }]
  }
  const raw = '\uFEFF' + JSON.stringify(original)
  writeFileSync(file, raw)
  writeFileSync(config, '\uFEFF' + JSON.stringify({ worker: { name: 'test-host', key: 'fake-key' } }))
  const read = () => JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
  const hub = { runs: [], cards: [], timers: [] }
  const services = {
    home,
    app: process.env.AUTOLOOP_TEST_APP || join(homedir(), '.agent-autoloop', 'app'),
    models: () => [{ id: 'model-a', efforts: ['medium'] }],
    state: async () => {
      const data = read()
      return {
        agents: Object.entries(data.agents).map(([id, agent]) => ({ id, ...agent })),
        ...hub, lines: data.rules.map(({ name, to, tags }) => ({ name, agent: to, tags }))
      }
    },
    run: async name => {
      const id = hub.runs.length + 1
      hub.runs.push({ id, rule: name, state: 'queued' })
      return { run: id }
    }
  }
  const task = { id: randomUUID(), title: '简报', prompt: '查看变更\n不要写文件', cwd: home, access: 'read', model: 'model-a', effort: 'medium' }
  return { api: createRules(services), config, file, backup, hub, original, raw, read, services, task }
}

test('local Codex detection uses the configured worker, not the first alias or an online remote', () => {
  const config = { worker: { name: 'local-pc', key: 'secret' }, owner: 'sensitive' }
  const local = { use: 'codex', worker: 'local-pc' }
  const rules = { agents: {
    codex: { use: 'codex', worker: 'other-pc' },
    helper: { use: 'command', worker: 'local-pc' },
    'z-user': local, 'a-user': local
  } }
  assert.deepEqual(resolveLocalCodex(config, rules), { id: 'a-user', worker: 'local-pc' })
  rules.agents.codex = local
  assert.deepEqual(resolveLocalCodex(config, rules), { id: 'codex', worker: 'local-pc' })
})

test('custom local alias supports manual and scheduled work without copying its program or fallback', async t => {
  const { api, original, file, task, read, hub } = fixture(t)
  original.agents.codex.worker = 'remote'
  original.agents['my-codex'] = {
    name: '编码', worker: 'test-host', use: 'codex', access: 'full', program: 'ignore-me.exe', fallback: 'codex'
  }
  writeFileSync(file, JSON.stringify(original))
  await api.submit(task)
  await api.submit({ ...task, id: randomUUID(), cron: '0 9 * * 1-5' })
  const saved = read()
  assert.equal(hub.runs.length, 1)
  assert.deepEqual(saved.agents['my-codex'], original.agents['my-codex'])
  assert.deepEqual(saved.agents.codex, original.agents.codex)
  for (const rule of saved.rules.slice(1)) {
    const agent = saved.agents[rule.to]
    assert.equal(agent.worker, 'test-host')
    assert.equal(agent.use, 'codex')
    assert.equal(agent.access, 'read')
    assert.equal(agent.program, undefined)
    assert.equal(agent.fallback, undefined)
  }
  delete saved.agents['my-codex']
  writeFileSync(file, JSON.stringify(saved))
  await assert.rejects(api.submit({ ...task, id: randomUUID() }), /未找到本机 Codex/)
})

test('missing, ambiguous, invalid or remote-only worker configuration never dispatches', async t => {
  const { config, file, api, task, read, backup, hub } = fixture(t)
  const draft = read()
  draft.agents.other = { use: 'codex', worker: 'remote', name: '其他电脑' }
  const raw = JSON.stringify(draft)
  writeFileSync(file, raw)
  for (const fields of [{}, { worker: {} }, { worker: { name: 'bad id' } }]) {
    writeFileSync(config, JSON.stringify(fields))
    await assert.rejects(api.submit(task), /多个 Codex 执行端.*worker\.name/)
  }
  writeFileSync(config, JSON.stringify({ worker: { name: 'third-pc' } }))
  await assert.rejects(api.submit(task), /rules\.json.*third-pc/)
  writeFileSync(config, '{"owner":"fake-key"')
  await assert.rejects(api.submit(task), err => err.status === 409 && !err.message.includes('fake-key'))
  unlinkSync(config)
  await assert.rejects(api.submit(task), /config\.json/)
  assert.equal(hub.runs.length, 0)
  assert.equal(readFileSync(file, 'utf8'), raw)
  assert.equal(existsSync(backup), false)
})

test('stale hub identity and concurrent local worker changes stop submission before writing', async t => {
  const { api, file, config, original, task, services, backup, hub } = fixture(t)
  hub.agents = [{ id: 'codex', use: 'codex', worker: 'different' }]
  await assert.rejects(api.submit(task), /不一致/)
  delete hub.agents
  original.agents.alternative = { name: '另一台', worker: 'other', use: 'codex' }
  const raw = JSON.stringify(original)
  writeFileSync(file, raw)
  const changing = createRules({ ...services, state: async () => {
    writeFileSync(config, JSON.stringify({ worker: { name: 'other' } }))
    return services.state()
  } })
  await assert.rejects(changing.submit(task), /本机执行端已变更/)
  assert.equal(hub.runs.length, 0)
  assert.equal(readFileSync(file, 'utf8'), raw)
  assert.equal(existsSync(backup), false)
})

test('a mismatched reloaded agent never receives the manual run request', async t => {
  const { task, services, hub } = fixture(t)
  const api = createRules({ ...services, state: async () => {
    const snapshot = await services.state()
    const generated = snapshot.agents.find(a => a.id.startsWith('console-'))
    if (generated) generated.worker = 'other-machine'
    return snapshot
  } })
  await assert.rejects(api.submit(task), /与本机不一致/)
  assert.equal(hub.runs.length, 0)
})

test('manual task waits for reload and deduplicates simultaneous and later requests', async t => {
  const { task, raw, backup, read, original, hub, services } = fixture(t)
  let cycles = 0
  const api = createRules({
    ...services,
    state: async () => {
      const active = await services.state()
      if (++cycles === 2) active.lines.length = 1
      return active
    },
    run: async name => {
      assert.ok(cycles >= 3)
      return services.run(name)
    }
  })
  const [a, b] = await Promise.all([api.submit(task), api.submit(task)])
  assert.deepEqual(a, b)
  assert.equal(a.run, 1)
  assert.deepEqual(await createRules(services).submit(task), a)
  assert.equal(hub.runs.length, 1)
  await assert.rejects(api.submit({ ...task, prompt: '不同任务' }), { status: 409 })
  assert.equal(readFileSync(backup, 'utf8'), raw)
  const config = read()
  assert.deepEqual(config.agents.codex, original.agents.codex)
  assert.deepEqual(config.sources, original.sources)
  assert.deepEqual(config.rules[0], original.rules[0])
  assert.equal(config.rules.length, 2)
  assert.deepEqual(config.rules[1].when, { source: 'local', types: ['console.' + task.id] })
  assert.equal(config.agents[config.rules[1].to].access, 'read')
  const { id, ...details } = task
  assert.deepEqual(api.list(), [{ ...details, name: a.name, cron: '', kind: 'once' }])
})

test('scheduled tasks do not run immediately and safely share an agent', async t => {
  const { task, api, hub, read, original } = fixture(t)
  const recurring = { ...task, title: '', cron: '15 9 * * 1-5', access: 'edit', model: '', effort: '' }
  const first = await api.submit(recurring)
  assert.equal(first.title, '查看变更')
  assert.deepEqual(await api.submit(recurring), first)
  const other = await api.submit({ ...recurring, id: randomUUID() })
  assert.equal(hub.runs.length, 0)
  assert.equal(api.list()[0].kind, 'schedule')
  const config = read()
  assert.equal(config.rules[1].when.cron, recurring.cron)
  const target = config.rules[1].to
  assert.equal(config.rules[2].to, target)
  assert.equal(config.agents[target].model, undefined)
  assert.equal(config.agents[target].effort, undefined)
  await api.remove(first.name)
  assert.ok(read().agents[target])
  await api.remove(other.name)
  assert.deepEqual(read(), original)
})

test('remove refuses existing rules and tasks still in use', async t => {
  const { api, task, hub, read, original } = fixture(t)
  await assert.rejects(api.remove('已存在'), { status: 409 })
  const { name } = await api.submit(task)
  for (const state of ['queued', 'claimed', 'unknown']) {
    hub.runs[0].state = state
    await assert.rejects(api.remove(name), { status: 409 })
  }
  hub.runs[0].state = 'done'
  for (const collection of [hub.cards, hub.timers]) {
    collection.push({ rule: name })
    await assert.rejects(api.remove(name), { status: 409 })
    collection.length = 0
  }
  await api.remove(name)
  assert.deepEqual(read(), original)
  await assert.rejects(api.submit(task), { status: 409 })
  assert.equal(hub.runs.length, 1)
})

test('removing a rule preserves its agent if referenced by an external rule', async t => {
  const { task, api, file, read } = fixture(t)
  const { name } = await api.submit({ ...task, cron: '0 8 * * *' })
  const config = read()
  const agent = config.rules[1].to
  config.rules[0].to = agent
  writeFileSync(file, JSON.stringify(config))
  await api.remove(name)
  assert.deepEqual(read().agents[agent], config.agents[agent])
  assert.deepEqual(read().rules, [config.rules[0]])
})

test('invalid inputs never modify the original or launch a command', async t => {
  const { task, api, file, backup, raw, hub } = fixture(t)
  for (const patch of [
    { id: 'malformed' }, { model: 'unknown' }, { effort: 'unknown' }, { cwd: file },
    { cwd: '\\\\server\\private' }, { cwd: '..\\work' }, { cwd: 'D:relative' }, { access: 'full' },
    { prompt: ' ' }, { prompt: 'a'.repeat(12001) }, { cron: '0 0 * *' }, { cron: '0 0 31 2 *' }
  ]) {
    await assert.rejects(api.submit({ ...task, ...patch }), { status: 400 })
  }
  assert.equal(readFileSync(file, 'utf8'), raw)
  assert.ok(!existsSync(backup))
  assert.equal(hub.runs.length, 0)
})

test('fail closed on concurrent edits, edited managed rules and offline hub', async t => {
  const { task, api, file, backup, raw, read, services } = fixture(t)
  const offline = createRules({ ...services, state: async () => { throw Error('offline') } })
  await assert.rejects(offline.submit(task), { status: 503 })
  assert.equal(readFileSync(file, 'utf8'), raw)
  const concurrent = createRules({
    ...services,
    state: async () => {
      writeFileSync(file, raw + '\n')
      return services.state()
    }
  })
  await assert.rejects(concurrent.submit(task), { status: 409 })
  assert.equal(readFileSync(file, 'utf8'), raw + '\n')
  assert.ok(!existsSync(backup))
  const { name } = await api.submit({ ...task, cron: '12 13 * * *' })
  const data = read()
  data.rules[1].prompt = '手工修改的内容'
  writeFileSync(file, JSON.stringify(data))
  assert.equal(api.list().length, 0)
  await assert.rejects(api.remove(name), { status: 409 })
  assert.deepEqual(read(), data)
})

test('unknown response after enqueue never triggers automatic retries', async t => {
  const { task, services } = fixture(t)
  let invoked = 0
  const api = createRules({ ...services, run: async () => { invoked++; throw Error('lost reply') } })
  await assert.rejects(api.submit(task), { status: 503 })
  await assert.rejects(api.submit(task), { status: 409 })
  assert.equal(invoked, 1)
})
