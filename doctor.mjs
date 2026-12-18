// Read-only preflight. No service, login, plugin or installed CLI is launched.
import { readFileSync, readdirSync } from 'node:fs'
import { get } from 'node:http'
import { homedir } from 'node:os'
import { join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { resolveLocalCodex } from './rules.mjs'

const defaultHome = join(homedir(), '.agent-autoloop')
const read = file => readFileSync(file, 'utf8').replace(/^\uFEFF/, '')
const json = file => JSON.parse(read(file))
const filled = s => typeof s === 'string' && !!s.trim()
const tag = /^v\d{1,5}\.\d{1,5}\.\d{1,5}$/

// True only when both Autoloop overrides are absent or resolve to the paths
// the console uses. path.relative resolves paths and ignores case on Windows.
// This check is lexical: no files are opened and links are not followed.
export function standardLayout(root, env = process.env) {
  const matches = (value, target) => value === undefined ||
    (typeof value === 'string' && relative(target, value) === '')
  return matches(env.AGENT_AUTOLOOP_HOME, root) &&
    matches(env.AGENT_AUTOLOOP_RULES, join(root, 'rules.json'))
}

// Official installs check out a detached release tag. package.json normally
// omits the version. A missing tag does not rule out a compatible source copy.
function release(app, pkg) {
  if (tag.test('v' + pkg.version)) return 'v' + pkg.version
  const git = join(app, '.git')
  try {
    const head = read(join(git, 'HEAD')).trim()
    if (!/^[a-f0-9]{40,64}$/.test(head)) return ''
    try {
      for (const line of read(join(git, 'packed-refs')).split(/\r?\n/)) {
        const prefix = head + ' refs/tags/'
        if (line.startsWith(prefix) && tag.test(line.slice(prefix.length))) return line.slice(prefix.length)
      }
    } catch {}
    const tags = join(git, 'refs', 'tags')
    for (const name of readdirSync(tags)) {
      if (tag.test(name) && read(join(tags, name)).trim() === head) return name
    }
  } catch {}
  return ''
}

// Use a literal loopback host, never a proxy, a redirect or an untrusted URL.
// Only the response schema and the worker's availability leave this function.
function probe(port, owner, agent, timeoutMs) {
  return new Promise(done => {
    const req = get({
      hostname: '127.0.0.1', port, path: '/v1/state', agent: false,
      signal: AbortSignal.timeout(timeoutMs), headers: { authorization: 'Bearer ' + owner }
    }, async res => {
      if (res.statusCode !== 200) {
        res.destroy()
        return done([401, 403].includes(res.statusCode) ? 'auth' : 'incompatible')
      }
      try {
        let bytes = 0
        const chunks = []
        for await (const chunk of res) {
          bytes += chunk.length
          if (bytes > 16 * 1024 * 1024) return done('incompatible')
          chunks.push(chunk)
        }
        const s = JSON.parse(Buffer.concat(chunks).toString('utf8'))
        if (!['agents', 'runs', 'lines', 'cards', 'channels', 'timers', 'recentCards'].every(k => Array.isArray(s?.[k])) ||
            !s.spending?.today || !s.spending.week || !s.totals) return done('incompatible')
        const current = s.agents.find(a => a?.id === agent.id && a.use === 'codex' && a.worker === agent.worker)
        done(!current ? 'mismatch' : current.online === true ? 'online' : 'offline')
      } catch { done(req.destroyed && !res.complete ? 'unreachable' : 'incompatible') }
    })
    req.on('error', () => done('unreachable'))
  })
}

export async function diagnose({
  root = resolve(process.env.AGENT_AUTOLOOP_HOME || defaultHome),
  app = join(root, 'app'), timeoutMs = 3500
} = {}) {
  const checks = []
  let version = ''
  const add = (id, label, status, message, fix) => checks.push({ id, label, status, message, ...(fix && { fix }) })
  const report = () => ({ ok: !checks.some(c => c.status === 'error'), version, checks })
  if (parseInt(process.versions.node) < 24) {
    add('node', 'Node.js', 'error', '需要 Node.js 24 或更高版本。', '安装新版 Node.js 后重新打开终端。')
    return report()
  }
  add('node', 'Node.js', 'ok', process.versions.node)
  if (relative(defaultHome, root)) {
    add('home', '安装位置', 'warn', '正在检查自定义目录。', 'Windows 控制台安装器要求使用当前用户的默认目录。')
  } else if (!standardLayout(root)) {
    add('home', '安装位置', 'error', '控制台与中台的安装目录或规则文件路径不一致。', '请核对 AGENT_AUTOLOOP_HOME 和 AGENT_AUTOLOOP_RULES。控制台只支持当前用户的 .agent-autoloop 目录及其中的 rules.json。')
    return report()
  } else add('home', '安装位置', 'ok', '当前用户的 .agent-autoloop 目录。')

  try {
    const pkg = json(join(app, 'package.json'))
    if (pkg?.name !== 'agent-autoloop') throw Error()
    version = release(app, pkg)
    for (const [file, names] of [
      ['bin/agent-autoloop.ts', []], ['plugins/codex/agent.ts', []],
      ['protocol/rules.ts', ['parseRules']], ['cli/why.ts', ['formatWhy']],
      ['kernel/cron.ts', ['parseCron', 'nextRun', 'describeCron']]
    ]) {
      const source = read(join(app, file))
      if (!source.trim() || names.some(name => !source.includes(name))) throw Error()
    }
    add('app', 'Agent Autoloop', version ? 'ok' : 'warn', version || '发现所需模块，未识别发行标签。')
  } catch {
    add('app', 'Agent Autoloop', 'error', '官方程序缺失或不完整。', '按官方 INSTALL.md 安装或更新 Agent Autoloop，并选择 Codex。')
    return report()
  }
  let config, port
  try {
    config = json(join(root, 'config.json'))
    const match = typeof config?.url === 'string' && /^http:\/\/127\.0\.0\.1:([1-9]\d{0,4})\/?$/.exec(config.url)
    if (!match || Number(match[1]) > 65535 || config.hub?.listen !== '127.0.0.1:' + match[1] ||
        !filled(config.owner) || !/^[!-~]+$/.test(config.owner) ||
        !filled(config.worker?.name) || !filled(config.worker.key)) throw Error()
    port = Number(match[1])
    add('config', '中台配置', 'ok', '本机地址和接单程序配置齐全。')
  } catch {
    add('config', '中台配置', 'error', 'config.json 缺失或不符合本机模式。', '检查 url 与 hub.listen 是否指向同一 127.0.0.1 端口，并核对 owner 和 worker。不要粘贴密钥。')
    return report()
  }
  let agent
  try {
    const rules = json(join(root, 'rules.json'))
    if (!Array.isArray(rules?.rules) || !filled(rules.sources?.local?.name)) throw Error()
    agent = resolveLocalCodex(config, rules)
    if (!filled(rules.agents[agent.id].name)) throw Error()
    add('rules', '本机规则', 'ok', '已找到 local 来源和匹配的 Codex 接单程序。')
  } catch {
    add('rules', '本机规则', 'error', 'rules.json 缺少兼容的本机配置。', '运行 agent-autoloop check，核对 sources.local 和 use 为 codex 的 Agent，worker 应与 config.json 一致。')
    return report()
  }
  const result = await probe(port, config.owner, agent, timeoutMs).catch(() => 'unreachable')
  const again = '运行 agent-autoloop doctor 检查中台和 Codex 登录状态。'
  switch (result) {
    case 'auth': add('hub', '管理授权', 'error', '中台拒绝了管理凭据。', '请确认当前账户的 config.json 与正在运行的中台属于同一安装。'); break
    case 'incompatible': add('hub', '中台接口', 'error', '状态接口返回异常，已拒绝跳转或不兼容的数据。', '请核对端口，并确认本机中台版本与安装目录一致。'); break
    case 'unreachable': add('hub', '中台连接', 'warn', '暂时无法连接中台，派单前需恢复。', again); break
    case 'mismatch': add('hub', '中台规则', 'error', '在线中台的 Codex 配置与本地不一致。', '请执行 agent-autoloop check，等待规则重新加载后再检查。'); break
    case 'offline': add('hub', '中台连接', 'warn', '管理授权有效，Codex 接单程序暂时离线。', again); break
    case 'online': add('hub', '中台连接', 'ok', '管理授权有效，Codex 接单程序在线。未验证模型登录或额度。'); break
  }
  return report()
}

if (process.argv[1] && !relative(fileURLToPath(import.meta.url), resolve(process.argv[1]))) {
  const args = process.argv.slice(2)
  if (args.length > 1 || (args.length && args[0] !== '--json')) {
    console.error('用法 node doctor.mjs [--json]')
    process.exitCode = 2
  } else {
    const result = await diagnose()
    if (args[0] === '--json') console.log(JSON.stringify(result))
    else for (const c of result.checks) {
      const mark = { ok: '通过', warn: '提醒', error: '失败' }[c.status]
      console.log('[' + mark + '] ' + c.label + '  ' + c.message + (c.fix ? ' ' + c.fix : ''))
    }
    process.exitCode = result.ok ? 0 : 1
  }
}
