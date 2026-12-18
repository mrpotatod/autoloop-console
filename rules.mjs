import { createHash, randomUUID } from 'node:crypto'
import { lstatSync, readFileSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const tag = 'autoloop-console-v1'
const suffix = id => ' · ' + id.slice(0, 8)
const hash = data => createHash('sha256').update(JSON.stringify(data)).digest('hex').slice(0, 16)
const agentId = agent => 'console-' + hash(agent)
const localPath = path => /^[a-z]:[\\/]/i.test(path) && !/[\x00-\x1f:*?"<>|]/.test(path.slice(2))
const instructionsHeading = '\n\n【本条定时任务的长期要求】\n每次执行都遵守以下要求。与此前会话中的偏好冲突时，以本轮要求为准。\n'

function fail(message, status = 400) {
  throw Object.assign(new Error(message), { status })
}

// Match the hub's own worker as the upstream doctor does. A rules file can
// include other machines, even under the conventional "codex" ID. Generated
// task agents are not evidence that the user's local Codex is still configured.
export function resolveLocalCodex(config, rules) {
  const validId = value => typeof value === 'string' && /^[a-z][a-z0-9-]*$/.test(value)
  const candidates = Object.entries(rules?.agents ?? {}).filter(([id, agent]) =>
    validId(id) && !/^console-[0-9a-f]{16}$/.test(id) && agent?.use === 'codex' && validId(agent.worker))
  const worker = config?.worker?.name
  if (!validId(worker)) {
    const multiple = new Set(candidates.map(([, agent]) => agent.worker)).size > 1
    fail((multiple ? '有多个 Codex 执行端，无法确定本机。' : '未找到本机执行端标识。') +
      '请检查 config.json 的 worker.name，并运行 agent-autoloop doctor。', 409)
  }
  const local = candidates.filter(([, agent]) => agent.worker === worker).map(([id]) => id)
  if (!local.length) {
    fail('未找到本机 Codex。请在 rules.json 的 agents 中配置 use 为 codex、worker 为 ' +
      worker + ' 的执行端，再运行 agent-autoloop check。', 409)
  }
  // Only the worker is used to create tasks. Do not inherit another entry's
  // executable, fallback, access, or any other settings from its definition.
  return { id: local.includes('codex') ? 'codex' : local.sort()[0], worker }
}

function directory(path) {
  if (!localPath(path)) fail('请指定带盘符的本机绝对路径。')
  try {
    const actual = realpathSync.native(path)
    if (localPath(actual) && statSync(actual).isDirectory()) return actual
  } catch {}
  fail('工作目录不存在、无法访问或指向网络位置。')
}

function scheduleOptions(resume, instructions) {
  if (typeof resume !== 'boolean') fail('请选择是否续用上次会话。')
  if (typeof instructions !== 'string' || !instructions.isWellFormed() || instructions.includes('\0') || instructions.length > 2000) {
    fail('长期要求必须为文字，最多 2000 个字符。')
  }
  return { resume, instructions: instructions.trim() }
}

// Keep the prompt boundary in the fingerprinted tags. A user can type the same
// heading in the original prompt or in the instructions without losing text.
// Initial submission is deterministic. Each later edit gets a fresh revision,
// including an edit that restores the previous contents.
function scheduledRule(body, id, { resume, instructions }, edit = false) {
  const prompt = body.prompt + (instructions ? instructionsHeading + instructions : '')
  if (prompt.length > 12000) fail('任务指令、长期要求和自动添加的标题合计不能超过 12000 个字符。')
  const rule = { ...body, prompt }
  if (resume) rule.resume = true
  else delete rule.resume
  const meta = 'schedule-v1:' + body.prompt.length + (edit ? ':' + randomUUID() : '')
  return { ...rule, tags: [tag, id, hash([rule, meta]), meta] }
}

function validate(input, models) {
  if (!input || typeof input !== 'object') fail('请填写任务内容。')
  const { id, prompt, cwd, title = '', access, model = '', effort = '', cron = '' } = input
  if ([id, prompt, cwd, title, model, effort, cron].some(s => typeof s !== 'string' || !s.isWellFormed() || s.includes('\0'))) {
    fail('任务参数格式无效。')
  }
  if (!uuid.test(id)) fail('提交编号无效，请刷新页面。')
  if (!prompt.trim() || prompt.length > 12000) fail('任务指令不能为空，最多 12000 个字符。')
  if (title.length > 80) fail('任务名称最多 80 个字符。')
  if (!['read', 'edit'].includes(access)) fail('请选择只读或工作目录内编辑。')
  if (cron.length > 160 || (cron && !cron.trim())) fail('请填写有效的五段式 cron 表达式。')
  const options = scheduleOptions(input.resume === undefined ? false : input.resume,
    input.instructions === undefined ? '' : input.instructions)
  if (!cron && (options.resume || options.instructions)) fail('只有定时任务可以设置续用会话和长期要求。')
  const eligible = model ? models.filter(entry => entry.id === model) : models
  if (model && !eligible.length) fail('请选择可用的 Codex 模型。')
  if (effort && !eligible.some(entry => entry.efforts.includes(effort))) fail('此模型不支持所选推理强度。')
  const short = title.trim() || [...prompt.trim().split(/[\r\n]/, 1)[0]].slice(0, 30).join('')
  return {
    id, title: short.replace(/[\x00-\x1f\x7f]/g, ' '), prompt: prompt.trim(),
    cwd: directory(cwd.trim()), access, model, effort, cron: cron.trim(), ...options
  }
}

// Rules survive the first turn so Autoloop can resume them after a card or a timer.
// If a user later edits a managed rule or agent, leave that entry to the user.
function identify(rule, agents) {
  if (rule.tags?.[0] !== tag) return
  const { tags: [, id, fingerprint, meta], ...body } = rule
  const agent = agents[rule.to]
  if (!uuid.test(id) || !rule.name.endsWith(suffix(id)) || !agent || rule.to !== agentId(agent)) return
  const { name, prompt, cwd, when } = rule
  const { model = '', effort = '', access } = agent
  const cron = when.cron ?? ''
  const item = { name, title: name.slice(0, -suffix(id).length), prompt, cwd, model, effort, access, cron, kind: cron ? 'schedule' : 'once' }
  let instructions = ''
  if (meta === undefined) {
    if (hash(body) !== fingerprint) return
  } else {
    if (!cron || rule.tags.length !== 4 || hash([body, meta]) !== fingerprint || !prompt) return
    const [, size, version] = /^schedule-v1:([1-9]\d{0,4})(?::(.+))?$/.exec(meta) ?? []
    const length = Number(size)
    if (!size || (version && !uuid.test(version)) || length > prompt.length || prompt.length > 12000) return
    item.prompt = prompt.slice(0, length)
    if (length !== prompt.length) {
      if (!prompt.startsWith(instructionsHeading, length)) return
      instructions = prompt.slice(length + instructionsHeading.length)
      if (!instructions.trim() || instructions.length > 2000) return
    }
  }
  return cron ? { ...item, resume: rule.resume === true, instructions, revision: fingerprint } : item
}

function entriesFor(task, worker) {
  const { title, id, prompt, cwd, access, model, effort, cron } = task
  const agent = { name: 'Codex · 控制台', use: 'codex', worker, access, ...(model && { model }), ...(effort && { effort }) }
  const when = cron ? { cron } : { source: 'local', types: ['console.' + id] }
  const rule = { name: title + suffix(id), when, to: agentId(agent), cwd, prompt }
  if (cron && (task.resume || task.instructions)) return { agent, rule: scheduledRule(rule, id, task) }
  rule.tags = [tag, id, hash(rule)]
  return { agent, rule }
}

function replace(file, contents, beforeRename) {
  const temporary = file + '.' + randomUUID() + '.tmp'
  writeFileSync(temporary, contents, { mode: 0o600, flag: 'wx', flush: true })
  try {
    beforeRename?.()
    renameSync(temporary, file)
  } catch (error) {
    try { unlinkSync(temporary) } catch {}
    throw error
  }
}

export function createRules({ home, app = join(home, 'app'), models, state, run }) {
  // Import only the pure parser. host/runtime.ts would also open the live database.
  const { parseRules } = createRequire(import.meta.url)(join(app, 'protocol', 'rules.ts'))
  const file = join(home, 'rules.json')
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone
  function localCodex(data) {
    let config
    try { config = JSON.parse(readFileSync(join(home, 'config.json'), 'utf8').replace(/^\uFEFF/, '')) }
    catch { fail('无法读取 config.json，请检查本机 Autoloop 安装并运行 agent-autoloop doctor。', 409) }
    return resolveLocalCodex(config, data)
  }
  function read() {
    if (!lstatSync(file).isFile()) fail('rules.json 必须是普通文件。', 409)
    const raw = readFileSync(file, 'utf8')
    // The parser adds defaults and a reserved schedule source. Never write its result back.
    try { parseRules(raw, Date.now(), timezone) }
    catch { fail('现有 rules.json 校验失败，请运行 agent-autoloop check 查看原因。', 409) }
    return { raw, data: JSON.parse(raw.replace(/^\uFEFF/, '')) }
  }

  function save({ raw, data }, verify) {
    const next = JSON.stringify(data, null, 2) + '\n'
    try { parseRules(next, Date.now(), timezone) }
    catch (error) { fail(error.message) }
    const unchanged = () => {
      if (readFileSync(file, 'utf8') !== raw) fail('规则文件已在别处更改，请刷新后再试。', 409)
      verify?.()
    }
    unchanged()
    replace(join(home, 'rules.console.bak'), raw)
    replace(file, next, unchanged)
  }

  async function online() {
    try {
      const snapshot = await state()
      if (Array.isArray(snapshot.lines) && Array.isArray(snapshot.runs) && Array.isArray(snapshot.cards)) return snapshot
    } catch {}
    fail('无法读取中台状态，请确认 Autoloop 在线。', 503)
  }

  async function waitFor(rule, worker) {
    const deadline = Date.now() + 15000
    do {
      const snapshot = await online().catch(() => null)
      if (snapshot) {
        const line = snapshot.lines.find(item => item.name === rule.name)
        if (!worker && !line) return
        if (worker && line?.agent === rule.to && JSON.stringify(line.tags) === JSON.stringify(rule.tags)) {
          if (snapshot.agents && !snapshot.agents.some(a => a.id === rule.to && a.use === 'codex' &&
            a.worker === worker && !a.program && !a.fallback)) {
            fail('中台已加载的执行端配置与本机不一致，请检查 rules.json 和 agent-autoloop doctor。', 409)
          }
          return
        }
      }
      await sleep(250)
    } while (Date.now() < deadline)
    fail('规则文件已更新，中台尚未确认。请先刷新检查，避免重复提交。', 504)
  }

  async function submit(input) {
    const task = validate(input, models())
    const config = read()
    const { rules, agents } = config.data
    const { id, worker } = localCodex(config.data)
    const verifyWorker = () => {
      if (localCodex(config.data).worker !== worker) fail('本机执行端已变更，请刷新后再试。', 409)
    }
    const { agent, rule } = entriesFor(task, worker)
    const { name, to } = rule
    const result = { name, title: task.title }
    const snapshot = await online()
    if (snapshot.agents && !snapshot.agents.some(a => a.id === id && a.worker === worker && a.use === 'codex')) {
      fail('中台的本机 Codex 配置与规则文件不一致。请运行 agent-autoloop check，等待规则加载后再试。', 409)
    }
    const prior = rules.find(entry => entry.tags?.[0] === tag && entry.tags[1] === task.id)
    if (prior) {
      if (!identify(prior, agents) || prior.tags[2] !== rule.tags[2]) fail('提交编号已被其他任务使用。', 409)
      if (task.cron) {
        await waitFor(rule, worker)
        return result
      }
      const previous = snapshot.runs.find(row => row.rule === name)
      if (previous) return { ...result, run: previous.id }
      fail('已保存同一任务，未重复执行。请先检查运行记录。', 409)
    }
    if (rules.some(entry => entry.name === name) || snapshot.lines.some(line => line.name === name)
      || snapshot.runs.some(row => row.rule === name)) {
      fail('任务名称冲突，请使用新的名称。', 409)
    }
    if (agents[to] && agentId(agents[to]) !== to) fail('Agent 名称冲突，请检查规则。', 409)
    agents[to] ??= agent
    rules.push(rule)
    save(config, verifyWorker)
    await waitFor(rule, worker)
    if (task.cron) return result
    const latest = read().data
    if (!latest.rules.some(entry => entry.name === name && entry.tags?.[2] === rule.tags[2] && identify(entry, latest.agents))) {
      fail('规则在加载期间被修改，未执行。', 409)
    }
    verifyWorker()
    try { return { ...result, run: (await run(name)).run } }
    catch { fail('任务已保存，未确认是否入队。请先查看运行记录，避免重复执行。', 503) }
  }

  function checkUnused({ runs, cards, timers = [] }, name) {
    if (runs.some(row => row.rule === name && ['queued', 'claimed', 'unknown'].includes(row.state))
      || cards.some(card => card.rule === name) || timers.some(timer => timer.rule === name)) {
      fail('此任务还有未结束的轮次、卡片或复查，请先处理。', 409)
    }
  }

  async function updateSchedule({ name, revision, resume, instructions } = {}) {
    const options = scheduleOptions(resume, instructions)
    const config = read()
    const { rules, agents } = config.data
    const rule = rules.find(entry => entry.name === name)
    const item = rule && identify(rule, agents)
    if (item?.kind !== 'schedule') fail('只能修改由控制台创建且未经外部改动的定时任务。', 409)
    if (revision !== item.revision) fail('定时任务已在别处修改，请刷新后重新核对。', 409)
    const { worker } = localCodex(config.data)
    const agent = agents[rule.to]
    const verifyWorker = () => {
      if (agent.worker !== worker || agent.use !== 'codex' || agent.program || agent.fallback ||
        localCodex(config.data).worker !== worker) fail('本机执行端已变更，请刷新后再试。', 409)
    }
    verifyWorker()
    const { tags, ...body } = rule
    const next = scheduledRule({ ...body, prompt: item.prompt }, tags[1], options, true)
    const snapshot = await online()
    const line = snapshot.lines.find(entry => entry.name === name)
    if (line?.agent !== rule.to || JSON.stringify(line.tags) !== JSON.stringify(tags) ||
      !Array.isArray(snapshot.timers) || !snapshot.agents?.some(a => a.id === rule.to && a.use === 'codex' &&
        a.worker === worker && !a.program && !a.fallback)) {
      fail('中台和本机的定时任务状态尚未同步，请刷新后再试。', 409)
    }
    checkUnused(snapshot, name)
    if (item.instructions === options.instructions && item.resume === options.resume) {
      verifyWorker()
      if (read().raw !== config.raw) fail('规则文件已在别处更改，请刷新后再试。', 409)
      return item
    }
    rules[rules.indexOf(rule)] = next
    save(config, verifyWorker)
    await waitFor(next, worker)
    const latest = read().data
    const saved = latest.rules.find(entry => entry.name === name)
    const result = saved && identify(saved, latest.agents)
    if (result?.revision !== next.tags[2]) fail('定时任务在加载期间被修改，请刷新后核对。', 409)
    verifyWorker()
    return result
  }

  async function remove(name) {
    const config = read()
    const { rules, agents, elsewhere = [] } = config.data
    const rule = rules.find(item => item.name === name)
    if (!rule || !identify(rule, agents)) fail('仅能移除由控制台创建且未经外部修改的规则。', 409)
    checkUnused(await online(), name)
    rules.splice(rules.indexOf(rule), 1)
    if (![...rules, ...elsewhere].some(item => item.to === rule.to)
      && !Object.values(agents).some(item => item.fallback === rule.to)) delete agents[rule.to]
    save(config)
    await waitFor(rule)
    return { name }
  }

  // Include the hub acknowledgement in each transaction so retries cannot race the first run.
  let pending = Promise.resolve()
  function serialize(fn) {
    const job = pending.then(fn)
    pending = job.catch(() => {})
    return job
  }
  return {
    list() {
      const { rules, agents } = read().data
      return rules.map(rule => identify(rule, agents)).filter(Boolean)
    },
    submit: task => serialize(() => submit(task)),
    updateSchedule: options => serialize(() => updateSchedule(options)),
    remove: name => serialize(() => remove(name))
  }
}
