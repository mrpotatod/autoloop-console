import { test } from 'node:test'
import assert from 'node:assert/strict'
import { link, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { makePlanPrompt, parsePlan, readFinal, safeText } from '../planner.mjs'

const tasks = [
  { title: '评估', prompt: '核对数据来源', role: '数据分析', dependsOn: [] },
  { title: '核查', prompt: '独立检查数据范围', role: '独立审查', dependsOn: [] },
  { title: '汇总', prompt: '综合两组发现', role: '主代理', dependsOn: [1, 2] }
]

test('planner constrains output to an editable, unprivileged list of tasks', () => {
  const prompt = makePlanPrompt('汇总材料', [{ name: '数据分析', instructions: '分析依据', cwd: 'not-a-setting' }])
  assert.match(prompt, /只读/)
  assert.match(prompt, /禁止执行任务、调用工具/)
  assert.match(prompt, /独立审查/)
  assert.doesNotMatch(prompt, /not-a-setting/)
  const raw = JSON.stringify({ tasks })
  assert.deepEqual(parsePlan(raw), { tasks })
  assert.deepEqual(parsePlan('建议步骤\r\n```json\r\n' + raw + '\r\n```'), { tasks })
  assert.throws(() => parsePlan(raw + raw))
  assert.throws(() => parsePlan('x'.repeat(100000)))
  assert.throws(() => parsePlan(JSON.stringify({ tasks, access: 'edit' })))
  assert.throws(() => parsePlan(JSON.stringify({ tasks: [tasks[0]] })))
  assert.throws(() => parsePlan(JSON.stringify({ tasks: Array(7).fill(tasks[0]) })))
  for (const change of [
    { access: 'full' }, { cwd: 'dir' }, { role: { name: '管理员' } }, { model: 'other' },
    { title: ' ' }, { prompt: 'a'.repeat(7001) }, { dependsOn: [3] }, { dependsOn: [1, 1] },
    { dependsOn: [0] }, { dependsOn: ['1'] }, { dependsOn: [-1] }, { dependsOn: null }
  ]) assert.throws(() => parsePlan(JSON.stringify({ tasks: [tasks[0], tasks[1], { ...tasks[2], ...change }] })))
})

const session = 'b391ce2f-2d8f-4c2a-90d1-69ea028ba254'
const row = { id: 7, attempts: 1, state: 'done', session, link: 'codex://threads/' + session, finishedAt: new Date().toISOString() }
const said = (text, phase) => ({ type: 'item.completed', item: { type: 'agent_message', phase, text } })
const log = (message, extra = [], end = 'turn.completed') => [
  { type: 'thread.started', thread_id: session },
  { type: 'turn.started' },
  said('中途信息', 'commentary'),
  ...extra, said(message, 'final_answer'),
  { type: 'item.completed', item: { type: 'command_execution', aggregated_output: 'never show me' } },
  { type: end, usage: { input_tokens: 1 } }
].map(e => JSON.stringify(e)).join('\n')

async function setup(t) {
  const base = resolve(tmpdir())
  const root = await mkdtemp(join(base, 'autoloop-planner-'))
  t.after(async () => {
    assert.equal(dirname(root), base)
    assert.ok(basename(root).startsWith('autoloop-planner-'))
    await rm(root, { recursive: true, maxRetries: 3 })
  })
  const runs = join(root, 'worker', 'runs')
  const dir = join(runs, '7-2')
  await mkdir(dir, { recursive: true })
  return { root, runs, dir, file: join(dir, 'stdout-1.log') }
}

test('only the matching successful Codex turn is visible, even after a large tool response and repair', async t => {
  const { root, file, runs, dir } = await setup(t)
  await mkdir(join(runs, '7-1'))
  await writeFile(join(runs, '7-1', 'stdout-1.log'), log('earlier retry'))
  assert.equal(await readFinal(root, row), '')
  await writeFile(file, log('original'))
  const payload = [
    { type: 'item.completed', item: { type: 'tool_call', data: 'x'.repeat(2_000_000) } },
    { type: 'error', message: 'network retry' }
  ]
  const final = '最终结果\n```agent-autoloop\n{"notice":[]}\n```'
  await writeFile(join(dir, 'stdout-2.log'), log(final, payload))
  await writeFile(join(dir, 'stdout-3.log'), log('failed', [], 'turn.failed'))
  await writeFile(join(dir, 'stderr-4.log'), log('diagnostic'))
  assert.equal(await readFinal(root, row), '最终结果')
  for (const changed of [
    { id: '../7' }, { attempts: -1 }, { state: 'claimed' }, { finishedAt: null }, { link: 'foreign' },
    { session: 'other', link: 'codex://threads/other' }
  ]) assert.equal(await readFinal(root, { ...row, ...changed }), '')
  assert.equal(safeText('答复\n```agent-autoloop\n未闭合'), '答复')
  assert.equal(safeText('Bearer abc123 ' + 'b'.repeat(43)), 'Bearer [已隐藏] [已隐藏]')
})

test('reject oversized or incomplete final text', async t => {
  const { root, file } = await setup(t)
  await writeFile(file, log('a'.repeat(100000)))
  assert.equal(await readFinal(root, row), '')
  await writeFile(file, log('not yet', [], 'turn.started'))
  assert.equal(await readFinal(root, row), '')
})

test('reject hard links and redirected run folders', async t => {
  const { root, file, runs, dir } = await setup(t)
  await writeFile(file, log('not a regular log'))
  try {
    await link(file, join(root, 'other'))
    await symlink(dir, join(runs, '8-2'), process.platform === 'win32' ? 'junction' : 'dir')
  } catch (e) {
    if (e.code === 'EPERM') return t.skip('OS forbids creation of test links')
    throw e
  }
  assert.equal(await readFinal(root, row), '')
  await writeFile(join(dir, 'stdout-2.log'), log('misdirected'))
  assert.equal(await readFinal(root, { ...row, id: 8 }), '')
})
