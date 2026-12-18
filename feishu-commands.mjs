// The caller has already authenticated and deduplicated a single owner's direct
// messages. Only literal commands below are accepted. No generic bridge passthrough.
import { randomInt, randomUUID } from 'node:crypto'
import { realpathSync, statSync } from 'node:fs'
import { isAbsolute, relative, resolve } from 'node:path'

const help = [
  '发送「项目」查看项目别名和权限。',
  '「状态」查看轮次和今日用量，「进度 12」查第 12 轮，「待办」查看卡片编号。',
  '单任务示例',
  '只读 工作区 检查项目结构',
  '写入 工作区 更新使用说明',
  '协作示例（整段一次发出）',
  '协作 工作区',
  '检查测试覆盖范围',
  '写入 补充测试用例',
  '单行协作示例',
  '协作 工作区 检查说明；写入 补充示例',
  '协作每行一项，也可用中文分号分隔，最多 11 项。默认只读，同组写入依次进行，最后自动只读汇总。',
  '「停止 12」仅限当前飞书任务。派单和停止须在 5 分钟内回复「确认 六位码」，或发送「取消」。只保留最新预览。',
  '请勿发送密钥、绝对路径或终端命令。'
].join('\n')
const ttl = 5 * 60_000
const alias = /^[\p{Script=Han}a-zA-Z0-9_-]{1,32}$/u
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const positive = n => Number.isSafeInteger(n) && n > 0
const count = n => positive(n) ? n : 0
const phases = new Map([
  ['queued', '排队中'], ['claimed', '运行中'], ['unknown', '执行端失联'], ['done', '已完成'],
  ['nothing', '无需处理'], ['cancelled', '已停止'], ['failed', '未完成']
])
const phase = row => row.stopping ? '正在停止' : phases.get(row.state) || '状态待核实'
const notReady = '暂时无法核对本机状态，请在本机检查连接后再试。'
const noProject = '未找到可用的本机项目。请发送「项目」核对别名，或在本机检查目录设置。'
const noAccess = '该项目仅允许只读。请使用「只读 项目名 指令」，写入权限只能在本机设置。'
const noStop = '只能停止由飞书派发且仍在排队或执行的当前轮次。请发送「状态」核对编号。'
const expired = '没有有效的待确认预览，可能已过期、已使用或服务已重启。请重新发送指令。'
const cardPolicy = '遵循中台请示约定。卡片只写必要问题和选项，不附原指令、路径、日志、密钥或最终回复正文。'

function approved(projects) {
  if (!Array.isArray(projects)) return []
  return projects.filter(p => p && typeof p.name === 'string' && alias.test(p.name) &&
    projects.filter(q => q?.name === p.name).length === 1)
}

// Only this local pairing alias is approved for display. Other displayName
// values might be paths or private labels and must never reach the chat.
function folderLabel(item) {
  return item.name + (item.displayName === '文档/Autoloop任务' ? '（文档中的 Autoloop任务）' : '')
}

// Never resolve a path supplied in a chat message. Reject redirected roots and
// re-check the directory identity (not just its spelling) before committing.
function projectAt(projects, name) {
  const item = approved(projects).find(p => p.name === name)
  const path = item?.cwd
  if (typeof path !== 'string' || !isAbsolute(path) || /^[\\/]{2}/.test(path) ||
      (process.platform === 'win32' && !/^[a-z]:[\\/]/i.test(path))) return null
  try {
    const cwd = realpathSync.native(path)
    if (/^[\\/]{2}/.test(cwd) || relative(resolve(path), cwd)) return null
    const info = statSync(cwd, { bigint: true })
    if (info.isDirectory()) return { name, folder: folderLabel(item), cwd, write: item.allowWrite === true, dev: info.dev, ino: info.ino }
  } catch { /* Suppress system errors that contain a path. */ }
  return null
}

// Never put the user's instruction into a display name. These names allow a
// restart to match /state's current turn back to an actual persisted flow.
function label(id, mode, project) {
  return '飞书·' + project + (mode === 'team' ? '·协作·' : '·任务·') + id.slice(0, 8)
}

