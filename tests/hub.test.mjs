// Real hub and official HTTP client, temporary database, no installed worker or channels.
// Run with node --test tests/hub.test.mjs (Node's default per-file process isolation).
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'

test('console bridge submits to an isolated hub, resumes a decision, stops work and controls a schedule', { timeout: 45000 }, async t => {
  const app = process.env.AUTOLOOP_TEST_APP || join(homedir(), '.agent-autoloop', 'app')
  const load = file => import(pathToFileURL(join(app, file)))
  const scratch = mkdtempSync(join(resolve(tmpdir()), 'autoloop-console-test-'))
  const home = join(scratch, 'home')
  const cwd = join(scratch, '临时 工作区')
  const store = join(scratch, 'console-data')
  const codex = join(scratch, 'codex')
  const file = join(home, 'rules.json')
  const previous = { ...process.env }
  let runtime, server
  t.after(async () => {
    if (server) {
      const closed = once(server, 'close')
      server.close()
      server.closeAllConnections()
      await closed
    }
    runtime?.db.close()
    for (const key of ['AGENT_AUTOLOOP_HOME', 'AGENT_AUTOLOOP_RULES', 'CODEX_HOME']) {
      if (previous[key] === undefined) delete process.env[key]
      else process.env[key] = previous[key]
    }
    assert.equal(dirname(scratch), resolve(tmpdir()))
    assert.ok(scratch.startsWith(join(resolve(tmpdir()), 'autoloop-console-test-')))
    rmSync(scratch, { recursive: true, maxRetries: 3 })
  })

  mkdirSync(home)
  mkdirSync(cwd)
  mkdirSync(store)
  mkdirSync(codex)
  process.env.CODEX_HOME = codex
  writeFileSync(join(store, 'workspace.json'), JSON.stringify({ cwd }))
  writeFileSync(join(codex, 'config.toml'), 'model = "test-model"\nmodel_reasoning_effort = "medium"\nextra = "not-for-browser"\n')
  writeFileSync(join(codex, 'models_cache.json'), JSON.stringify({
    models: [{ slug: 'test-model', visibility: 'list', default_reasoning_level: 'medium',
      supported_reasoning_levels: [{ effort: 'medium' }] }]
  }))
  process.env.AGENT_AUTOLOOP_HOME = home
  process.env.AGENT_AUTOLOOP_RULES = file
  // host/runtime.ts opens SQLite at import time. Never load it against the real home.
  const paths = await load('host/home.ts')
  assert.equal(paths.HOME, home)
  assert.equal(paths.RULES_FILE, file)
  const existing = { name: '保留原规则', when: { source: 'local', types: ['try.*'] }, to: 'codex', cwd, prompt: '原有任务' }
  writeFileSync(file, JSON.stringify({
    timezone: 'Asia/Shanghai',
    sources: { local: { name: '本机' } },
    agents: { codex: { name: 'Codex', use: 'codex', worker: 'fake' } },
    channels: {}, rules: [existing], elsewhere: []
  }))
  runtime = await load('host/runtime.ts')
  const { serve } = await load('host/http.ts')
  const { hubClient } = await load('protocol/client.ts')
  server = serve(0, '127.0.0.1')
  await once(server, 'listening')
  const url = 'http://127.0.0.1:' + server.address().port
  const ownerKey = runtime.addKey('owner', 'local')
  writeFileSync(join(home, 'config.json'), JSON.stringify({
    url, owner: ownerKey, hub: { listen: new URL(url).host }, worker: { name: 'fake', key: 'test-worker' }
  }))
  const owner = hubClient(url, ownerKey, { signal: t.signal })
  const worker = hubClient(url, runtime.addKey('worker', 'fake'), { signal: t.signal })
  const poll = (running = [], capacity = !running.length) =>
    worker.work({ claim: randomUUID(), wait: 0, running, capacity })
  await poll()

  const { makeBridge } = await import('../bridge.mjs')
  const bridge = await makeBridge({ root: home, app, store })
  const settings = await bridge('settings')
  const check = await bridge('diagnose')
  assert.equal(check.ok, true, JSON.stringify(check.checks))
  assert.equal(check.checks.find(item=>item.id==='hub')?.status,'ok')
  assert.ok(!JSON.stringify(check).includes(ownerKey))
  assert.deepEqual((await bridge('state')).localCodex,{id:'codex',worker:'fake'})
  assert.equal(settings.defaultCwd, cwd)
  assert.equal(settings.current, 'test-model')
  assert.equal(settings.effort, 'medium')
  assert.deepEqual(settings.models[0].efforts, ['medium'])
  assert.ok(!JSON.stringify(settings).includes('not-for-browser'))
  assert.ok((await bridge('folders', { path: scratch })).folders.includes('临时 工作区'))
  await assert.rejects(bridge('folders', { path: '../' }))
  const draft = {
    title: '离线验证', cwd, model: 'test-model', effort: 'medium', access: 'read',
    prompt: '列出工作区中的文件。\n只读，不要修改文件。', id: randomUUID()
  }
  const saved = (await bridge('template', draft)).templates[0]
  assert.equal(saved.prompt, draft.prompt)
  assert.equal((await bridge('settings')).templates[0].id, saved.id)
  assert.deepEqual((await bridge('forget', { id: saved.id })).templates, [])
  await assert.rejects(bridge('submit', { ...draft, access: 'full' }))
  const task = await bridge('submit', draft)
  assert.ok(Number.isSafeInteger(task.run))
  const { job } = await poll()
  assert.equal(job.run, task.run)
  assert.equal(job.rule.name, task.name)
  assert.equal(realpathSync.native(job.rule.cwd), realpathSync.native(cwd))
  assert.equal(job.rule.prompt, draft.prompt)
  assert.equal(job.agent.model, draft.model)
  assert.equal(job.agent.effort, draft.effort)
  assert.equal(job.agent.access, draft.access)
  await worker.started(job.run, job.token, { session: 'fake-session' })
  await worker.result(job.run, job.token, {
    outcome: 'done', summary: '等待选择', usage: { input: 91, output: 9, cached: 20 },
    ask: [{ title: '选择格式', text: '请选择', key: 'report', options: ['列表', '表格'] }]
  })
  const waiting = await bridge('state')
  assert.ok(!JSON.stringify(waiting).includes(ownerKey))
  assert.equal(waiting.managed[0].name, task.name)
  assert.equal(waiting.cards.length, 1)
  assert.equal(waiting.spending.week.tokens, 100)
  const card = waiting.cards[0]
  await assert.rejects(bridge('remove', { name: task.name }))
  await assert.rejects(bridge('answer', { id: card.id, choice: 2 }))
  assert.equal((await bridge('answer', { id: card.id, choice: 1 })).changed, true)
  const { job: resumed } = await poll()
  assert.equal(resumed.session, 'fake-session')
  assert.equal(resumed.context.answers[0].chosen, '表格')
  await worker.result(resumed.run, resumed.token, {
    outcome: 'done', summary: '已生成表格', notice: [{ title: '核对结果', text: '请查看' }]
  })
  const finished = await bridge('state')
  assert.equal(finished.recentCards.find(c => c.id === card.id).state, 'done')
  assert.match((await bridge('why', { id: resumed.run })).timeline, /已生成表格/)
  const notice = finished.cards.find(c => c.kind === 'notice')
  assert.equal((await bridge('resolve', { id: notice.id, text: '已查看' })).changed, true)
  assert.equal((await owner.state()).cards.length, 0)

  const another = await bridge('rule', { name: task.name, action: 'run' })
  const { job: running } = await poll()
  assert.equal(running.run, another.run)
  await bridge('stop', { id: running.run })
  assert.deepEqual((await poll([running.run])).cancel, [running.run])
  await worker.result(running.run, running.token, { outcome: 'cancelled' })
  const history = await owner.ruleRuns(task.name)
  assert.deepEqual(history.runs.map(r => r.state), ['cancelled', 'done', 'done'])
  assert.deepEqual((await bridge('history', { before: running.run })).runs.map(r => r.id), [resumed.run, job.run])

  const cron = '0 9 * * 1-5'
  await assert.rejects(bridge('cron', { cron: 'not a cron' }))
  const preview = await bridge('cron', { cron })
  assert.equal(preview.zone, 'Asia/Shanghai')
  assert.ok(preview.next)
  const later = await bridge('submit', { ...draft, id: randomUUID(), title: '定时验证', cron })
  const schedule = async () => (await bridge('state')).lines.find(line => line.name === later.name)
  assert.ok((await schedule()).next)
  await bridge('rule', { name: later.name, action: 'pause' })
  assert.ok((await schedule()).paused)
  await bridge('rule', { name: later.name, action: 'resume' })
  assert.equal((await schedule()).paused, false)
  await bridge('remove', { name: later.name })
  await bridge('remove', { name: task.name })
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).rules, [existing])

  // Emit only synthetic stdout in the isolated worker directory. This exercises
  // full-text recovery and verifies that tool output and receipts stay private.
  async function writeFinal(job, text) {
    const session = randomUUID()
    await worker.started(job.run, job.token, { session, link: 'codex://threads/' + session })
    const folder = join(home, 'worker', 'runs', job.run + '-' + job.attempt)
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, 'stdout-1.log'), [
      { type: 'thread.started', thread_id: session },
      { type: 'turn.started' },
      { type: 'item.completed', item: { type: 'command_execution', aggregated_output: 'tool-private' } },
      { type: 'item.completed', item: { type: 'agent_message', phase: 'final_answer', text } },
      { type: 'turn.completed' }
    ].map(event => JSON.stringify(event)).join('\n'))
  }

  await t.test('two simultaneous tasks, a human reply and a dependent summary survive a real hub round trip', async () => {
    const left = { ...draft, id: randomUUID(), title: '分析', role: '数据分析', prompt: '分析输入数据。' }
    const right = { ...draft, id: randomUUID(), title: '核实', role: '独立审查', prompt: '独立核实数据。' }
    const lead = { ...draft, id: randomUUID(), title: '汇总', role: '主代理', prompt: '汇总两份结论。', dependsOn: [left.id, right.id] }
    const batch = { id: randomUUID(), title: '协作验证', mode: 'team', tasks: [left, right, lead] }
    const current = async () => (await bridge('state')).flows.find(flow => flow.id === batch.id)
    const stepStates = async () => (await current()).tasks.map(s => s.status)
    await bridge('batch', batch)
    assert.deepEqual(await stepStates(), ['pending', 'pending', 'pending'])
    await bridge.tick()
    assert.deepEqual(await stepStates(), ['queued', 'queued', 'pending'])
    const steps = (await current()).tasks
    const first = (await poll()).job
    const second = (await poll([first.run], true)).job
    assert.ok(second, 'both independent steps should be claimable at the same time')
    const [a, b] = steps.slice(0, 2).map(step => [first, second].find(job => job.run === step.run))
    assert.match(a.rule.prompt, /角色「数据分析」/)
    assert.match(b.rule.prompt, /角色「独立审查」/)
    await bridge.tick()
    assert.deepEqual(await stepStates(), ['running', 'running', 'pending'])
    await worker.started(a.run, a.token, { session: 'test-analyst' })
    await worker.result(a.run, a.token, {
      outcome: 'done', summary: '需要用户选择', usage: { input: 3, output: 2 },
      ask: [{ title: '选择范围', text: '哪一组？', key: 'subset', options: ['甲', '乙'] }]
    })
    await writeFinal(b, '数据核实通过。\n复核到 42 条。\n```agent-autoloop\n{"notice":["receipt-private"]}\n```')
    await worker.result(b.run, b.token, { outcome: 'done', summary: '数据核实通过。', usage: { input: 4, output: 1 } })
    await bridge.tick()
    assert.deepEqual(await stepStates(), ['waiting', 'done', 'pending'])
    assert.equal((await poll()).job, null)
    const question = (await bridge('state')).cards.find(c => c.rule === a.rule.name)
    await bridge('answer', { id: question.id, choice: 1 })
    const continued = (await poll()).job
    assert.equal(continued.session, 'test-analyst')
    assert.equal(continued.context.answers[0].chosen, '乙')
    await worker.result(continued.run, continued.token, {
      outcome: 'done', summary: '乙组共 17 条。', usage: { input: 5, output: 2 }
    })
    await bridge.tick()
    assert.deepEqual(await stepStates(), ['done', 'done', 'queued'])
    const report = (await poll()).job
    assert.match(report.rule.prompt, /角色「主代理」/)
    assert.match(report.rule.prompt, /乙组共 17 条/)
    assert.match(report.rule.prompt, /复核到 42 条/)
    assert.doesNotMatch(report.rule.prompt, /需要用户选择|receipt-private|tool-private/)
    await worker.result(report.run, report.token, { outcome: 'done', summary: '汇总完成', usage: { input: 6, output: 3 } })
    await bridge.tick()
    assert.equal((await current()).status, 'done')
    assert.equal((await current()).tokens, 26)
    assert.equal((await poll()).job, null)
  })

  await t.test('a completed read-only planner produces a reviewable draft without dispatching it', async () => {
    const id = randomUUID()
    await bridge('plan', { id, taskId: randomUUID(), goal: '起草分析方案', cwd, model: draft.model, effort: draft.effort })
    await bridge.tick()
    const planner = (await poll()).job
    assert.equal(planner.agent.access, 'read')
    assert.match(planner.rule.prompt, /起草分析方案/)
    const plan = { tasks: [
      { title: '核对', role: '独立审查', prompt: '核对范围。', dependsOn: [] },
      { title: '汇总', role: '主代理', prompt: '汇总结果。', dependsOn: [1] }
    ] }
    await writeFinal(planner, JSON.stringify(plan, null, 2))
    await worker.result(planner.run, planner.token, { outcome: 'done', summary: '{' })
    await bridge.tick()
    assert.deepEqual(await bridge('draftplan', { id }), plan)
    assert.deepEqual(JSON.parse((await bridge('output', { id: planner.run })).text), plan)
    await bridge.tick()
    assert.equal((await poll()).job, null)
  })
})
