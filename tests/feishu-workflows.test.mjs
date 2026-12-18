// Real command, bridge, workflow, rule and parser code. The only hub is a
// fetch stub and all paths used by the bridge point into this test's temp tree.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { createFeishuCommands } from '../feishu-commands.mjs'

async function fixture(t) {
  const app = process.env.AUTOLOOP_TEST_APP || join(homedir(), '.agent-autoloop', 'app')
  const temp = realpathSync.native(tmpdir())
  const root = mkdtempSync(join(temp, 'feishu-workflows-'))
  const cwd = join(root, '临时工作目录'), codex = join(root, 'codex')
  const file = join(root, 'rules.json')
  const env = { CODEX_HOME: codex, AGENT_AUTOLOOP_HOME: root, AGENT_AUTOLOOP_RULES: file }
  const before = Object.keys(env).map(key => [key, process.env[key]])
  t.after(() => {
    for (const [key, val] of before) {
      if (val === undefined) delete process.env[key]
      else process.env[key] = val
    }
    assert.equal(dirname(root), temp)
    assert.ok(root.startsWith(join(temp, 'feishu-workflows-')))
    rmSync(root, { recursive: true, maxRetries: 3 })
  })
  Object.assign(process.env, env)
  mkdirSync(cwd)
  mkdirSync(codex)
  const listen = '127.0.0.1:31234', worker = 'test-worker'
  writeFileSync(join(root, 'config.json'), JSON.stringify({
    url: 'http://' + listen, hub: { listen }, owner: 'fake-owner', worker: { name: worker, key: 'fake-key' }
  }))
  writeFileSync(file, JSON.stringify({
    sources: { local: { name: '本机' } },
    agents: { custom: { name: '本机 Codex', use: 'codex', worker, access: 'full' } }, rules: []
  }))
  function defaults(model, effort) {
    writeFileSync(join(codex, 'config.toml'), 'model = "' + model + '"\nmodel_reasoning_effort = "' + effort + '"\n')
  }
  defaults('test-model', 'medium')
  writeFileSync(join(codex, 'models_cache.json'), JSON.stringify({
    models: [{ slug: 'test-model', visibility: 'list', supported_reasoning_levels: [{ effort: 'medium' }] }]
  }))
  const read = () => JSON.parse(readFileSync(file, 'utf8'))
  const runs = [], cards = [], stops = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const { host, pathname } = new URL(url)
    assert.equal(host, listen)
    assert.equal(options.headers.authorization, 'Bearer fake-owner')
    const { agents, rules } = read()
    if (options.method === 'GET' && pathname === '/v1/state') {
      return Response.json({
        agents: Object.entries(agents).map(([id, a]) => ({ id, ...a, online: true })),
        lines: rules.map(({ name, to, tags }) => ({ name, agent: to, tags })),
        runs, cards, timers: [], recentCards: [], channels: [], totals: {}, spending: {}
      })
    }
    assert.equal(options.method, 'POST')
    const run = pathname.match(/^\/v1\/rules\/([^/]+)\/run$/)
    if (run) {
      const rule = rules.find(r => r.name === decodeURIComponent(run[1]))
      const id = runs.length + 1
      runs.push({ id, rule: rule.name, agent: rule.to, state: 'queued', createdAt: new Date().toISOString() })
      return Response.json({ run: id })
    }
    const cancel = pathname.match(/^\/v1\/runs\/(\d+)\/cancel$/)
    if (cancel) {
      const row = runs.find(r => r.id === Number(cancel[1]))
      stops.push(row.id)
      row.state = 'cancelled'
      return Response.json({ ok: true })
    }
    assert.fail('Unexpected stub request: ' + pathname)
  })
  // bridge.mjs captures CODEX_HOME at import time.
  const { makeBridge } = await import('../bridge.mjs?' + randomUUID())
  const project = { name: '工作区', displayName: '文档/Autoloop任务', cwd, allowWrite: true }
  async function open() {
    const bridge = await makeBridge({ root, app })
    const handle = createFeishuCommands({ bridge, projects: [project] })
    const send = async command => {
      const text = await handle(command, randomUUID())
      assert.doesNotMatch(text, /[a-z]:[\\/]|临时工作目录|私密|fake-owner|fake-key/i)
      return text
    }
    return { bridge, send }
  }
  return { ...await open(), open, read, defaults, project, runs, cards, stops }
}

function confirm(preview) {
  assert.match(preview, /确认 \d{6}/)
  return preview.match(/确认 \d{6}/)[0]
}

