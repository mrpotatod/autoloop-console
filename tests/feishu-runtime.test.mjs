import assert from 'node:assert/strict'
import childProcess from 'node:child_process'
import { EventEmitter } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { setImmediate as flush } from 'node:timers/promises'
import test from 'node:test'
import { createFeishuRuntime } from '../feishu.mjs'
import { applicationOwner, eventName, localFile, production, validateStatus } from '../feishu-profile.mjs'

const ownerId = 'ou_mock_owner', appId = 'cli_mock_app'
const identity = () => ({appId, brand:'feishu', identities:{bot:{available:true}, user:{openId:ownerId}}})
function fakeChild() {
  const child = Object.assign(new EventEmitter(), {
    stdin:new PassThrough(), stdout:new PassThrough(), stderr:new PassThrough(),
    exitCode:null, killed:false,
    close(code=1) {
      if (this.exitCode !== null) return
      this.exitCode = code
      this.stdout.end()
      this.stderr.end()
      this.emit('close',code)
    },
    kill() { this.killed = true; this.close(0) },
    log(line) { this.stderr.write(line+'\n') },
    ready() { this.log('[event] ready event_key='+eventName) }
  })
  return child
}

function setup(t) {
  const store = realpathSync.native(mkdtempSync(join(tmpdir(),'autoloop-feishu-runtime-')))
  const file = join(store,'feishu.json'), seen = join(store,'feishu-seen')
  const config = {profile:'autoloop',enabled:true,appId,ownerId,projects:[{name:'工作区',cwd:store,allowWrite:true}]}
  const save = changes => writeFileSync(file,'\uFEFF'+JSON.stringify({...config,...changes}))
  save()
  const timers = new Set(), children = [], replies = [], actions = [], checks = []
  let time = 1790000000000
  t.mock.method(globalThis,'setInterval',(fn,delay) => {
    const timer = {fn,delay,unref() {}}
    timers.add(timer)
    return timer
  })
  t.mock.method(globalThis,'clearInterval',timer => { timers.delete(timer) })
  const advance = async ms => {
    time += ms
    for (const timer of timers) timer.fn()
    await flush()
  }
  const driver = {
    async check(binding) { checks.push(binding); validateStatus(identity(),binding) },
    listen() { const child = fakeChild(); children.push(child); return child },
    async reply(binding,id,content) { replies.push({owner:binding.ownerId,id,content}) }
  }
  const operations = {
    async state() { return {cards:[],runs:[],flows:[],totals:{running:1}} },
    async settings() { return {} },
    async batch() { return {} }
  }
  const bridge = async (op,body) => { actions.push(op); return operations[op](body) }
  const runtime = createFeishuRuntime({bridge,store,driver,now:()=>time})
  async function start() {
    runtime.start()
    await flush()
    return children.at(-1)
  }
  function send(id, content='状态', extra={}, child=children.at(-1)) {
    const event = {type:eventName,create_time:String(time),message_id:'om_'+id,chat_id:'oc_mock',chat_type:'p2p',
      sender_type:'user',message_type:'text',sender_id:ownerId,content,...extra}
    child.stdout.write(JSON.stringify(event)+'\n')
  }
  t.after(async () => {
    runtime.stop()
    for (const child of children) child.close()
    await flush()
    if (existsSync(file)) unlinkSync(file)
    if (existsSync(seen)) {
      for (const marker of readdirSync(seen)) unlinkSync(join(seen,marker))
      rmdirSync(seen)
    }
    rmdirSync(store)
  })
  return {runtime,driver,start,advance,save,send,operations,timers,children,actions,replies,checks,file,now:()=>time}
}

test('one listener, websocket lifecycle, timeout, and shutdown without further retries', async t => {
  const {runtime,start,advance,children,timers} = setup(t)
  const child = await start()
  assert.equal(await start(),child)
  assert.equal(timers.size,1)
  assert.equal(child.stdin.writableEnded,false)
  assert.equal(runtime.info().connected,false)
  child.ready()
  assert.equal(runtime.info().connected,true)
  child.log('feishu-websocket: disconnected')
  assert.equal(runtime.info().connected,false)
  await advance(30000)
  child.log('feishu-websocket: connected')
  assert.equal(runtime.info().connected,true)
  child.log('feishu-websocket: closed')
  await advance(89999)
  assert.equal(child.killed,false)
  await advance(5000)
  assert.equal(child.killed,true)
  assert.equal(child.stdin.writableEnded,true)
  await advance(5000)
  assert.equal(children.length,2)
  children[1].ready()
  runtime.stop()
  assert.equal(children[1].killed,true)
  assert.equal(runtime.info().connected,false)
  assert.equal(timers.size,0)
  await advance(300000)
  assert.equal(children.length,2)
})

