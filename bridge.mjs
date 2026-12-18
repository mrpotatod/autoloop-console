// All privileged hub credentials and file access stay in the local Node process.
import { existsSync, readFileSync, writeFileSync, renameSync, realpathSync, statSync, mkdirSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRules, resolveLocalCodex } from './rules.mjs';
import { diagnose, standardLayout } from './doctor.mjs';
import { createRoles } from './roles.mjs';
import { createService } from './service.mjs';
import { createWorkflows } from './workflows.mjs';
import { makePlanPrompt, parsePlan, readFinal } from './planner.mjs';
import { legacyPlans, collectResults, followupDraft } from './continuity.mjs';

export const home = path.join(homedir(), '.agent-autoloop');
export const data = path.join(home, 'console-data');
const codexHome = process.env.CODEX_HOME || path.join(homedir(), '.codex');
const load = file => JSON.parse(readFileSync(file,'utf8').replace(/^\uFEFF/,''));
const consoleVersion=load(new URL('./package.json',import.meta.url)).version;
export function invalid(message) { throw new Error(message); }
const allowed = (val, list) => list.includes(val) ? val : invalid('请检查选项');
const idOf = n => Number.isSafeInteger(n) && n > 0 ? n : invalid('编号无效');
const text = (s,max=1000) => typeof s === 'string' && s.length <= max && !s.includes('\0') ? s.trim() : invalid('文字过长或格式无效');
const pick = (o,keys) => Object.fromEntries(keys.split(' ').map(k=>[k,o[k]]));
const safeRuns = runs => runs.map(r=>pick(r,'id rule agent state attempts createdAt claimedAt finishedAt notBefore summary error usage stopping manual'));
const safeCards = cards => cards.map(c=>pick(c,'id kind state title text options recommend choice answer result rule createdAt decidedAt closedAt'));
function publicState(s){
  return {
    now:s.now,timezone:s.timezone,spending:s.spending,totals:s.totals,nextBefore:s.nextBefore,
    agents:s.agents.map(a=>({...pick(a,'id name use worker online seenAt totals'),until:a.limited?.until})),
    channels:s.channels.map(c=>pick(c,'id name online')),
    lines:s.lines.map(l=>({...pick(l,'name agent every next source'),paused:!!l.paused})),
    runs:safeRuns(s.runs),cards:safeCards(s.cards),recentCards:safeCards(s.recentCards)
  };
}

