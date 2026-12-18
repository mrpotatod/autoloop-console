import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { lstatSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { promisify } from 'node:util'

const exec = promisify(execFile)
const taskName = 'agent-autoloop'
const refused = e => (e?.cause?.code || e?.code) === 'ECONNREFUSED'
const idle = s => ['running', 'queued', 'unknown'].every(k => s?.totals?.[k] === 0)
class CapacityError extends Error {}
const failure = (message, status = 409) => Object.assign(new CapacityError(message), {status})
const quote = s => "'" + s.replaceAll("'", "''") + "'"

// Only the standard per-user installation may interact with Windows Task Scheduler.
// The recovery path deliberately has no command for registering or stopping tasks.
export function windowsDriver(root, app, privateDir) {
  const system = join(process.env.SystemRoot || 'C:\\Windows', 'System32')
  const ps = join(system, 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  const cli = join(app, 'bin', 'agent-autoloop.ts')
  const launcher = join(app, 'host', 'background.js')
  const script = join(app, 'host', 'background.ts')
  const args = '//B //Nologo //E:JScript ' +
    [launcher, process.execPath, '--disable-warning=ExperimentalWarning', script, root].map(s => '"' + s + '"').join(' ')
  function local() {
    if (process.platform !== 'win32' || resolve(root) !== join(homedir(), '.agent-autoloop') ||
        resolve(app) !== join(root, 'app')) throw Error()
    for (const file of [root, app, cli, launcher, script]) {
      if (realpathSync.native(file).toLowerCase() !== resolve(file).toLowerCase()) throw Error()
    }
  }
  async function task(mode) {
    local()
    const check = [
      "$ErrorActionPreference='Stop'",
      '$me=[Security.Principal.WindowsIdentity]::GetCurrent()',
      'if ([Security.Principal.WindowsPrincipal]::new($me).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {throw "elevated"}',
      "$t=Get-ScheduledTask -TaskPath '\\' -TaskName '" + taskName + "'",
      "if ($t.TaskPath -ne '\\' -or $t.TaskName -ne 'agent-autoloop' -or !$t.Settings.Enabled -or @($t.Actions).Count -ne 1) {throw 'task'}",
      "$p=$t.Principal",
      "if ($p.RunLevel -ne 'Limited' -or $p.LogonType -ne 'Interactive' -or !$p.UserId) {throw 'principal'}",
      "if ($p.UserId -ne $me.User.Value -and [Security.Principal.NTAccount]::new($p.UserId).Translate([Security.Principal.SecurityIdentifier]).Value -ne $me.User.Value) {throw 'user'}",
      '$a=$t.Actions[0]',
      "if ($a.Execute -ne " + quote(join(system,'wscript.exe')) + ' -or $a.WorkingDirectory -ne ' + quote(root) +
        ' -or $a.Arguments -ne ' + quote(args) + ") {throw 'action'}"
    ]
    if (mode === 'recover') {
      check.push("if ($t.State -eq 'Ready') { Start-ScheduledTask -InputObject $t; 'started' } else { 'skipped' }")
    } else {
      check.push("if ($t.State -ne 'Running') { throw 'not running' }")
      if (mode === 'prepare') {
        // Never create a credential-bearing temporary file under a permissive inherited ACL.
        check.push(
          '$folder=' + quote(privateDir),
          "if ([IO.Directory]::Exists($folder) -and ([IO.File]::GetAttributes($folder) -band [IO.FileAttributes]::ReparsePoint)) {throw 'link'}",
          '$acl=[Security.AccessControl.DirectorySecurity]::new()',
          '$acl.SetAccessRuleProtection($true,$false)',
          "foreach ($sid in @($me.User,[Security.Principal.SecurityIdentifier]::new('S-1-5-18'))) {" +
          "$acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($sid,'FullControl','ContainerInherit,ObjectInherit','None','Allow'))}",
          '[void][IO.Directory]::CreateDirectory($folder,$acl)',
          '[IO.Directory]::SetAccessControl($folder,$acl)'
        )
      }
    }
    const encoded = Buffer.from(check.join('\r\n'), 'utf16le').toString('base64')
    const result = await exec(ps, ['-NoProfile','-NoLogo','-NonInteractive','-EncodedCommand',encoded],
      {windowsHide:true, timeout:15000, cwd:root})
    return result.stdout.trim() === 'started'
  }
  return {
    check: () => task('check'),
    prepare: () => task('prepare'),
    recover: () => task('recover'),
    pid() {
      const pid = Number(readFileSync(join(root,'up.pid'),'utf8').trim())
      if (!Number.isSafeInteger(pid) || pid < 1) throw Error()
      return pid
    },
    async restart() {
      local()
      const env = {...process.env, AGENT_AUTOLOOP_HOME:root}
      delete env.AGENT_AUTOLOOP_RULES
      await exec(process.execPath, ['--disable-warning=ExperimentalWarning',cli,'service','install'],
        {cwd:root, env, windowsHide:true, timeout:75000})
    }
  }
}

function replace(folder, path, bytes) {
  const tmp = join(folder, randomUUID() + '.tmp')
  try {
    writeFileSync(tmp, bytes, {flag:'wx',mode:0o600,flush:true})
    renameSync(tmp, path)
  } catch {
    try { unlinkSync(tmp) } catch {}
    throw Error()
  }
}

// Driver injection is for isolated tests only. The bridge never takes it from requests.
export function createService({root, app = join(root, 'app'), state}, driver) {
  const dir = join(root, 'console-private')
  const config = join(root, 'config.json')
  const backup = join(dir, 'config.console.bak')
  const service = driver || windowsDriver(root, app, dir)
  const now = service.now || Date.now
  let changing = false, recovering = false, attempts = 0, lastError = '', lastRecovery = null
  let misses = 0, lastMiss = 0, nextTry = 0, backoff = 60000, pending = false
  function read() {
    if (!lstatSync(config).isFile()) throw Error()
    const raw = readFileSync(config,'utf8')
    const data = JSON.parse(raw.replace(/^\uFEFF/,''))
    return {raw, data}
  }
  function localConfig() {
    const current = read()
    const {url,hub,worker,owner} = current.data
    if (!/^http:\/\/127\.0\.0\.1:\d{1,5}\/?$/.test(url) ||
        url.replace(/\/$/,'') !== 'http://' + hub?.listen || !worker?.name || !worker?.key || !owner) throw Error()
    return current
  }
  function info() {
    let capacity = null
    try {
      const n = read().data.worker?.capacity ?? 2
      if (Number.isSafeInteger(n) && n > 0) capacity = n
    } catch {}
    return {capacity, changing, attempts, lastError, lastRecovery}
  }

  async function observe(ok) {
    if (changing || recovering) return
    if (ok === true) {
      if (pending) lastRecovery = new Date(now()).toISOString()
      misses = 0; backoff = 60000; pending = false; lastError = ''
      return
    }
    if (!refused(ok)) { misses = 0; return }
    // A delayed or skipped five-second poll must not count as a sustained outage.
    if (now() - lastMiss > 9500) misses = 0
    lastMiss = now()
    if (++misses < 4 || now() < nextTry) return
    recovering = true
    misses = 0
    try {
      localConfig()
      // Recheck the actual owner endpoint, after the built-in ten-second retry window.
      try { await state(); return } catch (err) { if (!refused(err)) return }
      attempts++
      if (await service.recover()) {
        pending = true
        lastError = '已请求启动本机中台，正在等待连接。'
      } else lastError = '登录任务已运行或尚未就绪，等待中台自行恢复。'
    } catch {
      lastError = '无法安全启动中台。请检查当前用户的 Autoloop 登录任务及其启用状态。'
    } finally {
      nextTry = now() + backoff
      backoff = Math.min(900000, backoff * 2)
      recovering = false
    }
  }

  async function confirmed(oldPid) {
    for (let i=0; i<12; i++) {
      try {
        if (service.pid() !== oldPid && (await state())?.totals) return
      } catch (err) {
        if (err.name === 'TimeoutError') break
      }
      await (service.wait || sleep)(800)
    }
    throw Error()
  }
  async function setCapacity(n) {
    if (!Number.isInteger(n) || n < 1 || n > 10) throw failure('并发数应为 1 到 10 的整数。', 400)
    if (changing || recovering) throw failure('中台正在调整或恢复，请稍后再试。')
    changing = true
    misses = 0
    try {
      const {raw, data} = localConfig()
      if (n !== (data.worker.capacity ?? 2)) {
        const checkIdle = async () => {
          if (!idle(await state())) throw failure('仍有运行中、排队或状态未知的任务，请在中台空闲后调整。')
        }
        await checkIdle()
        const oldPid = service.pid()
        await service.prepare()
        if (!lstatSync(dir).isDirectory()) throw Error()
        data.worker.capacity = n
        const candidate = JSON.stringify(data,null,2) + '\n'
        await checkIdle()
        if (read().raw !== raw || oldPid !== service.pid()) throw failure('配置或服务已变化，请刷新后重试。')
        replace(dir, backup, raw)
        replace(dir, config, candidate)
        try {
          await service.restart()
          await confirmed(oldPid)
          if (read().raw !== candidate) throw Error()
        } catch {
          if (read().raw !== candidate) throw failure('设置期间配置被其他程序修改，已保留现有文件，请核对配置和备份。')
          try { replace(dir, config, raw) }
          catch { throw failure('无法回滚配置，请从 console-private 中的 config.console.bak 恢复。') }
          try {
            let online
            try { online = await state() } catch (e) { if (!refused(e)) throw Error() }
            if (!online) {
              await service.recover()
              await confirmed(oldPid)
            } else if (service.pid() !== oldPid) {
              if (!idle(online)) throw Error()
              const pid = service.pid()
              await service.prepare()
              if (read().raw !== raw || !idle(await state())) throw Error()
              await service.restart()
              await confirmed(pid)
            }
          } catch { throw failure('已回滚配置，但未确认中台恢复，请运行 agent-autoloop doctor。') }
          throw failure('调整未生效，已恢复原有配置。')
        }
      }
      lastError = ''
    } catch (e) {
      if (e instanceof CapacityError) throw e
      throw failure('无法调整并发数，请确认本机中台、普通权限登录任务和配置文件正常。')
    } finally {
      changing = false
    }
    return info()
  }
  return {info, setCapacity, observe}
}
