import {execFile,spawn} from 'node:child_process'
import {lstatSync,realpathSync} from 'node:fs'
import {isAbsolute,join,relative} from 'node:path'
import {createHash} from 'node:crypto'

export const profile='autoloop'
export const eventName='im.message.receive_v1'
export function localFile(file,dir=false) {
  if(!isAbsolute(file)||/^[\\/]{2}/.test(file))throw Error()
  const stat=lstatSync(file)
  if(relative(file,realpathSync.native(file))||!(dir?stat.isDirectory():stat.isFile()))throw Error()
  return file
}
export function cliPath(){
  const exe=localFile(join(process.env.LOCALAPPDATA,'AutoloopConsole','lark-cli','1.0.101','lark-cli.exe'))
  return exe
}

export function jsonCommand(args,input) {
  return new Promise((resolve,reject)=>{
    const child=execFile(cliPath(),args,{encoding:'utf8',windowsHide:true,timeout:18000,maxBuffer:2*1024*1024},
      (err,out)=>{
        if(!err)try {return resolve(JSON.parse(out.replace(/^\uFEFF/,'')))} catch {}
        reject(Error('飞书 CLI 调用失败。'))
      })
    child.stdin.on('error',()=>{})
    child.stdin.end(input)
  })
}
export function validateStatus(s,{appId,ownerId}){
  if(!/^cli_[a-zA-Z0-9_-]{1,128}$/.test(appId)||s?.appId!==appId||s.brand!=='feishu'||
    s.identities?.bot?.available!==true||
    (ownerId&&s.identities?.user?.openId&&s.identities.user.openId!==ownerId))throw Error()
}
export async function applicationOwner(appId,run=jsonCommand){
  const args=['--profile',profile]
  const status=await run([...args,'auth','status','--json'])
  validateStatus(status,{appId})
  const app=(await run([...args,'api','GET','/open-apis/application/v6/applications/'+appId,
    '--params',JSON.stringify({lang:'zh_cn',user_id_type:'open_id'}),'--as','bot'])).data?.app
  const ownerId=app?.owner?.owner_id
  if(app?.status!==1||app.app_id!==appId||typeof ownerId!=='string'||!/^ou_[\w-]{1,128}$/.test(ownerId)||
    app.creator_id!==ownerId||!['im:message.p2p_msg:readonly','im:message:send_as_bot'].every(
      name=>app.scopes?.some(x=>x.scope===name)))throw Error()
  validateStatus(status,{appId,ownerId})
  validateStatus(await run(['auth','status','--json']),{appId,ownerId})
  const dry=await run([...args,'event','consume',eventName,'--as','bot','--dry-run'])
  if(dry?.data?.decision?.status!=='ready')throw Error()
  return ownerId
}

export const production={
  async check(binding){
    const s=await jsonCommand(['--profile',profile,'auth','status','--json'])
    validateStatus(s,binding)
  },
  listen(){
    // Keep stdin open for the lifetime of this consumer.
    return spawn(cliPath(),['--profile',profile,'event','consume',eventName,'--as','bot'],
      {stdio:['pipe','pipe','pipe'],windowsHide:true})
  },
  async reply({ownerId,appId},messageId,content){
    const id=createHash('sha256').update(appId+'\n'+messageId).digest('hex').slice(0,40)
    const result=await jsonCommand(['--profile',profile,'im','+messages-send','--user-id',ownerId,
      '--as','bot','--text','-','--idempotency-key',id],content)
    if(result?.ok===false||(!result?.ok&&!result?.data?.message_id))throw Error()
  }
}
