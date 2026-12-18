import http from 'node:http';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFileSync, existsSync, appendFileSync, realpathSync, writeFileSync, renameSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { makeBridge, home } from './bridge.mjs';
import { createFeishuRuntime } from './feishu.mjs';

export const address='127.0.0.1';
export const port=3351;
const origin='http://'+address+':'+port;
const rand=()=>randomBytes(32).toString('hex');
const equal=(a,b)=>typeof a==='string' && /^[0-9a-f]{64}$/.test(a) && timingSafeEqual(Buffer.from(a),Buffer.from(b));
const sign=(secret,purpose,nonce)=>createHmac('sha256',secret).update('Autoloop-local-console-v1/'+purpose+'/'+nonce).digest('hex');
function owner(){
  const {owner}=JSON.parse(readFileSync(path.join(home,'config.json'),'utf8').replace(/^\uFEFF/,''));
  if(!owner) throw Error('未找到本机 Autoloop 账户');
  return owner;
}
const files={
  '/':['index.html','text/html'],'/app.js':['app.js','text/javascript'],
  '/style.css':['style.css','text/css'],'/logo.svg':['logo.svg','image/svg+xml'],
  '/team.js':['team.js','text/javascript'],'/team.css':['team.css','text/css'],
  '/reconnect.js':['reconnect.js','text/javascript']
};
const errorText=e=>{
  if(e.code==='ENOENT'||e.code==='ENOTDIR') return '目录或文件不存在，请检查路径。';
  if(e.code==='EACCES'||e.code==='EPERM') return '当前用户无权访问此目录。';
  if(e.message==='fetch failed'||e.name==='TimeoutError') return '无法连接本机中台。请运行 agent-autoloop doctor 检查状态。';
  if(e instanceof SyntaxError) return '配置格式错误，请检查本机 JSON 文件。';
  return String(e.message||'操作失败').replace(/[A-Za-z0-9_-]{40,}/g,'[已隐藏]').slice(0,350);
};

export function createServer(bridge,secret,base=origin,sessionFile=null,readOwner=()=>secret) {
  const challenges=new Map(),sessions=new Map();
  // Survive a console restart without persisting browser bearer tokens or extending their expiry.
  if(sessionFile&&existsSync(sessionFile)){
    try{
      for(const [digest,expires] of JSON.parse(readFileSync(sessionFile,'utf8'))){
        if(/^[a-f0-9]{64}$/.test(digest)&&Number.isSafeInteger(expires)&&expires>Date.now())sessions.set(digest,expires);
      }
    }catch{logLaunch('ignored unreadable session index')}
  }
  function persist(){
    if(!sessionFile)return;
    try{
      const tmp=sessionFile+'.'+rand()+'.tmp';
      writeFileSync(tmp,JSON.stringify([...sessions]),{flag:'wx',mode:0o600});
      renameSync(tmp,sessionFile);
    }catch{
      logLaunch('session index unavailable');
      // Never reload a revoked session after a failed index replacement.
      if(existsSync(sessionFile))unlinkSync(sessionFile);
    }
  }
  function syncOwner(){
    const current=readOwner();
    if(!current)throw Error('请检查 Autoloop 账户配置。');
    if(current===secret)return;
    secret=current;
    challenges.clear();
    sessions.clear();
    persist();
  }
  function prune(map,limit) {
    for(const [k,v] of map) if(v<Date.now()) map.delete(k);
    while(map.size>=limit) map.delete(map.keys().next().value);
  }
  const server=http.createServer({maxHeaderSize:8192,requestTimeout:15000},async(req,res)=>{
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'none'");
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Cross-Origin-Resource-Policy','same-origin');
    res.setHeader('Referrer-Policy','no-referrer');
    const json=(status,body)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'}); res.end(JSON.stringify(body));};
    const denied=()=>json(403,{error:'请通过本机的「Autoloop 控制台」快捷方式打开。'});
    try {
      if(req.headers.host!==new URL(base).host || (req.headers.origin&&req.headers.origin!==base)) return denied();
      if(req.method==='GET' && Object.hasOwn(files,req.url)) {
        const [file,mime]=files[req.url];
        const content=readFileSync(new URL('./web/'+file,import.meta.url));
        res.writeHead(200,{'Content-Type':mime+'; charset=utf-8'});
        return res.end(content);
      }
      if(req.method==='GET' && req.url==='/challenge' && req.headers['x-autoloop-launch']==='1') {
        syncOwner();
        prune(challenges,48);
        const nonce=rand();
        challenges.set(nonce,Date.now()+90000);
        return json(200,{nonce,proof:sign(secret,'server',nonce)});
      }
      if(req.method!=='POST'||!/^\/api\/[a-z]+$/.test(req.url)||req.headers.origin!==base||
        req.headers['content-type']!=='application/json'||req.headers['x-autoloop']!=='1') return denied();
      const op=req.url.slice(5),key=/^Bearer ([0-9a-f]{64})$/.exec(req.headers.authorization ?? '')?.[1];
      syncOwner();
      const digest=key&&sign(secret,'session',key);
      if(op!=='unlock' && !(sessions.get(digest)>Date.now())) return denied();
      let buf='';
      req.setEncoding('utf8');
      for await(const chunk of req){
        buf+=chunk;
        if(buf.length>(op==='batch'?220000:100000)) return json(413,{error:'请求过长'});
      }
      const body=JSON.parse(buf);
      // Rotation or logout may also have happened while receiving the body.
      syncOwner();
      if(op!=='unlock' && !(sessions.get(digest)>Date.now()))return denied();
      if(!body||typeof body!=='object'||Array.isArray(body)) return denied();
      if(op==='unlock'){
        const {nonce,proof}=body;
        if(!(challenges.get(nonce)>Date.now())||!equal(proof,sign(secret,'browser',nonce))) return denied();
        challenges.delete(nonce);
        const token=rand();
        prune(sessions,64);
        sessions.set(sign(secret,'session',token),Date.now()+12*3600_000);
        persist();
        return json(200,{token});
      }
      if(op==='logout'){sessions.delete(digest);persist();return json(200,{ok:true})}
      return json(200,await bridge(op,body));
    } catch(e) {
      if(!res.headersSent) json([400,409,503,504].includes(e.status)?e.status:400,{error:errorText(e)});
    }
  });
  if(bridge.monitor)server.once('listening',()=>{
    const tick=()=>bridge.monitor().catch(()=>logLaunch('monitor retry'));
    const timer=setInterval(tick,5000);
    timer.unref();
    server.once('close',()=>clearInterval(timer));
    tick();
  });
  return server;
}