function ownedTurns(snapshot, projects) {
  const turns = new Map()
  for (const flow of snapshot.flows || []) {
    if (!uuid.test(flow.id) || !['team', 'batch'].includes(flow.mode)) continue
    const project = approved(projects).find(p => flow.title === label(flow.id, flow.mode, p.name))
    if (!project) continue
    for (const [index, task] of flow.tasks.entries()) {
      if (!positive(task.run) || !uuid.test(task.id) || task.title !== flow.title + '·' + (index + 1)) continue
      const rule = task.title + ' · ' + task.id.slice(0, 8)
      const row = snapshot.runs.find(r => r.id === task.run && r.rule === rule)
      if (task.rule !== rule || !row || typeof task.cwd !== 'string' || typeof project.cwd !== 'string' ||
          relative(project.cwd, task.cwd)) continue
      turns.set(row.id, { row, title: task.title, folder: folderLabel(project), flowId: flow.id, taskId: task.id })
    }
  }
  return turns
}

function status(snapshot, projects) {
  const stats = snapshot.totals || {}
  const rows = [...ownedTurns(snapshot, projects).values()].sort((a, b) => b.row.id - a.row.id)
  const active = rows.filter(({ row }) => ['claimed', 'queued', 'unknown'].includes(row.state))
  const shown = active.length ? active : rows.slice(0, 6)
  return [
    '中台运行中 ' + count(stats.running) + ' · 排队 ' + count(stats.queued) + ' · 待办 ' + count(snapshot.cards?.length),
    '今日已完成 ' + count(stats.doneToday) + ' 轮 · 已上报 ' + count(snapshot.spending?.today?.tokens) + ' Token',
    active.length ? '飞书当前轮次' : rows.length ? '飞书最近轮次' : '暂无可查看的飞书轮次。',
    ...shown.slice(0, 20).map(({ row, title }) => '#' + row.id + ' ' + title + ' ' + phase(row)),
    ...(shown.length > 20 ? ['更多轮次请查看本机控制台。'] : [])
  ].join('\n')
}

function cards(snapshot) {
  const open = snapshot.cards.filter(c => positive(c.id))
  if (!open.length) return '暂无待办卡片。'
  return ['待办 ' + open.length + ' 张，请在原卡片或本机控制台处理。',
    ...open.slice(0, 30).map(c => '#' + c.id + (c.kind === 'ask' ? ' 提问' : ' 通知')),
    ...(open.length > 30 ? ['这里只显示前 30 张。'] : [])].join('\n')
}

async function progress(bridge, id) {
  const snapshot = await bridge('state')
  let row = snapshot.runs.find(r => r.id === id)
  if (!row) row = (await bridge('history', { before: id + 1 })).runs.find(r => r.id === id)
  if (!row) return '未找到该轮次。请核对轮次编号。'
  const usage = row.usage
  return '第 ' + id + ' 轮 · ' + phase(row) + '\n' + (usage
    ? '已上报 ' + (count(usage.input) + count(usage.output)) + ' Token'
    : '本轮尚未上报用量。') + '\n详情请在本机控制台查看。'
}

