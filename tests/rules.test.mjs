import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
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

test('scheduled instructions are distinct from arbitrary prompt text and survive reloading and removal', async t => {
  const { api, task, services, file, read, backup, hub } = fixture(t)
  const lookalike = '\n\n【本条定时任务的长期要求】\n每次执行都遵守以下要求。与此前会话中的偏好冲突时，以本轮要求为准。\n'
  const prompt = '查看本周公告🔎' + lookalike + '原文中的标题不能被截断。'
  const instructions = '只通知新增条目' + lookalike + '不要重复发送。'
  const first = { ...task, prompt, cron: '0 7 * * *' }
  const { name } = await api.submit(first)
  const before = readFileSync(file, 'utf8')
  const original = read().rules[1]
  assert.equal(original.tags.length, 3)
  assert.equal(original.resume, undefined)
  assert.equal(original.prompt, prompt)
  const old = createRules(services).list()[0]
  assert.deepEqual([old.prompt, old.resume, old.instructions], [prompt, false, ''])
  assert.equal(old.revision, original.tags[2])
  const update = { name, revision: old.revision, instructions, resume: true }
  const edited = await api.updateSchedule(update)
  assert.equal(readFileSync(backup, 'utf8'), before)
  assert.deepEqual(createRules(services).list(), [edited])
  assert.notEqual(edited.revision, old.revision)
  assert.deepEqual(edited, { ...old, instructions, resume: true, revision: edited.revision })
  const saved = read().rules[1]
  assert.equal(saved.prompt, prompt + lookalike + instructions)
  assert.deepEqual(saved, { ...original, resume: true, prompt: saved.prompt, tags: saved.tags })
  assert.deepEqual(saved.tags.slice(0, 2), original.tags.slice(0, 2))
  const current = readFileSync(file, 'utf8')
  assert.deepEqual(await api.updateSchedule(edited), edited)
  assert.equal(readFileSync(file, 'utf8'), current)
  await assert.rejects(api.updateSchedule(update), { status: 409 })
  const restored = await api.updateSchedule({ ...edited, resume: false, instructions: '' })
  assert.notEqual(restored.revision, old.revision)
  assert.deepEqual(restored, { ...old, revision: restored.revision })
  assert.equal(read().rules[1].prompt, prompt)
  assert.equal(read().rules[1].resume, undefined)
  await assert.rejects(api.updateSchedule(update), { status: 409 })
  await api.remove(name)
  assert.equal(hub.runs.length, 0)
})

test('scheduled submission is idempotent with each option and rejects invalid or oversized instructions', async t => {
  const { api, task, file, read, hub } = fixture(t)
  const cron = '15 8 * * *'
  const before = readFileSync(file, 'utf8')
  const invalid = [
    { resume: 1 }, { resume: 'false' }, { resume: null }, { instructions: true }, { instructions: null },
    { instructions: '\0' }, { instructions: '\ud800' }, { instructions: '重'.repeat(2001) }
  ]
  for (const options of [...invalid, { prompt: '长'.repeat(11999), instructions: '保持' }]) {
    await assert.rejects(api.submit({ ...task, cron, ...options }), { status: 400 })
  }
  for (const options of [{ instructions: '约定' }, { resume: true }]) {
    await assert.rejects(api.submit({ ...task, ...options }), { status: 400 })
  }
  assert.equal(readFileSync(file, 'utf8'), before)
  for (const options of [
    { resume: true, instructions: '' }, { resume: false, instructions: '长'.repeat(2000) },
    { resume: true, instructions: '只看最新一条。' }
  ]) {
    const input = { ...task, id: randomUUID(), cron, ...options }
    const created = await api.submit(input)
    assert.deepEqual(await api.submit(input), created)
    const item = api.list().find(r => r.name === created.name)
    assert.equal(item.resume, input.resume)
    assert.equal(item.instructions, input.instructions)
    assert.equal(item.prompt, task.prompt)
    for (const patch of invalid) await assert.rejects(api.updateSchedule({ ...item, ...patch }), { status: 400 })
    await assert.rejects(api.submit({ ...input, resume: !input.resume }), { status: 409 })
    await assert.rejects(api.updateSchedule({ ...item, revision: undefined }), { status: 409 })
  }
  assert.equal(read().rules.length, 4)
  assert.equal(hub.runs.length, 0)
})