export async function launchURL(secret,base=origin) {
  const r=await fetch(base+'/challenge',{headers:{'x-autoloop-launch':'1'},redirect:'error',signal:AbortSignal.timeout(3000)});
  const {nonce,proof}=await r.json();
  if(!/^[0-9a-f]{64}$/.test(nonce)||!equal(proof,sign(secret,'server',nonce))) throw Error('控制台端口被其他程序占用');
  return base+'/#'+nonce+'.'+sign(secret,'browser',nonce);
}
function logLaunch(event){
  // Never log the browser command, challenge, URL, account or user input.
  try { appendFileSync(path.join(home,'console-data','startup.log'),new Date().toISOString()+' '+process.pid+' '+event+'\n'); } catch {}
}

export function browserTargets(url,env=process.env,exists=existsSync) {
  const targets=[];
  const roots=new Set([env['ProgramFiles(x86)'],env.ProgramFiles,env.LOCALAPPDATA].filter(Boolean));
  for(const root of roots) {
    const edge=path.win32.join(root,'Microsoft','Edge','Application','msedge.exe');
    if(exists(edge)) {
      targets.push({name:'edge',file:edge,args:['--app='+url]});
      break;
    }
  }
  targets.push({name:'default',file:path.win32.join(env.SystemRoot,'System32','rundll32.exe'),args:['url.dll,FileProtocolHandler',url]});
  return targets;
}

async function openWindow(url) {
  for(const target of browserTargets(url)){
    const ok=await new Promise(resolve=>{
      // Only hide the Node host. The interactive browser has to be visible on cold starts too.
      const child=spawn(target.file,target.args,{stdio:'ignore',windowsHide:false,detached:true});
      const timer=setTimeout(()=>done(true),1600);
      function done(started){clearTimeout(timer);child.unref();resolve(started)}
      child.once('error',()=>done(false));
      child.once('exit',code=>done(code===0));
    });
    logLaunch(target.name+(ok?' started':' failed'));
    if(ok)return;
  }
  throw Error('无法打开浏览器，请检查 Edge 或系统默认浏览器');
}
async function launch(){
  const interactive=!process.argv.includes('--link')&&!process.argv.includes('--serve');
  if(interactive)logLaunch('begin');
  const secret=owner();
  const bridge=await makeBridge();
  const bot=createFeishuRuntime({bridge,store:path.join(home,'console-data')});
  bridge.feishuInfo=bot.info;
  const server=createServer(bridge,secret,origin,path.join(home,'console-data','sessions.json'),owner);
  server.once('listening',bot.start);
  server.once('close',bot.stop);
  await new Promise((resolve,reject)=>{
    server.once('error',e=>e.code==='EADDRINUSE'?resolve():reject(e));
    server.listen(port,address,resolve);
  });
  try {
    if(process.argv.includes('--serve')) {
      if(!server.listening) {
        // A shortcut can win a race with the supervisor. Wait for that instance to exit.
        await launchURL(secret);
        const watcher=setInterval(async()=>{
          try{
            const r=await fetch(origin+'/',{signal:AbortSignal.timeout(2500),redirect:'error'});
            await r.body?.cancel();
          }catch{clearInterval(watcher)}
        },10000);
        return;
      }
      console.log('Autoloop console OK');
      return;
    }
    if(interactive)logLaunch(server.listening?'server started':'reusing server');
    let url;
    for(let attempt=0;attempt<3;attempt++){
      try {url=await launchURL(secret);break}
      catch(e){if(attempt===2)throw e;await sleep(300)}
    }
    if(process.argv.includes('--link')) console.log(url);
    else await openWindow(url);
  } catch(e){ if(server.listening)server.close(); throw e; }
}
if(import.meta.main ?? (process.argv[1] && realpathSync.native(process.argv[1]).toLowerCase()===import.meta.filename.toLowerCase())){
  launch().catch(e=>{
    logLaunch('failed '+(e.code||e.name));
    console.error(errorText(e));process.exitCode=1;
  });
}