// Reject path/CLI-shaped instructions early. Permissions, model, role and
// routing are always supplied separately by local code, never parsed from prose.
function allowedProse(s) {
  return !!s && !/(?:[a-z]:[\\/]|\\\\|(?:^|[\s"'“（(=])(?:\.{1,2}|~)?[\\/]|[\\/]\.\.[\\/]|%[a-z_]+%|file:|[|;&\x60]|\$\(|\$\{)/i.test(s)
    && !/^(?:[!$>-]|cmd(?:\.exe)?\b|powershell(?:\.exe)?\b|pwsh\b|[a-z]+-[a-z]+\b|(?:sh|bash|python\d*|node|npm|git|curl|wget|rm|cd|dir|ls|del|type|echo|start|sudo|codex|agent-autoloop)(?:\s|$))/i.test(s)
    && !/(?:--[\w-]+|(?:access|cwd|program|command|model|effort|role|worker|sandbox|approval_policy)["']?\s*[:=])/i.test(s)
}

function parseJob(text, projects) {
  const [head, ...rest] = text.split('\n')
  const [verb, name] = head.split(/\s+/)
  const project = projectAt(projects, name)
  if (!project) return noProject
  const team = verb === '协作'
  const inline = team && !rest.length && head.match(/^协作\s+\S+\s+(.+)$/)
  const lines = inline ? inline[1].split('；').map(s => s.trim()) : rest.map(s => s.trim()).filter(Boolean)
  if (team && ((!inline && head.trim().split(/\s+/).length !== 2) || !lines.length || lines.length > 11 || lines.includes(''))) {
    return '发送「协作 项目名」并列出 1–11 项任务。每行一项，或在同一行用中文分号分隔。'
  }
  if (team && lines.some(line => /^(?:写入|只读)[:：]/.test(line))) return '权限和指令之间请留空格，例如「写入 更新说明」。'
  if (!team && lines.length) return '单任务请写在一行，多项任务请使用「协作」。'
  const entries = team ? lines.map(line => {
    const match = line.match(/^(只读|写入)(?:\s+|$)/)
    return { write: match?.[1] === '写入', body: line.slice(match?.[0].length || 0).trim() }
  }) : [{ write: verb === '写入', body: head.replace(/^\S+\s+\S+\s*/, '').trim() }]
  const writes = entries.filter(t => t.write).length
  if (writes && !project.write) return noAccess
  if (!entries.every(t => allowedProse(t.body))) return '请用自然语言描述任务，勿填写路径、命令行或配置参数。'
  return { project, entries, writes, mode: team ? 'team' : 'batch' }
}

function makeBatch(job, settings) {
  const { project, entries, mode } = job
  const id = randomUUID(), title = label(id, mode, project.name)
  let model = settings.current ?? '', effort = settings.effort ?? ''
  if (typeof model !== 'string' || typeof effort !== 'string' ||
      (model && !/^[\w.-]{1,100}$/.test(model)) || (effort && !/^[a-z][a-z0-9_-]{0,29}$/i.test(effort))) return
  // Codex can have a configured default that isn't in its local cache yet.
  // Both the workflow and rule validators accept only advertised overrides.
  if (Array.isArray(settings.models)) {
    const eligible = model ? settings.models.filter(m => m.id === model) : settings.models
    if (!eligible.length) model = ''
    if (!eligible.some(m => m.efforts.includes(effort))) effort = ''
  }
  const tasks = []
  function append(prompt, access, dependsOn) {
    tasks.push({ id: randomUUID(), title: title + '·' + (tasks.length + 1), cwd: project.cwd,
      prompt, access, model, effort, role: '', dependsOn })
  }
  let lastWrite
  for (const { write, body } of entries) {
    const scope = '仅处理当前项目。' + (write ? '只可修改当前项目内的文件。' : '只读分析，不修改文件。') +
      '不切换工作目录、扩大权限、读取凭据或对外发送消息。' + cardPolicy + '\n'
    append(scope + body, write ? 'edit' : 'read', write && lastWrite ? [lastWrite] : [])
    if (write) lastWrite = tasks.at(-1).id
  }
  if (mode === 'team') append('只读汇总各前置任务的结果，核对结论、改动、验证情况和仍待确认的问题。只处理当前项目，不修改文件、读取凭据或对外发送消息。' + cardPolicy,
    'read', tasks.map(t => t.id))
  return { id, title, mode, tasks }
}

async function stoppable(bridge, projects, id) {
  const turn = ownedTurns(await bridge('state'), projects).get(id)
  if (!turn || turn.row.stopping || !['claimed', 'queued', 'unknown'].includes(turn.row.state)) return
  return { id, flowId: turn.flowId, taskId: turn.taskId, createdAt: turn.row.createdAt, title: turn.title, folder: turn.folder }
}

export function createFeishuCommands({ bridge, projects, now = Date.now }) {
  let pending
  function preview(messageId, operation, description) {
    let code
    do { code = String(randomInt(100000, 1000000)) } while (code === pending?.code)
    pending = { code, at: now(), messageId, operation }
    return description + '\n尚未执行。5 分钟内回复「确认 ' + code + '」，或发送「取消」。仅最新预览有效。'
  }

  async function apply(code, messageId) {
    if (!pending) return expired
    if (pending.code !== code || (messageId && pending.messageId === messageId)) return '确认码不匹配，请核对最新预览。'
    const { operation } = pending
    pending = undefined // Consume it before any await, even on an ambiguous failure.
    if (operation.stop) {
      const old = operation.stop
      const current = await stoppable(bridge, projects, old.id)
      if (!current || current.flowId !== old.flowId || current.taskId !== old.taskId ||
          current.createdAt !== old.createdAt) return noStop
      await bridge('stop', { id: old.id })
      return '已请求停止第 ' + old.id + ' 轮。请稍后发送「进度 ' + old.id + '」核对。'
    }
    const { batch, project } = operation
    const current = projectAt(projects, project.name)
    if (!current || current.cwd !== project.cwd || current.dev !== project.dev || current.ino !== project.ino ||
        (batch.tasks.some(t => t.access === 'edit') && !current.write)) {
      return '项目目录或写入授权已变更，未派发。请在本机核对后重新发送。'
    }
    await bridge('batch', batch)
    return '已提交「' + batch.title + '」，共 ' + batch.tasks.length + ' 步。分配轮次后，发送「状态」查看编号。'
  }

  async function handle(input, messageId) {
    if (typeof input !== 'string' || input.length > 8192 || !input.isWellFormed() ||
        /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/.test(input)) return ''
    const text = input.trim().replace(/\r\n?/g, '\n')
    const time = now()
    if (pending && (time < pending.at || time - pending.at >= ttl)) pending = undefined
    if (text === '帮助') return help
    if (text === '项目') {
      const names = approved(projects).map(p => p.name + (p.allowWrite === true ? ' · 可写入' : ' · 只读'))
      return names.length ? ['已授权项目', ...names].join('\n') : noProject
    }
    if (text === '状态') return status(await bridge('state'), projects)
    if (text === '待办') return cards(await bridge('state'))
    const decision = text.match(/^(确认|取消)(?:[ \t]+(\d{6}))?$/)
    if (decision) {
      const [, action, code] = decision
      if (action === '确认') {
        if (!code) return '请按最新预览回复「确认 六位码」。'
        try { return await apply(code, messageId) }
        catch { return '未能确认操作结果。请先查看「状态」或本机控制台，避免重复派发。' }
      }
      if (!pending) return expired
      if (code && pending.code !== code) return '取消码不匹配，请核对最新预览。'
      pending = undefined
      return '已取消预览，未执行。'
    }
    const query = text.match(/^(进度|停止)[ \t]+#?([1-9]\d*)$/)
    if (query) {
      const id = Number(query[2])
      if (!positive(id) || !positive(id + 1)) return '轮次编号无效。'
      if (query[1] === '进度') return progress(bridge, id)
      const stop = await stoppable(bridge, projects, id)
      if (!stop) return noStop
      return preview(messageId, { stop }, '准备停止「' + stop.title + '」第 ' + id + ' 轮。\n目录 · ' + stop.folder +
        '\n已发生的修改不会回滚。执行端失联时只能结束中台记录。')
    }
    if (!/^(只读|写入|协作)[ \t]+/.test(text)) return ''
    const job = parseJob(text, projects)
    if (typeof job === 'string') return job
    const batch = makeBatch(job, await bridge('settings'))
    if (!batch) return '本机模型配置不可用，请在控制台核对后再试。'
    const first = batch.tasks[0]
    const model = first.model ? '固定当前模型' : '模型跟随 Codex'
    const effort = first.effort ? '固定当前推理强度' : '推理强度跟随 Codex'
    return preview(messageId, { batch, project: job.project }, [
      '派单预览 · ' + batch.title,
      '目录 · ' + job.project.folder,
      '只读 ' + (batch.tasks.length - job.writes) + ' 步 · 写入 ' + job.writes + ' 步' +
        (batch.mode === 'team' ? '（含只读汇总）' : ''),
      ...(job.writes ? ['允许修改项目文件。' + (job.writes > 1 ? '组内写入将依次执行。' : '')] : []),
      model + '，' + effort + '。执行将使用 Codex 额度。'
    ].join('\n'))
  }

  // Keep slow read-only previews in message order and consume each decision once.
  let queue = Promise.resolve()
  return async (text, messageId) => {
    const reply = queue.then(() => handle(text, messageId)).catch(() => notReady)
    queue = reply
    return reply
  }
}
