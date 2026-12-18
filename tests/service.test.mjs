import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createService } from '../service.mjs'

const refused = {cause: {code:'ECONNREFUSED'}}
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'autoloop-service-'))
  const dir = join(root, 'console-private')
  const file = join(root, 'config.json')
  const backup = join(dir, 'config.console.bak')
  const original = {
    url: 'http://127.0.0.1:3350',
    hub: {listen:'127.0.0.1:3350'},
    owner: 'fixture-only',
    worker: {name:'local', key:'dummy', unreachable:['other']},
    channels: {desktop:{key:'channel-test'}}
  }
  const raw = '\uFEFF' + JSON.stringify(original)
  writeFileSync(file,raw)
  t.after(() => {
    for (const f of [file,backup]) if (existsSync(f)) unlinkSync(f)
    if (existsSync(dir)) rmdirSync(dir)
    rmdirSync(root)
  })
  const controls = {now: 1000, pid:10, restarts:0, prepares:0, recoveries:0, offline:false}
  const totals = {running:0,queued:0,unknown:0}
  const state = async () => {
    if (controls.offline) throw refused
    return {totals}
  }
  const driver = {
    now: () => controls.now,
    pid: () => controls.pid,
    wait: async () => {},
    prepare: async () => { controls.prepares++; mkdirSync(dir,{recursive:true}) },
    restart: async () => { controls.restarts++; controls.pid++ },
    recover: async () => { controls.recoveries++; return true }
  }
  const api = createService({root,state},driver)
  const refusals = async (count=4) => {
    for (let i=0;i<count;i++) await api.observe(refused)
  }
  return {api,driver,state,root,controls,totals,file,dir,backup,original,raw,refusals}
}

test('capacity is isolated, validates input, preserves all other fields and backs up previous bytes', async t => {
  const {api,controls,file,dir,backup,original,raw} = fixture(t)
  assert.deepEqual(api.info(),{capacity:2, changing:false, attempts:0, lastError:'', lastRecovery:null})
  for (const n of [null,'1',0,11,1.5,NaN]) await assert.rejects(api.setCapacity(n),{status:400})
  await api.setCapacity(2)
  assert.equal(controls.prepares,0)
  const job = api.setCapacity(10)
  assert.equal(api.info().changing,true)
  await assert.rejects(api.setCapacity(1), {status:409})
  const result = await job
  assert.equal(result.capacity,10)
  assert.equal(result.changing,false)
  assert.equal(controls.restarts,1)
  assert.deepEqual(JSON.parse(readFileSync(file,'utf8')), {...original, worker:{...original.worker,capacity:10}})
  assert.equal(readFileSync(backup,'utf8'),raw)
  assert.deepEqual(readdirSync(dir),['config.console.bak'])
  assert.equal((await api.setCapacity(1)).capacity,1)
})

test('busy states, simultaneous worker activity and concurrent edits prevent changes', async t => {
  const {api,driver,controls,totals,file,raw,backup} = fixture(t)
  for (const key of ['running','queued','unknown']) {
    totals[key] = 1
    await assert.rejects(api.setCapacity(4), /空闲/)
    totals[key] = 0
  }
  assert.equal(controls.prepares,0)
  const initial = driver.prepare
  driver.prepare = async () => { await initial(); totals.running++ }
  await assert.rejects(api.setCapacity(4), /空闲/)
  assert.equal(readFileSync(file,'utf8'),raw)
  totals.running = 0
  driver.prepare = async () => { writeFileSync(file,raw+' ') }
  await assert.rejects(api.setCapacity(4), /刷新/)
  assert.equal(readFileSync(file,'utf8'),raw+' ')
  assert.equal(existsSync(backup),false)
  assert.equal(controls.restarts,0)
})