test('schedule edits require the same managed local rule, a matching hub and no outstanding work', async t => {
  const { api, task, hub, file, read, services } = fixture(t)
  const manual = await api.submit({ ...task, id: randomUUID() })
  const { name } = await api.submit({ ...task, cron: '5 9 * * *', instructions: '只读' })
  const edit = { ...api.list().find(r => r.name === name), resume: true }
  const before = readFileSync(file, 'utf8')
  for (const invalidName of ['已存在', '不存在', manual.name]) {
    await assert.rejects(api.updateSchedule({ ...edit, name: invalidName }), { status: 409 })
  }
  for (const collection of [hub.cards, hub.timers]) {
    collection.push({ rule: name })
    await assert.rejects(api.updateSchedule(edit), { status: 409 })
    collection.pop()
  }
  for (const state of ['queued', 'claimed', 'unknown']) {
    hub.runs.push({ rule: name, state })
    await assert.rejects(api.updateSchedule(edit), { status: 409 })
    hub.runs.pop()
  }
  const stale = createRules({ ...services, state: async () => {
    const s = await services.state()
    s.lines.find(l => l.name === name).tags.pop()
    return s
  } })
  await assert.rejects(stale.updateSchedule(edit), { status: 409 })
  assert.equal(readFileSync(file, 'utf8'), before)
  const untouched = read()
  for (const corrupt of [rule => rule.tags.pop(), rule => { rule.tags[3] += '1' }, rule => { rule.prompt += '外部更改' }]) {
    const config = structuredClone(untouched)
    corrupt(config.rules.at(-1))
    writeFileSync(file, JSON.stringify(config))
    assert.equal(api.list().some(r => r.name === name), false)
    await assert.rejects(api.updateSchedule(edit), { status: 409 })
    assert.deepEqual(read(), config)
  }
})

test('schedule edits serialize updates and wait for the new revision, without replacing concurrent edits', async t => {
  const { api, task, file, services, hub } = fixture(t)
  await api.submit({ ...task, cron: '10 9 * * *' })
  const change = { ...api.list()[0], instructions: '只看公告' }
  const initial = readFileSync(file, 'utf8')
  const other = createRules({ ...services, state: async () => {
    writeFileSync(file, initial + '\n')
    return services.state()
  } })
  await assert.rejects(other.updateSchedule(change), { status: 409 })
  assert.equal(readFileSync(file, 'utf8'), initial + '\n')
  const stale = await services.state()
  let checks = 0
  const slow = createRules({ ...services, state: async () => ++checks === 2 ? stale : services.state() })
  const [a, b] = await Promise.allSettled([
    slow.updateSchedule(change), slow.updateSchedule({ ...change, instructions: '不同要求' })
  ])
  assert.equal(checks, 3)
  assert.equal(a.status, 'fulfilled')
  assert.equal(b.reason.status, 409)
  assert.deepEqual(api.list(), [a.value])
  assert.equal(hub.runs.length, 0)
})

test('pure Autoloop kernel carries the same scheduled session into a manual run and across ticks until disabled', async t => {
  const { api, task, services, file } = fixture(t)
  const { name } = await api.submit({ ...task, cron: '*/5 * * * *', resume: true, instructions: '只看公告' })
  const require = createRequire(import.meta.url)
  const { decide } = require(join(services.app, 'kernel', 'decide.ts'))
  const { empty, evolve } = require(join(services.app, 'kernel', 'evolve.ts'))
  const { parseRules } = require(join(services.app, 'protocol', 'rules.ts'))
  let view = empty(), now = Date.UTC(2026, 0, 1)
  function act(type, ...args) {
    const { facts, value } = decide(view, { type, args }, now++, { secret: 'test', publicUrl: 'https://test.invalid' })
    view = evolve(view, facts)
    return value
  }
  const reload = () => act('rules', parseRules(readFileSync(file, 'utf8'), now, 'UTC'))
  const tick = () => { now += 300000; act('tick') }
  const claim = () => act('claimNext', 'test-host', randomUUID())
  const finish = job => act('finish', job.run, job.token, { outcome: 'nothing', session: 'test-session' })
  reload()
  act('tick')
  assert.equal(claim(), null)
  tick()
  const first = claim()
  assert.equal(first.session, null)
  assert.ok(first.rule.prompt.endsWith('只看公告'))
  finish(first)
  act('runRule', name, 'test', {})
  const manual = claim()
  assert.equal(manual.session, 'test-session')
  finish(manual)
  await api.updateSchedule({ ...api.list()[0], instructions: '只看新增公告' })
  reload()
  assert.equal(claim(), null)
  tick()
  const next = claim()
  assert.equal(next.session, 'test-session')
  assert.ok(next.rule.prompt.endsWith('只看新增公告'))
  finish(next)
  await api.updateSchedule({ ...api.list()[0], resume: false })
  reload()
  tick()
  const fresh = claim()
  assert.equal(fresh.session, null)
  assert.ok(fresh.rule.prompt.endsWith('只看新增公告'))
})
