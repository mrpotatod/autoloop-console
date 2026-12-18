import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { runCards } from '../scripts/enable-feishu-cards.mjs'

const secret = 'x'.repeat(43)
const hash = value => createHash('sha256').update(value).digest('hex')
const text = file => readFileSync(file,'utf8')
const write = (path,value) => writeFileSync(path,'\uFEFF'+JSON.stringify(value))
const load = path => JSON.parse(text(path).replace(/^\uFEFF/,''))
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(),'autoloop-feishu-cards-'))
  const dir = join(root,'console-private'), data = join(root,'console-data')
  const config = join(root,'config.json'), rules = join(root,'rules.json'), binding = join(data,'feishu.json')
  const flows = join(data,'workflows.json')
  const plugin = join(root,'app','plugins','feishu')
  mkdirSync(plugin,{recursive:true})
  mkdirSync(data)
  write(join(plugin,'channel.ts'),{})
  t.after(() => {
    for (const folder of [plugin,join(root,'app','plugins'),join(root,'app'),dir,data,root]) {
      if (!existsSync(folder)) continue
      for (const name of readdirSync(folder)) unlinkSync(join(folder,name))
      rmdirSync(folder)
    }
  })
  const profile = {enabled:true,appId:'cli_testapp',ownerId:'ou_testowner',profile:'autoloop',projects:[]}
  const cfg = {url:'http://127.0.0.1:3350',hub:{listen:'127.0.0.1:3350'},owner:'local-only',
    channels:{desktop:{key:'local'}},worker:{name:'example',key:'worker',capacity:3},other:{untouched:true}}
  const book = {channels:{desktop:{name:'桌面'}},defaultChannels:['desktop'],
    rules:[{name:'试跑',channels:['desktop']},{name:'普通'}],extra:['untouched']}
  write(binding,profile)
  write(config,cfg)
  write(rules,book)
  write(flows,[{status:'done',tasks:[{status:'done'}]}])
  const before = text(config), original = text(rules)
  const control = {pid:101, restarts:0, prepared:0, checks:0, created:0, removed:0, online:false,
    totals:{running:0,queued:0,unknown:0}, calls:[]}
  const driver = {
    root, lark:join(root,'mock.exe'),
    async larkJson(...args) {
      control.calls.push(args.join(' '))
      if (args.includes('auth')) return {appId:profile.appId,brand:'feishu',identities:{bot:{available:true}}}
      return {data:{decision:{status:'ready'}}}
    },
    async check() { control.checks++ },
    async prepare() { control.prepared++; mkdirSync(dir,{recursive:true}) },
    pid:() => control.pid,
    async state() { return {totals:control.totals,channels:[{id:'desktop',online:true},{id:'feishu',online:control.online}]} },
    async wait() {},
    async restart() { control.restarts++; control.pid++; control.online = !!load(config).channels.feishu },
    async keyHash() { return control.key },
    async cli(...args) {
      if (args[0] === 'check') {
        assert.ok(load(args[1]).channels.desktop)
        return ''
      }
      assert.deepEqual(args.slice(2),['channel','feishu'])
      if (args[1] === 'new') {
        control.created++
        control.key = hash(secret)
        return secret
      }
      assert.equal(args[1],'remove')
      control.removed++
      control.key = undefined
    }
  }
  const enable = () => runCards(['--enable'],driver)
  return {driver,enable,control,config,rules,binding,flows,dir,before,original,cfg,book,profile}
}

test('default and --check are read-only, validate both profiles and the callback dry-run', async t => {
  const {driver,control,dir,config,before,rules,original} = fixture(t)
  for (const args of [[],['--check']]) assert.match(await runCards(args,driver),/检查通过/)
  assert.deepEqual(control.calls.slice(0,3),['auth status --json','--profile autoloop auth status --json',
    'event consume card.action.trigger --as bot --dry-run'])
  await assert.rejects(runCards(['--enable','--check'],driver),/使用/)
  assert.equal(existsSync(dir),false)
  assert.equal(text(config),before)
  assert.equal(text(rules),original)
  assert.equal(control.created+control.restarts+control.prepared,0)
})

test('install backs up exact bytes, routes to the bound owner only, and is idempotent', async t => {
  const {enable,control,driver,dir,before,original,cfg,book,config,rules,profile} = fixture(t)
  const out = await enable()
  assert.match(out,/上线/)
  assert.doesNotMatch(out,/ou_|xxx/)
  cfg.channels.feishu = {user:profile.ownerId,lark:driver.lark,key:secret}
  book.channels.feishu = {answerers:[profile.ownerId],name:'飞书'}
  book.defaultChannels.push('feishu')
  assert.deepEqual(load(config),cfg)
  assert.deepEqual(load(rules),book)
  assert.deepEqual(readdirSync(dir).sort().map(p => text(join(dir,p))),[before,original])
  assert.match(await enable(),/无需更改/)
  assert.equal(control.restarts,1)
  assert.equal(control.created,1)
  control.online = false
  assert.match(await enable(),/上线/)
  assert.equal(control.created,1)
  assert.equal(control.restarts,2)
})