test('a failed restart or an unchanged process must restore the exact previous config', async t => {
  const {api,driver,controls,file,raw} = fixture(t)
  driver.restart = async () => {throw Error('never display raw subprocess output')}
  await assert.rejects(api.setCapacity(5), /已恢复原有配置/)
  assert.equal(readFileSync(file,'utf8'),raw)
  driver.restart = async () => {}
  await assert.rejects(api.setCapacity(5), /已恢复原有配置/)
  assert.equal(readFileSync(file,'utf8'),raw)
  driver.restart = async () => {
    controls.pid++
    if (++controls.restarts === 1) throw Error()
  }
  await assert.rejects(api.setCapacity(5), /已恢复原有配置/)
  assert.equal(controls.restarts,2)
  assert.equal(readFileSync(file,'utf8'),raw)
  assert.equal(api.info().changing,false)
})

test('offline rollback only tries to resume the existing service', async t => {
  const {api,driver,controls,file,raw} = fixture(t)
  driver.restart = async () => { controls.offline=true; controls.restarts++; throw Error() }
  driver.recover = async () => { controls.offline=false; controls.pid++; controls.recoveries++; return true }
  await assert.rejects(api.setCapacity(5), /已恢复原有配置/)
  assert.equal(controls.restarts,1)
  assert.equal(controls.recoveries,1)
  assert.equal(readFileSync(file,'utf8'),raw)
})

test('never overwrite third party changes made while restarting', async t => {
  const {api,driver,file,raw} = fixture(t)
  driver.restart = async () => { writeFileSync(file,raw+'\n'); throw Error() }
  await assert.rejects(api.setCapacity(5), /其他程序修改/)
  assert.equal(readFileSync(file,'utf8'),raw+'\n')
})

test('recovery requires consecutive refusals, rechecks state and backs off until health confirms', async t => {
  const {api,controls,refusals} = fixture(t)
  await refusals()
  assert.equal(controls.recoveries,0)
  controls.now += 61000
  controls.offline = true
  for (const e of [true,false,{code:'ETIMEDOUT'}, {status:503}]) {
    await refusals(3)
    await api.observe(e)
  }
  assert.equal(controls.recoveries,0)
  await refusals(9)
  assert.equal(controls.recoveries,1)
  assert.equal(api.info().lastRecovery,null)
  controls.now += 60001
  await refusals()
  assert.equal(controls.recoveries,2)
  controls.now += 60001
  await refusals()
  assert.equal(controls.recoveries,2)
  controls.offline = false
  await api.observe(true)
  assert.equal(api.info().lastRecovery,new Date(controls.now).toISOString())
  assert.equal(api.info().lastError,'')
  assert.equal(controls.restarts,0)
  assert.equal(controls.prepares,0)
})

test('denied service or running task never triggers reinstall, nor leaks command output', async t => {
  const {api,controls,driver,refusals} = fixture(t)
  controls.offline = true
  driver.recover = async () => { throw Error('sensitive command output') }
  await refusals()
  assert.match(api.info().lastError,/无法安全启动/)
  assert.doesNotMatch(JSON.stringify(api.info()),/sensitive/)
  controls.now += 61000
  driver.recover = async () => false
  await refusals()
  assert.match(api.info().lastError,/等待/)
  assert.equal(controls.restarts,0)
  assert.equal(api.info().attempts,2)
})

test('a skipped polling interval breaks the outage streak, parallel checks are coalesced', async t => {
  const {api,controls,refusals} = fixture(t)
  controls.offline = true
  await refusals(3)
  controls.now += 10500
  await refusals(3)
  assert.equal(controls.recoveries,0)
  const active = api.observe(refused)
  await Promise.all([active,api.observe(refused),api.observe(refused)])
  assert.equal(controls.recoveries,1)
})

test('state inspection errors never expose raw upstream messages to the browser', async t => {
  const {root,driver,file,raw} = fixture(t)
  const state = async () => {throw Object.assign(Error('private data'),{status:409})}
  const api = createService({root,state},driver)
  await assert.rejects(api.setCapacity(4), /无法调整/)
  assert.equal(readFileSync(file,'utf8'),raw)
})

test('nonstandard installations cannot operate real Windows tasks', async t => {
  const {root,state,controls,file,raw} = fixture(t)
  const api = createService({root,state})
  await assert.rejects(api.setCapacity(4), /无法调整/)
  controls.offline = true
  for (let i=0;i<5;i++) await api.observe(refused)
  assert.match(api.info().lastError,/无法安全启动/)
  assert.equal(readFileSync(file,'utf8'),raw)
})
