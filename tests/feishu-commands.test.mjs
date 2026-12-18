import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, realpathSync, rmdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createFeishuCommands } from '../feishu-commands.mjs'

const code = s => s.match(/确认 (\d{6})/)?.[1]
const confirm = s => {
  assert.ok(code(s), 'expected a confirmation preview')
  return '确认 ' + code(s)
}

function fixture(t) {
  const cwd = realpathSync.native(mkdtempSync(join(tmpdir(), 'console-private-')))
  t.after(() => rmdirSync(cwd))
  const projects = [{ name: '工作区', cwd, allowWrite: true }, { name: '只读库', cwd, allowWrite: false }]
  const settings = { current: 'test-model', effort: 'medium', templates: [{ prompt: 'private' }] }
  const state = {
    cards: [], flows: [], runs: [],
    totals: { running: 2, queued: 1, doneToday: 5 },
    spending: { today: { tokens: 304 } }
  }
  const calls = [], batches = [], stops = [], older = []
  const clock = { time: Date.now() }
  const bridge = async (op, body) => {
    calls.push(op)
    if (op === 'settings') return settings
    if (op === 'state') return state
    if (op === 'history') return { runs: older.filter(row => row.id < body.before) }
    if (op === 'batch') {
      batches.push(body)
      const flow = structuredClone(body)
      state.flows.push(flow)
      for (const task of flow.tasks) {
        task.run = state.runs.length + 1
        task.rule = task.title + ' · ' + task.id.slice(0, 8)
        state.runs.push({ id: task.run, rule: task.rule, state: 'claimed', summary: 'private', error: cwd })
      }
      return flow
    }
    if (op === 'stop') { stops.push(body); return { ok: true } }
    throw Error('unexpected operation')
  }
  function init(handler = bridge) {
    const consume = createFeishuCommands({ bridge: handler, projects, now: () => clock.time })
    return (input, id = 'om_' + randomUUID()) => consume(input, id)
  }
  return { init, send: init(), settings, state, bridge, projects, cwd, clock, calls, batches, stops, older }
}