test('websocket connection alone is not event readiness and repeated reconnect logs cannot postpone timeout', async t => {
  const {runtime,start,advance,children} = setup(t)
  const child = await start()
  child.log('feishu-websocket: connected')
  assert.equal(runtime.info().connected,false)
  child.ready()
  await advance(120000)
  child.log('feishu-websocket: disconnected')
  for (let i=0; i<6; i++) {
    await advance(14000)
    child.log('feishu-websocket: reconnecting')
    assert.equal(runtime.info().connected,false)
    assert.equal(child.killed,false)
  }
  await advance(7000)
  assert.equal(child.killed,true)
  await advance(5000)
  assert.equal(children.length,2)
  children[1].log('feishu-websocket: connected')
  assert.equal(runtime.info().connected,false)
  children[1].ready()
  assert.equal(runtime.info().connected,true)
})

test('failed identity checks back off to a minute, recover and reset after subscription readiness', async t => {
  const {runtime,driver,start,advance,children} = setup(t)
  const check = driver.check
  let failures = 0
  driver.check = async () => { failures++; throw Error('mock-secret') }
  await start()
  for (const delay of [5000,10000,20000,40000,60000,60000]) {
    const attempts = failures
    await advance(delay-1)
    assert.equal(failures,attempts)
    await advance(1)
    assert.equal(failures,attempts+1)
    assert.equal(children.length,0)
    assert.doesNotMatch(runtime.info().problem,/mock-secret/)
  }
  driver.check = check
  await advance(60000)
  children[0].ready()
  assert.equal(runtime.info().problem,'')
  children[0].emit('error',Error('mock-secret'))
  assert.equal(children[0].killed,true)
  await advance(4999)
  assert.equal(children.length,1)
  await advance(1)
  assert.equal(children.length,2)
  children[1].ready()
  children[0].emit('close',1)
  assert.equal(runtime.info().connected,true)
})

test('only the bound owner can trigger replies, with durable message deduplication across reconnect', async t => {
  const {runtime,start,send,advance,actions,replies,now,checks} = setup(t)
  const child = await start()
  child.ready()
  child.stdout.write('bad-json\n{}\n')
  for (const extra of [{sender_id:'ou_other'},{app_id:'cli_other'},{chat_type:'group'},{sender_type:'app'}]) {
    send('original','状态',extra)
  }
  await flush()
  assert.equal(runtime.info().lastSeen,0)
  assert.deepEqual(actions,[])
  assert.deepEqual(replies,[])
  send('original')
  send('original','待办')
  await flush()
  assert.deepEqual(actions,['state'])
  assert.equal(checks.length,2)
  assert.equal(replies.length,1)
  assert.equal(replies[0].owner,ownerId)
  assert.equal(runtime.info().lastReply,now())
  child.close()
  await advance(5000)
  send('original')
  send('next','待办')
  await flush()
  assert.deepEqual(replies.map(r=>r.id),['om_original','om_next'])
  assert.equal(runtime.info().lastSeen,now())
})

test('message handling and replies are serial even if the backend or CLI is slow', async t => {
  const {start,send,driver,actions,operations,replies} = setup(t)
  const query = Promise.withResolvers(), sending = Promise.withResolvers()
  const state = operations.state, reply = driver.reply
  operations.state = async () => { await query.promise; return state() }
  driver.reply = async (...args) => { await reply(...args); await sending.promise }
  const child = await start()
  child.ready()
  send('first')
  send('second')
  await flush()
  assert.deepEqual(actions,['state'])
  assert.equal(replies.length,0)
  query.resolve()
  await flush()
  assert.deepEqual(actions,['state'])
  assert.equal(replies.length,1)
  sending.resolve()
  await flush()
  assert.deepEqual(actions,['state','state'])
  assert.deepEqual(replies.map(r=>r.id),['om_first','om_second'])
})