test('a key without matching local credentials or an unsafe answerer list never gets overwritten', async t => {
  const {control,book,rules,enable} = fixture(t)
  control.key = hash('prior')
  await assert.rejects(enable(),/不匹配/)
  control.key = undefined
  for (const answerers of [undefined,[],['ou_testowner','ou_other'],['ou_other']]) {
    book.channels.feishu = {name:'飞书',answerers}
    write(rules,book)
    await assert.rejects(enable(),/不匹配/)
  }
  assert.equal(control.created+control.restarts+control.prepared,0)
})

test('wrong app, mismatched user, missing permission or unsafe task stop before key creation', async t => {
  const {control,driver,enable,binding,profile} = fixture(t)
  write(binding,{...profile,enabled:false})
  await assert.rejects(enable(),/绑定/)
  write(binding,profile)
  const lark = driver.larkJson
  for (const p of ['auth','--profile']) {
    driver.larkJson = async (...args) => args[0] === p ? {appId:'cli_other'} : lark(...args)
    await assert.rejects(enable(),/不一致/)
  }
  driver.larkJson = async (...args) => {
    const result = await lark(...args)
    result.identities.user = {openId:'ou_other'}
    return result
  }
  await assert.rejects(enable(),/不一致/)
  driver.larkJson = async (...args) => args[0] === 'event' ? {data:{decision:{status:'denied'}}} : lark(...args)
  await assert.rejects(enable(),/尚未就绪/)
  driver.larkJson = lark
  driver.check = async () => { throw Error('ou_other '+secret) }
  await assert.rejects(enable(), e => /普通权限/.test(e.message) && !/ou_|xxx/.test(e.message))
  assert.equal(control.created+control.restarts+control.prepared,0)
})

test('running, unknown, queued and unfinished workflows prevent service changes', async t => {
  const {control,flows,enable} = fixture(t)
  for (const k of Object.keys(control.totals)) {
    control.totals[k]++
    await assert.rejects(enable(),/空闲/)
    control.totals[k]--
  }
  for (const f of [{status:'paused',tasks:[]},{status:'cancelled',tasks:[{status:'running'}]}]) {
    write(flows,[f])
    await assert.rejects(enable(),/空闲/)
  }
  assert.equal(control.created+control.restarts+control.prepared,0)
})

test('activity after staging restores original bytes and revokes only the newly created key', async t => {
  const {driver,control,enable,config,before,rules,original} = fixture(t)
  driver.check = async () => { if (control.created) control.totals.running = 1 }
  await assert.rejects(enable(),/空闲/)
  assert.equal(text(config),before)
  assert.equal(text(rules),original)
  assert.equal(control.created,1)
  assert.equal(control.removed,1)
  assert.equal(control.restarts,0)
})

test('failed restart and a missing heartbeat both roll back without disclosing subprocess logs', async t => {
  const {driver,control,enable,config,before,rules,original} = fixture(t)
  driver.restart = async () => { throw Error('ou_secret '+secret) }
  await assert.rejects(enable(), e => /恢复原配置/.test(e.message) && !/ou_|xxx/.test(e.message))
  assert.equal(text(config),before)
  assert.equal(text(rules),original)
  driver.restart = async () => { control.pid++; control.restarts++ }
  await assert.rejects(enable(),/恢复原配置/)
  assert.equal(control.restarts,2)
  assert.equal(control.removed,2)
  assert.equal(text(config),before)
  assert.equal(text(rules),original)
})

test('concurrent changes are preserved and another owner’s key is never removed', async t => {
  const {control,driver,enable,config,before,rules,original} = fixture(t)
  driver.restart = async () => {
    control.key = hash('another')
    writeFileSync(config,before+'\n')
    throw Error()
  }
  await assert.rejects(enable(),/备份/)
  assert.equal(control.removed,0)
  assert.equal(text(config),before+'\n')
  assert.equal(text(rules),original)
})

test('a key generation timeout with an unknown committed key requires manual verification', async t => {
  const {control,driver,enable,config,before,rules,original} = fixture(t)
  const cli = driver.cli
  driver.cli = async (...args) => {
    const out = await cli(...args)
    if (args[1] === 'new') throw Error('timeout: ou_secret '+secret)
    return out
  }
  await assert.rejects(enable(), e => /备份/.test(e.message) && !/ou_|xxx/.test(e.message))
  assert.equal(control.restarts+control.removed,0)
  assert.equal(text(config),before)
  assert.equal(text(rules),original)
})

test('a service rollback never restarts a newly busy hub', async t => {
  const {driver,control,enable,config,before,rules,original} = fixture(t)
  driver.restart = async () => {
    control.pid++
    control.restarts++
    control.totals.running++
    throw Error()
  }
  await assert.rejects(enable(),/备份/)
  assert.equal(control.restarts,1)
  assert.equal(control.removed,1)
  assert.equal(text(config),before)
  assert.equal(text(rules),original)
})

test('absence of defaultChannels is preserved, and an existing valid credential can be reused', async t => {
  const {control,driver,enable,book,cfg,profile,config,rules} = fixture(t)
  delete book.defaultChannels
  cfg.channels.feishu = {user:profile.ownerId,lark:driver.lark,key:secret,use:'feishu'}
  control.key = hash(secret)
  write(config,cfg)
  write(rules,book)
  const existing = text(config)
  await enable()
  assert.equal(text(config),existing)
  assert.equal(control.created,0)
  assert.equal(control.restarts,1)
  assert.equal(load(rules).defaultChannels,undefined)
  assert.deepEqual(load(rules).rules,book.rules)
})