function settings(){
  let config='',models=[];
  try { config=readFileSync(path.join(codexHome,'config.toml'),'utf8').split(/^\s*\[/m)[0]; } catch {}
  const get = k => config.match(new RegExp('^\\s*'+k+'\\s*=\\s*["\\x27]([a-zA-Z0-9_.-]+)["\\x27]','m'))?.[1] || '';
  const current=get('model'), effort=get('model_reasoning_effort');
  try {
    const source=load(path.join(codexHome,'models_cache.json')).models;
    for(const m of source) {
      if(!/^[a-zA-Z0-9_.-]{1,100}$/.test(m.slug) || (m.visibility!=='list' && m.slug!==current)) continue;
      const efforts=(m.supported_reasoning_levels||[]).map(o=>o.effort).filter(x=>/^[a-z][a-z0-9_-]{0,30}$/.test(x));
      models.push({id:m.slug,efforts,defaultEffort:m.default_reasoning_level});
    }
  } catch {}
  return {models,current,effort,tier:get('service_tier')};
}
function directory(input) {
  const s=text(input,1024);
  if(!/^[a-z]:[\\/]/i.test(s) || /[:*?"<>|\x00-\x1f]/.test(s.slice(2))) invalid('请输入本地绝对路径，如 D:\\Projects');
  const p=realpathSync.native(s);
  if(!/^[a-z]:[\\/]/i.test(p) || !statSync(p).isDirectory()) invalid('请选择本地文件夹');
  return p;
}
async function folders(input) {
  if(input==='') {
    const drives=[];
    for(const l of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') if(existsSync(l+':\\')) drives.push(l+':\\');
    return {cwd:'',parent:null,folders:drives};
  }
  const cwd=directory(input), parent=path.dirname(cwd);
  const folders=(await readdir(cwd,{withFileTypes:true})).filter(d=>d.isDirectory()&&!/^[.$]/.test(d.name)).map(d=>d.name).sort((a,b)=>a.localeCompare(b,'zh'));
  return {cwd,parent:parent===cwd?'':parent,folders};
}

export async function makeBridge({root=home,app=path.join(root,'app'),store=path.join(root,'console-data')}={}) {
  if(root===home&&!standardLayout(home))invalid('控制台只支持默认数据目录和规则路径，请运行 node doctor.mjs 检查。');
  const mod = p=>import(pathToFileURL(path.join(app,p)).href);
  const file=path.join(store,'templates.json');
  const templates=()=>existsSync(file)?load(file):[];
  function saveTemplates(list){
    mkdirSync(store,{recursive:true});
    const tmp=file+'.'+randomUUID()+'.tmp';
    writeFileSync(tmp,JSON.stringify(list,null,2),{flag:'wx',mode:0o600});
    renameSync(tmp,file);
  }
  const {formatWhy}=await mod('cli/why.ts');
  const {parseCron,nextRun,describeCron}=await mod('kernel/cron.ts');
  async function hub(method,resource,body) {
    const {url,owner,hub}=load(path.join(root,'config.json'));
    if(!/^http:\/\/127\.0\.0\.1:\d{1,5}\/?$/.test(url)||!owner||url.replace(/\/$/,'')!=='http://'+hub?.listen)
      invalid('请在「连接检查」中核对本机 Autoloop 的地址和端口。');
    const res=await fetch(url.replace(/\/$/,'')+'/v1/'+resource,{
      method,redirect:'error',signal:AbortSignal.timeout(10000),
      headers:{authorization:'Bearer '+owner,'content-type':'application/json'},
      body:body===undefined?undefined:JSON.stringify(body)
    });
    if([401,403].includes(res.status))invalid('中台拒绝授权，请点「连接检查」核对本机安装。');
    const result=await res.json();
    if(!res.ok) invalid(result.error || '中台未接受请求');
    return result;
  }
  const state=()=>hub('GET','state');
  const localCodex=()=>resolveLocalCodex(load(path.join(root,'config.json')),load(path.join(root,'rules.json')));
  const linePath=(name,op)=>'rules/'+encodeURIComponent(name)+'/'+op;
  const run=name=>hub('POST',linePath(name,'run'),{});
  const models=()=>settings().models;
  const rules=createRules({home:root,app,models,state,run});
  const roles=createRoles(store,models);
  const service=createService({root,app,state});
  const history=name=>hub('GET','runs?'+new URLSearchParams({rule:name}));
  const finalFor=r=>readFinal(root,r.link||!rules.list().some(m=>m.name===r.rule)?r:{...r,use:'codex'});
  const workflows=createWorkflows({store,rules,state,models,history,readFinal:finalFor});
  const linked=legacyPlans(finalFor,async id=>{
    const {runs}=await hub('GET','state?before='+idOf(id+1));
    return runs.find(r=>r.id===id);
  });
  async function priorResults(parentId){
    const flow=workflows.list().find(f=>f.id===parentId);
    if(!flow||flow.mode==='plan'||flow.status!=='done')invalid('请从已完成的任务组发起续办。');
    const {runs}=await state();
    // Old completed runs can fall off the first history page.
    for(const task of flow.tasks){
      if(!runs.some(r=>r.id===task.run)&&Number.isSafeInteger(task.run)){
        const page=await hub('GET','state?before='+idOf(task.run+1));
        const row=page.runs.find(r=>r.id===task.run);
        if(row)runs.push(row);
      }
    }
    return {flow,preview:await collectResults(flow,runs,finalFor)};
  }
  let lastOnline=null,monitorError='',checking=false,dispatching=false;
  async function monitor(){
    if(checking||service.info().changing)return;
    checking=true;
    try{
      const {url}=load(path.join(root,'config.json'));
      if(!/^http:\/\/127\.0\.0\.1:\d{1,5}\/?$/.test(url))return;
      const res=await fetch(url.replace(/\/$/,'')+'/healthz',{redirect:'error',signal:AbortSignal.timeout(3500)});
      await res.body?.cancel();
      if(!res.ok)return await service.observe(false);
      lastOnline=Date.now();
      await service.observe(true);
      if(!dispatching&&!service.info().changing){
        dispatching=true;
        workflows.tick().then(()=>{monitorError=''},e=>{
          monitorError='调度暂时不可用，正在重试。'+(e.status?e.message:'');
        }).finally(()=>{dispatching=false});
      }
    }catch(e){
      await service.observe(e);
    }finally{checking=false}
  }
  function serviceInfo(){return {...service.info(),lastOnline,monitorError}}
  function available(){
    if(service.info().changing)invalid('正在调整并发数，请稍后再试');
  }
  function taskFrom(input){
    const task=pick(input,'id title prompt cwd model effort access role dependsOn');
    task.cwd=directory(input.cwd);
    return roles.assign(task);
  }
  async function findRun(id){
    const result=(await state()).runs.find(r=>r.id===id);
    if(result)return result;
    const page=await hub('GET','state?before='+(id+1));
    return page.runs.find(r=>r.id===id)||invalid('没有找到指定轮次');
  }
  const guardLine=async name=>{
    const s=await state();
    return s.lines.find(r=>r.name===name)||invalid('找不到这条规则，请刷新');
  };
  const defaultCwd=existsSync(path.join(store,'workspace.json')) ? load(path.join(store,'workspace.json')).cwd : process.cwd();
  async function bridge(op,b={}){
    switch(op) {
      case 'settings': return {...settings(),consoleVersion,defaultCwd,user:homedir(),templates:templates(),roles:roles.list(),service:serviceInfo()};
      case 'diagnose': return diagnose({root,app});
      case 'state': {
        const snapshot=await state(),s=publicState(snapshot);
        const flows=await linked(workflows.list(),snapshot.runs);
        let target=null;
        try {target=localCodex()}catch{/* Keep history and diagnostics accessible if the user removed Codex. */}
        return {...s,localCodex:target,managed:rules.list(),flows,roles:roles.list(),service:serviceInfo(),feishu:bridge.feishuInfo?.()};
      }
      case 'health': return serviceInfo();
      case 'capacity': {
        if(dispatching)invalid('正在派发任务，请稍后再调整');
        await service.setCapacity(b.capacity);
        return serviceInfo();
      }
      case 'role': return roles.update(b);
      case 'delrole': return roles.remove(b.id);
      case 'batch': {
        available();
        localCodex();
        if(!Array.isArray(b.tasks)||!b.tasks.length||b.tasks.length>12)invalid('每批可提交 1–12 个任务');
        const params={id:b.id,title:text(b.title,80),mode:allowed(b.mode,['team','batch']),tasks:b.tasks.map(taskFrom)};
        if(b.planId!==undefined){
          params.planId=text(b.planId,36);
          const flows=workflows.list();
          if(flows.some(f=>f.id===params.planId&&!f.rootId)){
            const list=await linked(flows,(await state()).runs);
            if(list.some(f=>f.planId===params.planId&&f.id!==b.id))invalid('方案已有对应执行记录，请核对后再操作。');
          }
        }
        return workflows.create(params);
      }
      case 'context': {
        const {preview}=await priorResults(text(b.parentId,36));
        return pick(preview,'results revision sourceTaskId');
      }
      case 'followup': {
        available();
        localCodex();
        const {flow,preview}=await priorResults(text(b.parentId,36));
        const draft=followupDraft(flow,preview,b,roles.list(),directory);
        available();
        return workflows.create(draft);
      }
      case 'plan': {
        available();
        localCodex();
        const goal=text(b.goal,4500)||invalid('请填写协作目标');
        const prompt=makePlanPrompt(goal,roles.list().map(r=>({name:r.name,instructions:r.instructions.slice(0,100)})));
        const task=taskFrom({id:b.taskId,title:'主代理拆分任务',prompt,cwd:b.cwd,model:b.model,effort:b.effort,access:'read',role:'',dependsOn:[]});
        return workflows.create({id:b.id,mode:'plan',title:goal.split('\n')[0].slice(0,50),tasks:[task]});
      }
      case 'draftplan': {
        const flow=workflows.list().find(w=>w.id===b.id&&w.mode==='plan');
        const step=flow?.tasks[0];
        if(!step?.run||flow.status!=='done')invalid('拆分任务尚未完成');
        const row=await findRun(idOf(step.run));
        if(row.rule!==step.rule)invalid('轮次与计划不匹配');
        const answer=await finalFor(row);
        return parsePlan(answer||row.summary||'');
      }
      case 'flowcontrol': return workflows.control(b.id,allowed(b.action,['pause','resume','cancel']));
      case 'output': {
        const row=await findRun(idOf(b.id));
        return {text:await finalFor(row)||row.summary||''};
      }
      case 'history': {
        const s=await hub('GET','state?before='+idOf(b.before));
        return {runs:safeRuns(s.runs),nextBefore:s.nextBefore};
      }
      case 'why': {
        const n=idOf(b.id), facts=await hub('GET','runs/'+n+'/why');
        return {timeline:formatWhy(n,facts)};
      }
      case 'folders': return folders(b.path);
      case 'cron': {
        const expr=text(b.cron,100), zone=(await state()).timezone;
        const spec=parseCron(expr);
        if(!spec) invalid('请输入合法的五段 Cron 表达式');
        const next=nextRun(spec,Date.now(),zone);
        if(next===null) invalid('这个计划没有可执行的日期');
        return {every:describeCron(expr),next,zone};
      }
      case 'template': {
        const current=templates(), title=text(b.title,60);
        if(!title||current.length>=150) invalid('请输入模板名称，最多保存 150 个模板');
        const prompt=text(b.prompt,12000);
        if(!prompt) invalid('请填写任务指令');
        const item={id:randomUUID(),title,prompt,cwd:directory(b.cwd),model:text(b.model,100),effort:text(b.effort,30),access:allowed(b.access,['read','edit'])};
        current.unshift(item);
        saveTemplates(current);
        return {templates:current};
      }
      case 'forget': {
        const list=templates().filter(t=>t.id!==b.id);
        saveTemplates(list);
        return {templates:list};
      }
      case 'submit': {
        available();
        const params=pick(b,'id prompt title model effort access cron cwd resume instructions');
        params.cwd=directory(b.cwd);
        if(params.cron && !parseCron(text(params.cron,100))) invalid('请检查定时时间');
        return await rules.submit(params);
      }
      case 'schedule': {
        available();
        return rules.updateSchedule(pick(b,'name revision instructions resume'));
      }
      case 'remove': return await rules.remove(text(b.name,255)) || {ok:true};
      case 'rule': {
        available();
        const line=await guardLine(text(b.name,255));
        const action=allowed(b.action,['pause','resume','run']);
        if(action==='run') return {run:(await run(line.name)).run};
        const res=await hub('POST',linePath(line.name,action),{});
        return {ok:true,skipped:res.skipped?.count||0};
      }
      case 'stop': {
        const id=idOf(b.id);
        await hub('POST','runs/'+id+'/cancel',{});
        return {ok:true};
      }
      case 'answer': case 'resolve': {
        const id=idOf(b.id), card=(await state()).cards.find(c=>c.id===id);
        if(!card) invalid('这张卡片已经处理，请刷新');
        const body={};
        if(op==='resolve') {
          body.reason=text(b.text)||invalid('请填写结束原因');
        } else if(card.kind==='ask') {
          if(b.choice!==undefined) {
            if(!Number.isInteger(b.choice)||b.choice<0||b.choice>=card.options.length) invalid('选项无效');
            body.choice=b.choice;
          }
          if(b.text) body.text=text(b.text);
          if(body.choice===undefined&&!body.text) invalid('请选择一项或输入回复');
        }
        const res=await hub('POST','cards/'+id+'/'+op,body);
        return {changed:res.changed,state:res.state};
      }
      default: invalid('未知操作');
    }
  };
  bridge.monitor=monitor;
  bridge.tick=()=>workflows.tick();
  return bridge;
}