test('stop, disable, remove, malformed or replaced binding invalidates a pending identity check', async t => {
  for (const change of ['stop','disable','remove','malformed','replace']) {
    await t.test(change,async t => {
      const {runtime,driver,start,send,advance,file,save,actions,replies} = setup(t)
      const pending = Promise.withResolvers()
      const child = await start()
      child.ready()
      const check = driver.check
      driver.check = () => pending.promise
      send('pending')
      send('queued')
      await flush()
      assert.ok(runtime.info().lastSeen)
      if (change === 'stop') runtime.stop()
      if (change === 'disable') save({enabled:false})
      if (change === 'remove') unlinkSync(file)
      if (change === 'malformed') writeFileSync(file,'bad-json')
      if (change === 'replace') save({ownerId:'ou_different'})
      driver.check = check
      await advance(5000)
      pending.resolve()
      await flush()
      assert.equal(child.killed,true)
      assert.equal(runtime.info().connected,false)
      assert.deepEqual(actions,[])
      assert.deepEqual(replies,[])
      if (change === 'malformed') assert.ok(runtime.info().problem)
    })
  }
})

test('a changed owner invalidates an in-flight backend response before the next timer tick', async t => {
  const {start,send,save,operations,replies,actions} = setup(t)
  const slow = Promise.withResolvers()
  operations.state = () => slow.promise
  const child = await start()
  child.ready()
  send('waiting')
  await flush()
  save({ownerId:'ou_other'})
  slow.resolve({runs:[],flows:[],cards:[]})
  await flush()
  assert.deepEqual(actions,['state'])
  assert.deepEqual(replies,[])
})

test('message-time identity mismatch fails closed and does not expose the failing CLI output', async t => {
  const {runtime,driver,start,send,actions,replies} = setup(t)
  const child = await start()
  child.ready()
  const check = driver.check
  driver.check = async () => { throw Error('mock-secret') }
  send('mismatch')
  await flush()
  assert.deepEqual(actions,[])
  assert.deepEqual(replies,[])
  assert.ok(runtime.info().problem)
  assert.doesNotMatch(JSON.stringify(runtime.info()),/mock-secret/)
  driver.check = check
  driver.reply = async () => { throw Error('private reply details') }
  send('failed-reply')
  await flush()
  assert.deepEqual(actions,['state'])
  assert.equal(runtime.info().lastReply,0)
  assert.doesNotMatch(JSON.stringify(runtime.info()),/private reply details/)
})

test('a configuration change invalidates a pending preview and a fresh message cannot re-use it', async t => {
  const {start,send,advance,save,replies,actions,children,driver} = setup(t)
  const child = await start()
  child.ready()
  send('preview','只读 工作区 统计文件数量')
  await flush()
  const code = replies[0].content.match(/确认 (\d{6})/)?.[1]
  assert.ok(code)
  const check = driver.check
  const pending = Promise.withResolvers()
  driver.check = () => pending.promise
  send('confirm','确认 '+code)
  await flush()
  save({revision:2})
  driver.check = check
  await advance(5000)
  pending.resolve()
  await flush()
  assert.equal(child.killed,true)
  assert.equal(children.length,2)
  children[1].ready()
  send('confirm_again','确认 '+code)
  await flush()
  assert.deepEqual(actions,['settings'])
  assert.equal(replies.length,2)
  assert.match(replies[1].content,/没有有效/)
})

function application() {
  const profile = identity(), defaultStatus = identity()
  const app = {status:1,app_id:appId,owner:{owner_id:ownerId},creator_id:ownerId,
    scopes:[{scope:'im:message.p2p_msg:readonly'},{scope:'im:message:send_as_bot'}]}
  const decision = {status:'ready'}
  const calls = []
  const run = async args => {
    calls.push(args)
    if (args[0] === 'auth') return defaultStatus
    if (args[2] === 'auth') return profile
    if (args[2] === 'api') return {data:{app}}
    if (args[2] === 'event') return {data:{decision}}
    throw Error('unexpected mock command')
  }
  return {profile,defaultStatus,app,decision,calls,run}
}

