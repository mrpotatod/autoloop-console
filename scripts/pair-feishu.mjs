// A local administrator of the console explicitly supplies the application ID.
// No chat message can claim a fresh installation or replace a binding.
import {existsSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import {basename,join,resolve,parse} from 'node:path'
import {homedir} from 'node:os'
import {profile,localFile,applicationOwner} from '../feishu-profile.mjs'

async function pair(project,appId) {
  if(!project||!appId||process.platform!=='win32'||!/^[a-z]:[\\/]/i.test(project))throw Error()
  const cwd=localFile(resolve(project),true)
  if(cwd===parse(cwd).root||basename(cwd)!=='Autoloop任务')throw Error()
  const root=localFile(join(homedir(),'.agent-autoloop'),true)
  const store=join(root,'console-data')
  mkdirSync(store,{recursive:true,mode:0o700})
  const file=join(localFile(store,true),'feishu.json')
  const ownerId=await applicationOwner(appId)
  const binding={enabled:true,profile,appId,ownerId,projects:[
    {name:'工作区',cwd,displayName:'文档/Autoloop任务',allowWrite:true}
  ]}
  if(existsSync(file)){
    const saved=JSON.parse(readFileSync(localFile(file),'utf8').replace(/^\uFEFF/,''))
    if(JSON.stringify(saved)!==JSON.stringify(binding))throw Error()
    return '当前绑定与本人账号和工作区一致。'
  }
  writeFileSync(file,JSON.stringify(binding,null,2)+'\n',{flag:'wx',mode:0o600,flush:true})
  return '已绑定飞书应用的创建者和所有者。仅接受本人私聊，工作区别名为「工作区」。'
}
pair(process.argv[2],process.argv[3]).then(console.log).catch(()=>{
  console.error('绑定未完成。请核对本机目录、已有绑定、应用 ID、默认应用、应用所有者和私聊权限。')
  process.exitCode=1
})
