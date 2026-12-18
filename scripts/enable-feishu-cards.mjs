// Only this local CLI can opt in to installing the official channel. Never
// forward subprocess output: it may contain a key, a personal ID or a card.
import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, lstatSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join, relative } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { promisify } from 'node:util'
import { standardLayout } from '../doctor.mjs'
import { windowsDriver } from '../service.mjs'

const exec = promisify(execFile)
const defaultRoot = join(homedir(), '.agent-autoloop')
const hash = value => createHash('sha256').update(value).digest('hex')
const json = raw => JSON.parse(raw.replace(/^\uFEFF/, ''))
const format = value => JSON.stringify(value, null, 2) + '\n'
const keyPattern = /^[\w-]{43}$/
class Notice extends Error {}
function requireTrue(ok, message) { if (!ok) throw new Notice(message) }
function local(path, dir = false) {
  const stat = lstatSync(path)
  if (relative(path, realpathSync.native(path)) || !(dir ? stat.isDirectory() : stat.isFile())) throw Error()
  return path
}
const read = path => readFileSync(local(path), 'utf8')
const write = (path, bytes) => writeFileSync(path, bytes, {flag:'wx', mode:0o600, flush:true})
function replace(dir, file, before, after) {
  const tmp = join(dir, randomUUID()+'.tmp')
  write(tmp, after)
  try {
    requireTrue(read(file) === before, '文件已被其他程序修改，已停止。')
    renameSync(tmp, file)
  } finally { if (existsSync(tmp)) unlinkSync(tmp) }
}

function production() {
  const root = defaultRoot
  requireTrue(process.platform === 'win32' && standardLayout(root) && isAbsolute(process.env.LOCALAPPDATA || ''),
    '仅支持 Windows 当前用户的默认 Autoloop 安装。')
  const app = join(root, 'app'), cli = join(app, 'bin', 'agent-autoloop.ts')
  const lark = join(process.env.LOCALAPPDATA, 'AutoloopConsole', 'lark-cli', '1.0.101', 'lark-cli.exe')
  const service = windowsDriver(root, app, join(root, 'console-private'))
  const env = {...process.env, AGENT_AUTOLOOP_HOME:root, AGENT_AUTOLOOP_RULES:join(root,'rules.json')}
  const options = {cwd:root, env, windowsHide:true, timeout:25000, maxBuffer:1024*1024}
  return {
    root, lark, ...service,
    async cli(...args) {
      const result = await exec(process.execPath, ['--disable-warning=ExperimentalWarning',local(cli),...args], options)
      return result.stdout.trim()
    },
    async larkJson(...args) { return json((await exec(local(lark), args, options)).stdout) },
    async state({url, owner}) {
      const response = await fetch(new URL('/v1/state', url), {redirect:'error', signal:AbortSignal.timeout(3500),
        headers:{authorization:'Bearer '+owner}})
      if (!response.ok) throw Error()
      return response.json()
    },
    async keyHash() {
      // Official key list imports the writable runtime. Query just this slot in
      // the v1.13 projection instead, failing closed on an unfamiliar schema.
      const {DatabaseSync} = await import('node:sqlite')
      const db = new DatabaseSync(local(join(root, 'hub.db')), {readOnly:true})
      try {
        const row = db.prepare("SELECT json_extract(data,'$.hash') AS hash FROM projections WHERE collection='keys' AND key='channel:feishu'").get()
        if (row && !/^[a-f0-9]{64}$/.test(row.hash)) throw Error()
        return row?.hash
      } finally { db.close() }
    }
  }
}

async function preflightLark(driver, binding) {
  const {appId, ownerId, profile, enabled} = binding
  requireTrue(enabled === true && profile === 'autoloop' && typeof appId === 'string' && /^cli_[\w-]{1,128}$/.test(appId) &&
    typeof ownerId === 'string' && /^ou_[\w-]{1,128}$/.test(ownerId), '请先完成本人飞书账号绑定。')
  // The official adapter does not pass --profile and must resolve the same app.
  for (const prefix of [[], ['--profile', profile]]) {
    let status
    try { status = await driver.larkJson(...prefix, 'auth', 'status', '--json') } catch {}
    requireTrue(status?.appId === appId && status.brand === 'feishu' && status.identities?.bot?.available === true &&
      (!status.identities.user?.openId || status.identities.user.openId === ownerId),
    '默认飞书应用、autoloop 配置或当前账号与本人绑定不一致。')
  }
  let dry
  try { dry = await driver.larkJson('event','consume','card.action.trigger','--as','bot','--dry-run') } catch {}
  requireTrue(dry?.data?.decision?.status === 'ready', '飞书卡片回调尚未就绪，请检查应用权限和长连接订阅。')
}

