import {existsSync,readFileSync} from 'node:fs'
import {join} from 'node:path'
import {createInterface} from 'node:readline'
import {createFeishuCommands} from './feishu-commands.mjs'
import {createEventGate} from './feishu-events.mjs'
import {eventName,localFile,production,profile} from './feishu-profile.mjs'

// One consumer in the process that owns the console port. No HTTP ingress,
// chat-controlled executable, or second writer for the workflow database.
export function createFeishuRuntime({bridge,store,driver=production,now=Date.now,interval=5000}){
  const file=join(store,'feishu.json')
  const status={enabled:false,connected:false,problem:'',lastSeen:0,lastReply:0}
  let current, timer, failures=0, retryAt=0, running=false
  const load=()=>existsSync(file)?readFileSync(localFile(file),'utf8').replace(/^\uFEFF/,''):''
  function live(session){
    try {return running&&current===session&&load()===session.raw} catch {return false}
  }
  function end(){
    const child=current?.child
    current=undefined
    status.connected=false
    if(child){
      child.stdin.end()
      if(child.exitCode===null&&!child.killed)child.kill()
    }
  }
  function fail(session,message){
    if(current!==session)return
    end()
    status.problem=message
    retryAt=now()+Math.min(60000,5000*2**Math.min(failures++,4))
  }
  async function startListener(session,config){
    try{
      const {appId,ownerId,projects}=config
      if(config.profile!==profile||!Array.isArray(projects)||!projects.length)throw Error()
      const gate=createEventGate({appId,ownerId,store,now})
      const checkedBridge=(op,body)=>{
        if(!live(session))throw Error()
        return bridge(op,body)
      }
      const handle=createFeishuCommands({bridge:checkedBridge,projects,now})
      await driver.check(config)
      if(!live(session))return
      const child=session.child=driver.listen()
      child.stdin.on('error',()=>{})
      const closed=()=>fail(session,'飞书连接中断，正在重连。')
      child.once('error',closed)
      child.once('close',closed)
      const stderr=createInterface({input:child.stderr})
      const stdout=createInterface({input:child.stdout})
      stderr.on('error',closed)
      stdout.on('error',closed)
      stderr.on('line',line=>{
        if(!live(session))return
        if(line.includes('[event] ready event_key='+eventName)){
          session.subscribed=true
          status.connected=true
          failures=0
          status.problem=''
        }
        if(/feishu-websocket: (disconnected|closed|reconnecting)/.test(line)){
          if(status.connected)session.since=now()
          status.connected=false
          status.problem='飞书连接中断，正在重连。'
        }
        if(session.subscribed&&line.includes('feishu-websocket: connected')){
          status.connected=true
          failures=0
          status.problem=''
        }
      })
      for await(const line of stdout){
        if(!live(session))break
        let incoming
        try{incoming=gate(JSON.parse(line))}catch{continue}
        if(!incoming)continue
        status.lastSeen=now()
        try{
          await driver.check(config)
          if(!live(session))break
          const reply=await handle(incoming.text,incoming.messageId)
          if(!reply||!live(session))continue
          await driver.reply(config,incoming.messageId,reply)
          if(!live(session))break
          status.lastReply=now()
          status.problem=''
        }catch{
          if(live(session))status.problem='无法核验身份或回复私聊，请检查应用权限及本机任务状态。'
        }
      }
      closed()
    }catch{
      fail(session,'无法连接飞书，请检查本机绑定、CLI 与应用权限。')
    }
  }
  function tick(){
    if(!running)return
    let raw,config
    try{
      raw=load()
      config=raw?JSON.parse(raw):null
    }catch{
      end()
      status.enabled=false
      status.problem='请检查本机飞书配置。'
      return
    }
    if(current&&current.raw!==raw)end()
    status.enabled=config?.enabled===true
    if(!status.enabled){
      status.problem=''
      retryAt=failures=0
      return
    }
    if(current&&!status.connected&&now()-current.since>90000)fail(current,'飞书连接超时，正在重试。')
    if(current||now()<retryAt)return
    current={raw,since:now()}
    void startListener(current,config)
  }
  return {
    start(){
      if(running)return
      running=true
      tick()
      timer=setInterval(tick,interval)
      timer.unref()
    },
    stop(){
      running=false
      clearInterval(timer)
      end()
    },
    info:()=>({...status})
  }
}