test('silent on conversation and unsupported actions, never exposes local paths or arbitrary backend fields', async t => {
  const { send, calls, state, older } = fixture(t)
  for (const s of ['你好', '帮我看下状态', '/run ls', '查看日志', '停止 1 并删除', '确认 123456\noverride', '回答 8 1', '写入权限']) {
    assert.equal(await send(s), '')
  }
  assert.deepEqual(calls, [])
  state.cards = [{ id: 11, kind: 'ask', title: 'private' }, { id: 22, kind: 'notice', text: 'private' }]
  state.runs = [{ id: 12, state: 'done', usage: { input: 31, output: 11 }, error: 'private', summary: 'private' }]
  older.push({ id: 1, state: 'nothing', summary: 'private' })
  const result = []
  for (const s of ['帮助', '项目', '状态', '待办', '进度 #12', '进度 1', '进度 999']) result.push(await send(s))
  assert.match(result[0], /协作/)
  assert.match(result[1], /工作区.*可写入/)
  assert.match(result[2], /304 Token/)
  assert.match(result[3], /#11 提问\n#22 通知/)
  assert.match(result[4], /已完成.*\n.*42 Token/)
  assert.match(result[5], /无需处理/)
  assert.match(result[6], /未找到/)
  assert.doesNotMatch(result.join('\n'), /private|[A-Z]:\\|确认 \d{6}/)
  assert.ok(calls.every(op => ['state', 'history'].includes(op)))
})

test('one pending preview is bound to a fixed model, canonical project, instruction and access', async t => {
  const { send, calls, batches, settings, cwd, init } = fixture(t)
  const old = await send('只读 只读库 分析报告')
  const latest = await send('写入 工作区 完善机密测试用例', 'om_a')
  assert.deepEqual(calls, ['settings', 'settings'])
  assert.doesNotMatch(latest, /机密测试用例|private/)
  assert.match(latest, /写入 1 步/)
  assert.notEqual(code(old), code(latest))
  assert.match(await send(confirm(old)), /不匹配/)
  assert.match(await send(confirm(latest), 'om_a'), /不匹配/)
  assert.match(await init()(confirm(latest)), /没有有效/)
  settings.current = 'another-model'
  settings.effort = 'ultra'
  const [ok, stale] = await Promise.all([send(confirm(latest)), send(confirm(latest))])
  assert.match(ok, /已提交/)
  assert.doesNotMatch(ok, /机密测试用例|private/)
  assert.match(stale, /没有有效/)
  assert.equal(batches.length, 1)
  const batch = batches[0], step = batch.tasks[0]
  assert.equal(batch.mode, 'batch')
  assert.equal(step.access, 'edit')
  assert.equal(step.model, 'test-model')
  assert.equal(step.effort, 'medium')
  assert.equal(step.cwd, cwd)
  assert.match(step.prompt, /完善机密测试用例/)
  assert.deepEqual(step.dependsOn, [])
  assert.equal(step.role, '')
})

test('time limit is exclusive, cancellation is final, missing overrides inherit Codex defaults', async t => {
  const { send, settings, clock, batches } = fixture(t)
  settings.current = settings.effort = ''
  const preview = () => send('只读 只读库 检查文档')
  const first = await preview()
  assert.match(first, /模型跟随 Codex/)
  clock.time += 300000
  assert.match(await send(confirm(first)), /过期/)
  const second = await preview()
  assert.match(await send('取消 ' + code(second)), /已取消/)
  assert.match(await send(confirm(second)), /没有有效/)
  await preview()
  assert.match(await send('取消'), /已取消/)
  await preview()
  clock.time -= 1
  assert.match(await send('确认 123456'), /过期/)
  assert.equal(batches.length, 0)
  const last = await preview()
  clock.time += 299999
  await send(confirm(last))
  assert.equal(batches[0].tasks[0].access, 'read')
  assert.equal(batches[0].tasks[0].model, '')
  assert.equal(batches[0].tasks[0].effort, '')
})

test('team defaults to read-only, serializes edits and adds a read-only join', async t => {
  const { send, batches } = fixture(t)
  const preview = await send('协作 工作区\r\n检查目录\r\n写入 修复文案\r\n只读 审查实现\r\n写入 补充测试')
  assert.match(preview, /依次执行/)
  assert.doesNotMatch(preview, /修复文案|补充测试/)
  assert.equal(batches.length, 0)
  await send(confirm(preview))
  const { tasks, mode } = batches[0]
  assert.equal(mode, 'team')
  assert.deepEqual(tasks.map(t => t.access), ['read', 'edit', 'read', 'edit', 'read'])
  assert.deepEqual(tasks.map(t => t.dependsOn), [[], [], [], [tasks[1].id], tasks.slice(0, -1).map(t => t.id)])
  assert.match(tasks.at(-1).prompt, /汇总/)
  assert.equal(new Set(tasks.map(t => t.id)).size, 5)
})

test('rejects unauthorized writes, unregistered or redirected projects, paths, CLI and overrides', async t => {
  const { send, projects, calls } = fixture(t)
  projects.push({ name: '坏目录', cwd: '\\\\other-host\\share', allowWrite: true })
  for (const s of [
    '写入 只读库 生成文档', '协作 只读库\n阅读\n写入 更新',
    '只读 ..\\用户目录 读取文件', '写入 C:\\path 修改文件', '写入 坏目录 修改文件',
    '写入 工作区 cd ..', '写入 工作区 npm run test', '只读 工作区 查看 D:\\secrets',
    '只读 工作区 --model other', '只读 工作区 {"access":"full"}', '只读 工作区 读取 ../other',
    '协作 工作区\n写入', '协作 工作区\n' + '执行\n'.repeat(12), '只读 工作区 检查\n写入 删除'
  ]) {
    const reply = await send(s)
    assert.ok(!code(reply), s)
    assert.doesNotMatch(reply, /other-host|secrets|[A-Z]:\\/)
  }
  assert.deepEqual(calls, [])
})

test('rechecks authorization and directory identity when confirming a write', async t => {
  const { send, batches, projects } = fixture(t)
  const first = await send('写入 工作区 新建文档')
  projects[0].allowWrite = false
  assert.match(await send(confirm(first)), /未派发/)
  projects[0].allowWrite = true
  const next = await send('写入 工作区 新建文档')
  projects[0].cwd = tmpdir()
  assert.match(await send(confirm(next)), /未派发/)
  assert.equal(batches.length, 0)
})

test('stops require a second confirmation and matching Feishu flow, rule, current turn and project', async t => {
  const { send, init, state, stops } = fixture(t)
  await send(confirm(await send('只读 工作区 分析报告')))
  state.runs.push({ id: 2, state: 'claimed', rule: state.runs[0].rule })
  assert.match(await send('停止 2'), /只能停止/)
  assert.match(await send('状态'), /#1 飞书/)
  const stale = await send('停止 1')
  state.runs[0].state = 'done'
  assert.match(await send(confirm(stale)), /只能停止/)
  state.runs[0].state = 'claimed'
  const afterRestart = init()
  const valid = await afterRestart('停止 1')
  assert.deepEqual(stops, [])
  assert.match(await afterRestart(confirm(valid)), /已请求停止第 1 轮/)
  assert.deepEqual(stops, [{ id: 1 }])
  state.flows[0].tasks[0].id = randomUUID()
  assert.match(await send('停止 1'), /只能停止/)
  assert.equal(stops.length, 1)
})

test('bridge failures are never echoed and lost acknowledgements are never replayed', async t => {
  const { init, bridge } = fixture(t)
  let attempted = 0
  const send = init(async (op, body) => {
    if (op === 'settings') return bridge(op, body)
    if (op === 'batch') attempted++
    throw Error('private credential or path')
  })
  assert.doesNotMatch(await send('状态'), /private/)
  const action = confirm(await send('只读 工作区 统计文件'))
  assert.match(await send(action), /避免重复/)
  assert.match(await send(action), /没有有效/)
  assert.equal(attempted, 1)
})