async function apply(enable, d) {
  const {root, lark} = d
  const data = join(root,'console-data'), dir = join(root,'console-private')
  const binding = join(data,'feishu.json'), workflows = join(data,'workflows.json')
  const config = join(root,'config.json'), rules = join(root,'rules.json')
  const lock = join(dir,'feishu-cards.lock')
  function checkLayout() {
    local(root,true)
    local(data,true)
    local(join(root,'app','plugins','feishu','channel.ts'))
    requireTrue(!existsSync(join(root,'plugins','feishu','channel.ts')), '本机存在同名自定义插件，不能启用官方飞书通道。')
  }
  checkLayout()
  const bound = read(binding), who = json(bound)
  await preflightLark(d, who)
  const before = read(config), original = read(rules)
  const cfg = json(before), book = json(original)
  requireTrue(/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/?$/.test(cfg.url) &&
    cfg.url.replace(/\/$/,'') === 'http://'+cfg.hub?.listen && cfg.owner && cfg.worker?.name && cfg.worker.key &&
    cfg.channels?.desktop?.key && book.channels?.desktop?.name && Array.isArray(book.rules),
  '请检查本机中台、接单程序及桌面通道配置。')
  const existing = cfg.channels.feishu, entry = book.channels.feishu
  const hasKey = Object.hasOwn(cfg.channels,'feishu')
  const currentHash = await d.keyHash()
  requireTrue(!Object.entries(cfg.channels).some(([id,c]) => id !== 'feishu' && c.use === 'feishu') &&
    (hasKey ? typeof existing?.key === 'string' && keyPattern.test(existing.key) &&
      currentHash === hash(existing.key) && existing.user === who.ownerId &&
      existing.lark === lark && (existing.use ?? 'feishu') === 'feishu' : currentHash === undefined) &&
    (!Object.hasOwn(book.channels,'feishu') || (entry?.name && entry.links !== true &&
      Array.isArray(entry.answerers) && entry.answerers.length === 1 && entry.answerers[0] === who.ownerId)),
  '已有飞书通道、接收人或密钥不匹配，已停止以免覆盖。')
  const validateTask = async () => {
    try { await d.check() } catch { throw new Notice('无法确认当前用户的普通权限 Autoloop 登录任务正在运行。') }
  }
  await validateTask()
  const pid = d.pid()
  await d.cli('check',rules)
  function unchanged(c = before, r = original) {
    checkLayout()
    requireTrue(read(binding) === bound && read(config) === c && read(rules) === r,
      '绑定或配置已被其他程序修改，已停止。')
  }
  async function idle() {
    const state = await d.state(cfg)
    const flows = existsSync(workflows) ? json(read(workflows)) : []
    const ended = t => ['done','failed','blocked','cancelled'].includes(t.status)
    requireTrue(['running','queued','unknown'].every(k => state?.totals?.[k] === 0) &&
      Array.isArray(flows) && flows.every(f => ended(f) && Array.isArray(f.tasks) && f.tasks.every(ended)),
    '中台或控制台任务组尚未空闲，请稍后重试。')
    return state
  }
  const online = s => s?.channels?.some(c => c.id === 'feishu' && c.online === true)
  const current = await idle()
  unchanged()
  const addDefault = book.defaultChannels && !book.defaultChannels.includes('feishu')
  book.channels.feishu ??= {name:'飞书', answerers:[who.ownerId]}
  if (addDefault) book.defaultChannels.push('feishu')
  const candidate = entry && !addDefault ? original : format(book)
  if (existing && original === candidate && online(current)) return '本人飞书卡片通道已在线，无需更改。'
  if (!enable) return '检查通过，尚未启用。确认后使用 --enable 启用本人飞书卡片通道。'

  await d.prepare()
  local(dir,true)
  const id = randomUUID(), draft = join(dir,'rules.feishu.'+id+'.json')
  requireTrue(!existsSync(lock), '已有飞书通道安装正在进行，请检查后再试。')
  write(lock,id)
  let generated, creating = false, next = before, restarted = false, wroteConfig = false, wroteRules = false
  async function guard(c, r, expectedHash) {
    await validateTask()
    requireTrue(await d.keyHash() === expectedHash, '通道密钥已被其他程序修改，已停止。')
    await idle()
    unchanged(c,r)
    requireTrue(d.pid() === pid, '中台进程已变化，请重试。')
  }
  async function confirm(oldPid, cards) {
    for (let i=0; i<24; i++) {
      try {
        if (d.pid() !== oldPid) {
          const state = await d.state(cfg)
          if (state?.totals && (!cards || online(state))) return
        }
      } catch {}
      await (d.wait || wait)(900)
    }
    throw Error()
  }
  try {
    write(draft,candidate)
    await d.cli('check',draft)
    await guard(before,original,currentHash)
    write(join(dir,'config.feishu.'+id+'.bak'),before)
    write(join(dir,'rules.feishu.'+id+'.bak'),original)
    if (!hasKey) {
      creating = true
      generated = await d.cli('key','new','channel','feishu')
      if (!keyPattern.test(generated) || await d.keyHash() !== hash(generated)) throw Error()
      cfg.channels.feishu = {key:generated, user:who.ownerId, lark}
      next = format(cfg)
      replace(dir,config,before,next)
      wroteConfig = true
    }
    if (candidate !== original) {
      replace(dir,rules,original,candidate)
      wroteRules = true
    }
    await preflightLark(d,who)
    await guard(next,candidate,hash(cfg.channels.feishu.key))
    restarted = true
    await d.restart()
    await confirm(pid,true)
    await validateTask()
    if (await d.keyHash() !== hash(cfg.channels.feishu.key)) throw Error()
    unchanged(next,candidate)
    return '本人飞书卡片通道已上线，桌面通道和原有规则已保留。'
  } catch (err) {
    let restored = true
    for (const [changed,file,after,prior] of [[wroteRules,rules,candidate,original],[wroteConfig,config,next,before]]) {
      if (changed) try { replace(dir,file,after,prior) } catch { restored = false }
    }
    try {
      // A timed-out "key new" may have committed. Never revoke a key unless
      // we captured it and its digest still matches the current registration.
      if (creating) {
        if (generated && read(config) === before && await d.keyHash() === hash(generated)) {
          await d.cli('key','remove','channel','feishu')
        }
        if (await d.keyHash() !== undefined) restored = false
      }
      if (restarted && restored) {
        const currentPid = d.pid()
        await validateTask()
        if (currentPid !== pid) {
          await idle()
          unchanged()
          if (d.pid() !== currentPid) throw Error()
          await d.restart()
          await confirm(currentPid,false)
        } else if (!(await d.state(cfg))?.totals) throw Error()
      }
    } catch { restored = false }
    requireTrue(restored, '启用未完成，部分状态未能安全恢复。请核对现有配置及 console-private 中的备份。')
    if (err instanceof Notice) throw err
    throw new Notice('飞书卡片未启用，已保留或恢复原配置。请检查中台和飞书连接。')
  } finally {
    if (existsSync(draft)) unlinkSync(draft)
    if (read(lock) === id) unlinkSync(lock)
  }
}

// Driver injection is only for isolated tests. The CLI accepts no path or command overrides.
export async function runCards(args = [], driver) {
  requireTrue(args.length === 0 || (args.length === 1 && ['--check','--enable'].includes(args[0])),
    '使用 --check 检查或 --enable 启用。')
  try { return await apply(args[0] === '--enable', driver || production()) }
  catch (err) {
    if (err instanceof Notice) throw err
    throw new Notice('无法安全检查或启用飞书卡片，请检查本人绑定、本机中台及安装目录。')
  }
}

if (import.meta.main ?? (process.argv[1] && realpathSync.native(process.argv[1]).toLowerCase() === import.meta.filename.toLowerCase())) {
  try { console.log(await runCards(process.argv.slice(2))) }
  catch (err) { console.error(err.message); process.exitCode = 1 }
}