test('app owner requires the same active creator, bot scopes, user identities and a ready event', async () => {
  const {run,calls} = application()
  assert.equal(await applicationOwner(appId,run),ownerId)
  assert.deepEqual(calls[0],['--profile','autoloop','auth','status','--json'])
  assert.deepEqual(calls[1].slice(0,5),['--profile','autoloop','api','GET','/open-apis/application/v6/applications/'+appId])
  assert.equal(JSON.parse(calls[1][calls[1].indexOf('--params')+1]).user_id_type,'open_id')
  assert.deepEqual(calls[2],['auth','status','--json'])
  assert.deepEqual(calls[3],['--profile','autoloop','event','consume',eventName,'--as','bot','--dry-run'])
  for (const alter of [
    x => { x.profile.appId = 'cli_other' },
    x => { x.profile.brand = 'lark' },
    x => { x.profile.identities.bot.available = false },
    x => { x.profile.identities.user.openId = 'ou_other' },
    x => { x.defaultStatus.appId = 'cli_other' },
    x => { x.defaultStatus.identities.user.openId = 'ou_other' },
    x => { x.app.status = 0 },
    x => { x.app.app_id = 'cli_other' },
    x => { x.app.creator_id = 'ou_other' },
    x => { x.app.creator_id = x.app.owner.owner_id = 'not-open-id' },
    x => { delete x.app.owner },
    x => { x.app.scopes.shift() },
    x => { x.app.scopes.pop() },
    x => { x.decision.status = 'denied' }
  ]) {
    const fixture = application()
    alter(fixture)
    await assert.rejects(applicationOwner(appId,fixture.run))
  }
  const botOnly = application()
  delete botOnly.profile.identities.user
  delete botOnly.defaultStatus.identities.user
  assert.equal(await applicationOwner(appId,botOnly.run),ownerId)
})

test('production driver uses the fixed profile and bot, owner-only replies over stdin and stable idempotency keys', async t => {
  // No executable is launched. Set up a zero-byte placeholder under an isolated
  // LOCALAPPDATA and replace both Node child process exports before any calls.
  const temp = realpathSync.native(mkdtempSync(join(tmpdir(),'autoloop-feishu-driver-')))
  const folders = [temp]
  for (const name of ['AutoloopConsole','lark-cli','1.0.101']) {
    const dir = join(folders.at(-1),name)
    mkdirSync(dir)
    folders.push(dir)
  }
  const exe = join(folders.at(-1),'lark-cli.exe')
  writeFileSync(exe,'')
  const saved = process.env.LOCALAPPDATA
  const calls = [], commands = []
  let result = identity()
  const exec = t.mock.method(childProcess,'execFile',(path,args,options,callback) => {
    const child = fakeChild()
    const call = {path,args,options,input:''}
    calls.push(call)
    child.stdin.on('data',chunk => { call.input += chunk.toString('utf8') })
    child.stdin.once('end',() => {
      if (result instanceof Error) callback(result,'mock-secret')
      else callback(null,typeof result === 'string' ? result : '\uFEFF'+JSON.stringify(result))
    })
    return child
  })
  const spawn = t.mock.method(childProcess,'spawn',(path,args,options) => {
    commands.push({path,args,options})
    return fakeChild()
  })
  try {
    syncBuiltinESMExports()
    process.env.LOCALAPPDATA = temp
    assert.throws(() => localFile('relative-path'))
    assert.throws(() => localFile(folders.at(-1)))
    assert.equal(localFile(exe),exe)
    const child = production.listen()
    assert.deepEqual(commands,[{path:exe,args:['--profile','autoloop','event','consume',eventName,'--as','bot'],
      options:{stdio:['pipe','pipe','pipe'],windowsHide:true}}])
    assert.equal(child.stdin.writableEnded,false)
    child.kill()
    await production.check({appId,ownerId})
    assert.deepEqual(calls[0].args,['--profile','autoloop','auth','status','--json'])
    result = {...identity(),appId:'cli_other'}
    await assert.rejects(production.check({appId,ownerId}))
    result = {ok:true,data:{message_id:'om_mock_reply'}}
    const content = '模拟回复\n--user-id ou_other'
    for (const id of ['om_one','om_one','om_two']) await production.reply({appId,ownerId},id,content)
    const keys = calls.slice(-3).map(({args,path,input,options}) => {
      assert.equal(path,exe)
      assert.equal(options.windowsHide,true)
      assert.equal(input,content)
      assert.deepEqual(args.slice(0,-1),['--profile','autoloop','im','+messages-send','--user-id',ownerId,
        '--as','bot','--text','-','--idempotency-key'])
      assert.match(args.at(-1),/^[a-f0-9]{40}$/)
      return args.at(-1)
    })
    assert.equal(keys[0],keys[1])
    assert.notEqual(keys[1],keys[2])
    for (result of ['not-json mock-secret',Error('mock-secret'),{ok:false},{ok:false,data:{message_id:'om_failed'}}]) {
      await assert.rejects(production.reply({appId,ownerId},'om_three',content),e => !e.message.includes('mock-secret'))
    }
  } finally {
    exec.mock.restore()
    spawn.mock.restore()
    syncBuiltinESMExports()
    if (saved === undefined) delete process.env.LOCALAPPDATA
    else process.env.LOCALAPPDATA = saved
    unlinkSync(exe)
    for (const dir of folders.reverse()) rmdirSync(dir)
  }
})