test('confirmed Feishu writes use the local rule and only their own current run can be stopped after restart', async t => {
  const { send, bridge, open, defaults, project, runs, stops, read } = await fixture(t)
  const preview = await send('写入 工作区 更新私密文档')
  assert.match(preview, /目录 · 工作区（文档中的 Autoloop任务）/)
  assert.match(preview, /固定当前模型，固定当前推理强度/)
  assert.deepEqual((await bridge('state')).flows, [])
  defaults('other-model', 'high')
  assert.match(await send(confirm(preview)), /已提交/)
  assert.match(await send(confirm(preview)), /没有有效/)
  await bridge.tick()
  const { agents, rules } = read()
  assert.equal(rules.length, 1)
  assert.equal(rules[0].cwd, project.cwd)
  assert.match(rules[0].prompt, /更新私密文档/)
  const agent = agents[rules[0].to]
  assert.equal(agent.worker, 'test-worker')
  assert.equal(agent.access, 'edit')
  assert.equal(agent.model, 'test-model')
  assert.equal(agent.effort, 'medium')
  assert.equal(runs.length, 1)

  runs.push({ id: 2, rule: '本机私密任务', state: 'claimed' })
  const reopened = await open()
  assert.match(await reopened.send('状态'), /#1 飞书·工作区·任务/)
  assert.match(await reopened.send('停止 2'), /只能停止/)
  const stop = await reopened.send('停止 1')
  assert.match(stop, /目录 · 工作区（文档中的 Autoloop任务）/)
  assert.deepEqual(stops, [])
  assert.match(await reopened.send(confirm(stop)), /已请求停止第 1 轮/)
  assert.match(await reopened.send(confirm(stop)), /没有有效/)
  await reopened.bridge.tick()
  assert.deepEqual(stops, [1])
  assert.equal((await reopened.bridge('state')).flows[0].tasks[0].status, 'cancelled')
  assert.match(await reopened.send('进度 1'), /已停止/)
})

test('Feishu team dispatch serializes edits, waits for open cards and joins results read-only', async t => {
  const { send, bridge, runs, cards, read } = await fixture(t)
  const preview = await send('协作 工作区\n核对私密目录\n写入 修改私密文案\n写入 补充私密说明')
  assert.match(preview, /只读 2 步 · 写入 2 步/)
  assert.match(await send(confirm(preview)), /共 4 步/)
  const access = () => runs.map(r => read().agents[r.agent].access)
  await bridge.tick()
  assert.deepEqual(access(), ['read', 'edit'])
  Object.assign(runs[1], { state: 'done', summary: '私密改动一' })
  cards.push({ id: 9, rule: runs[1].rule, kind: 'notice', title: '私密通知' })
  await bridge.tick()
  assert.match(await send('待办'), /#9 通知/)
  assert.equal(runs.length, 2)
  cards.pop()
  await bridge.tick()
  assert.deepEqual(access(), ['read', 'edit', 'edit'])
  assert.match(read().rules[2].prompt, /私密改动一/)
  Object.assign(runs[2], { state: 'done', summary: '私密改动二' })
  await bridge.tick()
  assert.equal(runs.length, 3)
  Object.assign(runs[0], { state: 'done', summary: '私密核对结果', usage: { input: 7, output: 11 } })
  await bridge.tick()
  assert.deepEqual(access(), ['read', 'edit', 'edit', 'read'])
  const final = read().rules[3].prompt
  for (const part of ['只读汇总', '前置任务资料', '私密核对结果', '私密改动一', '私密改动二']) assert.ok(final.includes(part))
  assert.match(await send('进度 1'), /18 Token/)
  assert.match(await send('状态'), /#4 飞书·工作区·协作/)
  runs[3].state = 'done'
  await bridge.tick()
  const flow = (await bridge('state')).flows[0]
  assert.equal(flow.status, 'done')
  assert.equal(flow.tokens, 18)
})

test('single-line Feishu teams use Chinese semicolons and the same permission and dependency checks', async t => {
  const { send, bridge, project } = await fixture(t)
  const command = '协作 工作区 检查说明；写入 补充示例'
  assert.ok((await send('帮助')).includes(command))
  project.allowWrite = false
  assert.match(await send(command), /仅允许只读/)
  project.allowWrite = true
  for (const invalid of [command + '；', command + '；写入 npm run test', command.replace('；', ';')]) {
    assert.doesNotMatch(await send(invalid), /确认 \d{6}/)
  }
  const preview = await send(command)
  assert.match(preview, /只读 2 步 · 写入 1 步/)
  assert.doesNotMatch(preview, /检查说明|补充示例/)
  assert.match(await send(confirm(preview)), /共 3 步/)
  await bridge.tick()
  const [flow] = (await bridge('state')).flows
  assert.equal(flow.mode, 'team')
  assert.deepEqual(flow.tasks.map(t => t.access), ['read', 'edit', 'read'])
  assert.deepEqual(flow.tasks[2].dependsOn, flow.tasks.slice(0, 2).map(t => t.id))
})

test('unadvertised local defaults follow Codex without leaking arbitrary display names or selecting another model', async t => {
  const { send, bridge, defaults, project, read } = await fixture(t)
  project.displayName = project.cwd
  defaults('not-cached', 'medium')
  const preview = await send('只读 工作区 检查私密报告')
  assert.match(preview, /目录 · 工作区\n/)
  assert.match(preview, /模型跟随 Codex，推理强度跟随 Codex/)
  assert.match(await send(confirm(preview)), /已提交/)
  await bridge.tick()
  const { agents, rules } = read()
  const agent = agents[rules[0].to]
  assert.equal(agent.access, 'read')
  assert.equal(agent.model, undefined)
  assert.equal(agent.effort, undefined)
  defaults('test-model', 'not-cached')
  const next = await send('只读 工作区 核实私密内容')
  assert.match(next, /固定当前模型，推理强度跟随 Codex/)
  assert.match(await send(confirm(next)), /已提交/)
  await bridge.tick()
  const second = read().agents[read().rules[1].to]
  assert.equal(second.model, 'test-model')
  assert.equal(second.effort, undefined)
})
