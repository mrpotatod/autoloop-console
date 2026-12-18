import {poller} from './reconnect.js';
import {teamPage} from './team.js';
const $=id=>document.getElementById(id);
const paths={
users:'M15 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M12 7a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0M16 4a3.5 3.5 0 0 1 0 7m2 4a4 4 0 0 1 4 4v2',
settings:'M3 6h3m4 0h11M3 12h10m4 0h4M3 18h5m4 0h9M10 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0M17 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0M12 18a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
spark:'M10 3q1 8 8 9-7 1-8 9-1-8-8-9 7-1 8-9zM19 2v6m-3-3h6',
branch:'M5 6v12M5 9q0 7 10 7h3m-3-3 3 3-3 3M8 5a3 3 0 1 1-6 0 3 3 0 1 1 6 0M8 19a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
grid:'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
history:'M3 12a9 9 0 1 0 2-5.7L3 9m0-5v5h5 M12 7v5l3 2',
calendar:'M5 5h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V7q0-2 2-2M7 3v4m10-4v4M3 10h18M8 14h1m3 0h1m3 0h1M8 17h1m3 0h1',
layers:'m12 3 10 5-10 5L2 8z M2 12l10 5 10-5 M2 16l10 5 10-5',
bell:'M18 9a6 6 0 0 0-12 0c0 6-3 6-3 8h18c0-2-3-2-3-8M10 20q2 2 4 0',
computer:'M4 4h16q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V6q0-2 2-2M12 18v3m-4 0h8',
refresh:'M20 9A8.5 8.5 0 0 0 4 8M20 4v5h-5M4 15a8.5 8.5 0 0 0 16 1M4 20v-5h5',
compose:'M13 4H5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h13a2 2 0 0 0 2-2v-7 M16 5l3 3 M19 2l3 3-11 11-4 1 1-4z',
down:'m6 9 6 6 6-6',right:'m9 6 6 6-6 6',arrow:'M4 12h16m-6-6 6 6-6 6',arrowUp:'M6 18 18 6M6 6h12v12',
expand:'M9 4H4v5m11-5h5v5M4 15v5h5m6 0h5v-5',
folder:'M4 5h6l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z',
box:'m12 2 9 5v10l-9 5-9-5V7zM3 7l9 5 9-5m-9 5v10M7.5 4.5l9 5',
gauge:'M3 18a10 10 0 1 1 18 0H3Zm9-4 5-5m-5 4a1 1 0 1 0 .1 0',
shield:'M12 2q4 3 9 3v6q0 7-9 11-9-4-9-11V5q5 0 9-3ZM8 12l3 3 5-6',
bookmark:'M6 4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v17l-6-4-6 4z',
clock:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l3 2',
play:'M6 4.8q0-1.8 1.6-.9l12 7.2q1.5.9 0 1.8l-12 7.2q-1.6.9-1.6-.9z',
activity:'M2 12h5l3-9 4 18 3-9h5',
running:'M12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2M5 19l2-2M17 7l2-2',
check:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M8 12l3 3 5-6',
task:'M6 3h8l5 5v12q0 1-1 1H6q-1 0-1-1V4q0-1 1-1zM14 3v6h5M9 13h6m-6 4h4',
search:'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0m-2 5 6 6',
lock:'M6 10h12a1 1 0 0 1 1 1v9H5v-9a1 1 0 0 1 1-1zm2 0V7a4 4 0 0 1 8 0v3m-4 4v2',
close:'M6 6l12 12M6 18 18 6',plus:'M12 4v16M4 12h16',pause:'M8 5v14M16 5v14',
copy:'M8 8h13v13H8zM4 16H3V3h13v1',back:'M20 12H4m6-6-6 6 6 6',stop:'M5 5h14v14H5z',
trash:'M4 7h16M9 7V4h6v3m-9 0 1 14h10l1-14m-8 4v6m4-6v6'
};
function svg(name){return `<svg viewBox="0 0 24 24" fill="${name==='play'?'currentColor':'none'}" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[name]}"/></svg>`}
const ic=name=>'<i>'+svg(name)+'</i>';
document.querySelectorAll('[data-i]').forEach(e=>e.innerHTML=svg(e.dataset.i));
$('waves').innerHTML=Array.from({length:40},(_,i)=>`<path d="M-20 ${97-i*.69} C80 ${28+i*.9} 123 ${154-i*.75} 218 ${81+i*.83} S350 ${-29+i*2.3} 450 ${55+i*1.4}" stroke="${i%3===0?'#87ebff':'#9cb5ff'}" stroke-opacity="${.76-i*.014}" stroke-width=".82" fill="none"/>`).join('');
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const num=n=>Number(n||0).toLocaleString('en-US');
const titles={home:'工作台',team:'多 Agent 协作',runs:'任务记录',schedule:'定时任务',templates:'模板库',inbox:'待处理'};
const filters={all:'全部',running:'进行中',done:'已完成',other:'其他',rules:'任务规则'};
const inProgress=r=>['claimed','queued','unknown'].includes(r.state);
const namedModel=m=>m?m.replace(/^gpt-/i,'GPT-').replace(/-(astra|luna|sol|terra)$/i,(_,x)=>' '+x[0].toUpperCase()+x.slice(1)):'跟随 Codex';
const labels={low:'低',medium:'中等',high:'高',xhigh:'超高',max:'最大',ultra:'极高',persistent:'持续'};
const mode=m=>m==='edit'?'工作区可写':'只读';
let cfg, snap, lastOK=0, page='home',filter='all',period='today',older=[],nextPage,moreUsed=false;
let token=sessionStorage.getItem('autoloop.session'),timer,refreshPromise, draftID=crypto.randomUUID();
let folder, pending, prevSignature, online=false;
const modal=$('modal');
const clock=(v,date=false)=>v?new Date(v).toLocaleString('zh-CN',{timeZone:snap?.timezone||'Asia/Shanghai',...(date?{month:'2-digit',day:'2-digit'}:{}),hour:'2-digit',minute:'2-digit',...(!date?{second:'2-digit'}:{}),hour12:false}):'—';
function duration(r){
  if(!r.claimedAt)return '—';
  const secs=Math.max(0,Math.round((Date.parse(r.finishedAt||snap.now)-Date.parse(r.claimedAt))/1000));
  return [secs>=3600?Math.floor(secs/3600)+' 时':'',secs>=60?Math.floor(secs/60)%60+' 分':'',secs<3600?secs%60+' 秒':''].filter(Boolean).join(' ');
}
function gate(msg){
  document.title='Autoloop · 需要重新打开';
  modal.close();$('main').hidden=true;$('gate').hidden=false;
  $('gate').innerHTML=`<img src="/logo.svg" alt=""><h2>Autoloop 控制台</h2><p>${esc(msg)}</p>`;
  $('status').textContent='未连接';$('connection').classList.remove('online');
}
async function api(op,body={}){
  let resp;
  try {resp=await fetch('/api/'+op,{method:'POST',headers:{'Content-Type':'application/json','X-Autoloop':'1',Authorization:'Bearer '+(token||'')},body:JSON.stringify(body),signal:AbortSignal.timeout(op==='capacity'?240000:['settings','state'].includes(op)?12000:op==='health'?2500:35000)});}
  catch{throw Error(op==='state'?'正在重新连接本机控制台。':'未收到响应，请先核对任务记录，避免重复提交。')}
  const result=await resp.json();
  if(resp.status===403){sessionStorage.removeItem('autoloop.session');token=null;gate(result.error||'登录已失效，请双击桌面快捷方式重新进入。')}
  if(!resp.ok)throw Error(result.error||'操作失败');
  return result;
}
function toast(msg,bad=false){
  if(modal.open && bad){
    $('modalErr').textContent=msg;$('modalErr').hidden=false;$('modalErr').scrollIntoView({block:'nearest'});return;
  }
  clearTimeout(timer);$('toast').className=bad?'error':'';$('toast').textContent=msg;$('toast').hidden=false;
  timer=setTimeout(()=>$('toast').hidden=true,bad?6500:3000);
}
function dialog(title,body,foot='',wide=false){
  modal.className=wide?'wide':'';
  modal.innerHTML=`<div class="row dialoghead"><h2 id="modalTitle">${esc(title)}</h2><button aria-label="关闭" class="iconbtn" data-act="close">${ic('close')}</button></div><div class="dialogbody stack">${body}</div><div hidden class="inlineError" id="modalErr"></div>${foot?'<div class="dialogfoot">'+foot+'</div>':''}`;
  if(!modal.open)modal.showModal();
  modal.scrollTop=0;
}
const btn=(act,label,cls='btn',icon='',key='')=>`<button class="${cls}" data-act="${act}" data-key="${esc(key)}">${icon?ic(icon):''}${esc(label)}</button>`;
const cancel=()=>btn('close','取消');
const ok=(label='确定',danger=false)=>cancel()+btn('confirm',label,danger?'btn danger':'btn primary');
const block=(msg,cl='detail')=>`<div class="${cl}">${esc(msg)}</div>`;
const field=(label,inner)=>`<label class="field"><span>${esc(label)}</span>${inner}</label>`;
const pairs=list=>`<div class="pair">${list.map(([k,v])=>'<span>'+esc(k)+'</span><span>'+esc(v)+'</span>').join('')}</div>`;
function confirmBox(title,msg,label,fn,danger=false){
  pending=fn;
  dialog(title,block(msg,'detail long'),ok(label,danger));
}
const empty=(label,note='',action='')=>`<div class="empty">${ic('layers')}<h3>${esc(label)}</h3><p>${esc(note)}</p>${action}</div>`;
const options=(a,v)=>a.map(([id,name])=>`<option value="${esc(id)}" ${v===id?'selected':''}>${esc(name)}</option>`).join('');
const modelInfo=()=>cfg.models.find(x=>x.id===($('model').value||cfg.current));
function efforts(value) {
  const m=modelInfo();
  const levels=m?.efforts||[];
  const defaultVal=value!==undefined?value:($('model').value===cfg.current?cfg.effort:m?.defaultEffort);
  const vals=levels.map(k=>[k,k[0].toUpperCase()+k.slice(1)+(labels[k]?' · '+labels[k]:'')]);
  $('effort').innerHTML=options([['','跟随 Codex'],...vals],defaultVal);
}
function setForm(t){
  $('prompt').value=t.prompt||'';$('cwd').value=t.cwd;$('model').value=t.model||'';
  if($('model').selectedIndex===-1) $('model').value='';
  efforts(t.effort||'');$('access').value=t.access||'read';changed();
}
function changed(){
  $('charCount').textContent=num($('prompt').value.length)+' / 12,000';
  draftID=crypto.randomUUID();
}
function draft(){
  const d=Object.fromEntries(['prompt','cwd','model','effort','access'].map(k=>[k,$(k).value.trim()]));
  if(!d.prompt){$('prompt').focus();throw Error('请先填写任务指令')}
  if(!d.cwd){$('cwd').focus();throw Error('请先选择工作目录')}
  return {...d,id:draftID};
}
const modelsLabel=d=>namedModel(d.model)+' · '+(d.effort||'默认')+' · '+mode(d.access);
function go(p,f='all'){
  if(!cfg||!titles[p])return;
  modal.close();page=p;filter=f;$('search').value='';
  if(location.hash!=='#'+page) history.pushState({},'','#'+page);
  window.scrollTo(0,0);render();
}
function updateHome(){
  const use=snap?.spending?.[period];
  $('usageBody').innerHTML=`<div class="total">${use?num(use.tokens):'—'}</div><div class="usub">${use?`${num(use.rounds)} 轮执行<b></b>${use.missingTokens?'部分用量未上报':'缓存占比 '+(use.tokens?Math.round(use.cached*100/use.tokens):0)+'%'}`:'暂无数据'}</div>`;
  document.querySelectorAll('[data-period]').forEach(e=>e.classList.toggle('on',e.dataset.period===period));
  const total=snap?.totals;
  $('counts').innerHTML=[
    ['running','运行中',total?.running,'running',''],
    ['inbox','待处理',total?.attention,'clock','gold'],
    ['done','已完成',total?.done,'check','teal']
  ].map(([action,title,n,icon,color])=>`<button class="stat" data-act="stat" data-key="${action}"><span class="square ${color}">${ic(icon)}</span>${title}<strong>${n??'—'}</strong>${ic('right')}</button>`).join('');
}
function allRuns(){
  const rows=snap?.runs||[];
  const ids=new Set(rows.map(r=>r.id));
  return [...rows,...older.filter(r=>!ids.has(r.id))];
}
const managed=name=>snap?.managed?.find(m=>m.name===name);
const taskTitle=name=>managed(name)?.title||name;
const statOf=r=>r.stopping&&inProgress(r)?['停止中','amber']:({
  done:['已完成',''],nothing:['无需处理','gray'],cancelled:['已停止','gray'],claimed:['运行中','blue'],
  queued:[r.attempts?'等待重试':'排队中','amber'],unknown:['状态未知','red']
}[r.state]||[r.state,'gray']);
const pill=([name,color])=>`<span class="pill ${color}">${esc(name)}</span>`;
const tokens=r=>r.usage?.input!=null||r.usage?.output!=null?num((r.usage.input||0)+(r.usage.output||0)):'—';
function records(){
  const recent=page==='home',query=$('search').value.toLowerCase().trim();
  $('recentHead').hidden=!recent;$('filters').hidden=recent;
  $('filterButtons').innerHTML=Object.entries(filters).map(([k,label])=>btn('filter',label,filter===k?'active':'','',k)).join('');
  if(!recent&&filter==='rules'){
    const lines=(snap?.lines||[]).filter(l=>l.name.toLowerCase().includes(query));
    $('table').innerHTML=lines.map(l=>lineRow(l)).join('')||empty('没有匹配的规则');
    $('pagination').hidden=true;return;
  }
  const rows=recent?allRuns().slice(0,5):allRuns().filter(r=>{
    const hits=filter==='all'||(filter==='running'?inProgress(r):filter==='done'?r.state==='done':!inProgress(r)&&r.state!=='done');
    return hits&&('#'+r.id+' '+r.rule+' '+r.summary).toLowerCase().includes(query);
  });
  const table=rows.map(r=>{
    const note=r.summary||r.error||namedModel(managed(r.rule)?.model||cfg.current);
    return `<tr tabindex="0" data-run="${r.id}" aria-label="查看第 ${r.id} 轮详情">
      <td><div class="taskname"><span class="square">${ic(managed(r.rule)?.cron?'calendar':'task')}</span>
      <div class="taskcopy"><strong>${esc(taskTitle(r.rule))}</strong><small>#${r.id} · ${esc(note)}</small></div></div></td>
      <td>${pill(statOf(r))}</td><td>${clock(r.createdAt,true)}</td><td>${duration(r)}</td><td>${tokens(r)}</td><td>${ic('right')}</td></tr>`;
  }).join('');
  $('table').innerHTML=rows.length?`<table><thead><tr><th>任务名称</th><th>状态</th><th>创建时间</th><th>耗时</th><th>Token</th><th></th></tr></thead><tbody>${table}</tbody></table>`:empty(recent?'暂无任务':'没有匹配的任务',recent?'执行后，最新进展会显示在这里。':'尝试切换筛选条件或加载更早记录。');
  $('pagination').hidden=recent||!nextPage;
}
function lineRow(line){
  const m=managed(line.name);
  const tag=line.paused?pill(['已暂停','gray']):line.next?pill(['已启用','']):'';
  return `<section class="card ${page==='schedule'?'panel':''}"><div class="row"><div class="entry"><span class="square">${ic(line.next?'calendar':'task')}</span><h3>${esc(taskTitle(line.name))}</h3></div>${tag}</div>
   ${m?block(m.prompt,'note'):''}
   <div class="meta">${line.next?`<span>${ic('clock')}${esc(line.every)}</span><span>${line.paused?'已暂停':'下次 '+clock(line.next,true)}</span>`:'<span>手动触发</span>'}
   <span>${esc(m?modelsLabel(m):line.agent)}</span>${m?'<span>'+ic('folder')+esc(m.cwd)+'</span>':''}</div>
   <div class="row wrap"><div class="cluster">${!line.paused?btn('rerun','立即执行','btn','play',line.name):''}${btn(line.paused?'resume':'pause',line.paused?'恢复':'暂停','btn',line.paused?'play':'pause',line.name)}</div>
   ${m?`<div class="cluster">${btn('reuse','填入工作台','link','copy',m.name)}${btn('remove','移除规则','quiet red','trash',m.name)}</div>`:''}</div></section>`;
}
function templates(){
  const list=cfg.templates;
  return list.length?`<div class="tiles">${list.map(t=>`<div class="panel tile"><div class="entry"><span class="square violet">${ic('bookmark')}</span><h3>${esc(t.title)}</h3></div><p>${esc(t.prompt)}</p><div class="note">${esc(modelsLabel(t))}<br>${esc(t.cwd)}</div><div class="row">${btn('use','使用模板','btn','copy',t.id)}${btn('forget','删除','quiet red','trash',t.id)}</div></div>`).join('')}</div>`:`<div class="panel">${empty('还没有保存模板','在工作台填写指令后，点击「保存为模板」。',btn('new','新建任务','btn primary','plus'))}</div>`;
}
function inbox(){
  const open=snap?.cards||[],closed=snap?.recentCards||[];
  function card(c){return `<article class="panel card"><div class="row"><h3>${esc(c.title)}</h3>${pill(c.state==='open'?['待处理','amber']:c.state==='decided'?['已回答','blue']:['已结束',''])}</div><div class="note">#${c.id} · ${esc(taskTitle(c.rule))} · ${clock(c.createdAt,true)}</div>${block(c.text||'','note')}
  ${c.state==='open'?`<div class="cluster">${btn('answer',c.kind==='ask'?'回答并继续':'标为已处理','btn primary','check',c.id)}${btn('resolve','结束此事','quiet','',c.id)}</div>`:block(c.result||c.answer||c.options?.[c.choice]||'已处理')}</article>`}
  return `<div class="stack">${open.map(card).join('')||'<div class="panel">'+empty('暂无待处理事项','需要你决定的问题会显示在这里。')+'</div>'}${closed.length?'<h2 class="sectionhead">最近处理</h2>'+closed.map(card).join(''):''}</div>`;
}
function render(){
  $('pageTitle').textContent=titles[page];document.title='Autoloop · '+titles[page];
  document.querySelectorAll('nav [data-page]').forEach(e=>e.classList.toggle('active',e.dataset.page===page));
  $('home').hidden=page!=='home';$('records').hidden=!['home','runs'].includes(page);
  $('other').hidden=!$('records').hidden||page==='team';
  $('team').hidden=page!=='team';
  $('capacityText').textContent='并发 '+(snap?.totals.running||0)+' / '+(snap?.service?.capacity??cfg.service?.capacity??'—');
  if(page==='team')team.render();
  $('notif').hidden=!snap?.cards.length;
  if(page==='home')updateHome();
  if(!$('records').hidden)records();
  if(page==='templates') $('other').innerHTML=templates();
  if(page==='inbox') $('other').innerHTML=inbox();
  if(page==='schedule'){
    const lines=snap?.lines.filter(l=>l.next)||[];
    $('other').innerHTML=`<div class="stack"><div class="row"><span class="note">按 ${esc(snap?.timezone||'中台时区')} 调度，共 ${lines.length} 条</span>${btn('newSchedule','新建定时任务','btn primary','plus')}</div>${lines.map(lineRow).join('')||'<div class="panel">'+empty('暂无定时任务','在工作台填写任务指令，然后选择「定时执行」。')+'</div>'}</div>`;
  }
}
async function refresh(force=false){
  if(refreshPromise)await refreshPromise;
  if(!token)return;
  refreshPromise=(async()=>{
    try {
      const s=await api('state');
      if(!online&&lastOK)toast('已重新连接中台，任务状态已同步');
      snap=s;online=true;lastOK=Date.now();cfg.roles=s.roles||[];cfg.service=s.service;
      if(!moreUsed)nextPage=s.nextBefore;
      $('status').textContent='中台在线';$('connection').classList.add('online');
      const target=localAgent(s);
      const msg=s.service?.monitorError||s.service?.lastError||(!target?'找不到匹配的本机 Codex，请点「连接检查」查看原因。':!target.online?'Codex 执行端离线，提交的任务可能会排队。':'');
      $('warning').hidden=!msg;$('warning').textContent=msg;
      $('syncText').textContent='更新于 '+clock(s.now);
      const sign=JSON.stringify({...s,now:null,service:{...s.service,lastOnline:null}});
      if(force||sign!==prevSignature||s.runs.some(inProgress))render();
      prevSignature=sign;
    } catch(e) {
      if(!token)return;
      online=false;$('status').textContent='自动重连中';$('connection').classList.remove('online');
        let reason=e.message;
        try{
          const info=await api('health');cfg.service=info;
          reason=info.changing?'正在调整并发上限并重启中台。':info.lastError||reason;
        }catch{}
        if(!token)return;
        $('warning').hidden=false;$('warning').textContent=reason+' 将自动重试。'+(lastOK?' 当前显示上次同步的记录。':'');
      if(!snap)render();
    }
  })();
  await refreshPromise;refreshPromise=null;
}

function fill(t){
  const apply=()=>{go('home');setForm(t);$('prompt').focus()};
  if($('prompt').value.trim()&&$('prompt').value.trim()!==t.prompt) confirmBox('替换当前草稿','工作台中尚未提交的指令将被替换。','替换',apply);
  else apply();
}
function localAgent(s){
  const t=s?.localCodex;
  return t&&s.agents.find(a=>a.id===t.id&&a.worker===t.worker&&a.use==='codex');
}
async function diagnosis(){
  dialog('连接检查',block('正在检查本机安装和中台连接，不会调用模型。','note'));
  const result=await api('diagnose');
  if(!modal.open)return;
  const ready=result.ok&&result.checks.some(c=>c.id==='hub'&&c.status==='ok');
  const rows=result.checks.map(c=>{
    const badge=pill({ok:['通过',''],warn:['提醒','amber'],error:['需处理','red']}[c.status]);
    return '<section class="checkRow">'+badge+'<div><strong>'+esc(c.label)+'</strong>'+block(c.message,'note')+(c.fix?block(c.fix,'repair'):'')+'</div></section>';
  }).join('');
  dialog('连接检查',block(ready?'中台和本机 Codex 执行端已连接。可以用只读示例验证首次执行。':'请先按下面的提示处理，再点「重新检查」。',ready?'readyMsg':'hint')+rows+
    block('检查只读取本机状态，不发送任务，也不会要求你输入密钥。','note'),
    btn('close','关闭')+btn('diagnose','重新检查','btn','refresh')+(ready?btn('sample','填入只读示例','btn primary'):''));
}
function sample(){
  const apply=()=>{
    go('home');$('access').value='read';
    $('prompt').value='请只回复「Autoloop 已连接」，不要使用工具，不要读取或修改任何文件。';
    changed();$('prompt').focus();toast('已填入示例，尚未执行。确认工作目录后点「立即执行」。');
  };
  if($('prompt').value.trim())confirmBox('替换工作台草稿','将用只读示例替换工作台现有指令。不会提交任务。','替换',apply);
  else apply();
}
function info(){
  const a=localAgent(snap);
  const channel=snap?.channels.find(c=>c.id==='desktop');
  dialog('连接信息',pairs([
    ['控制台版本',cfg.consoleVersion],['Autoloop',online?'在线':'离线'],['执行电脑',a?.worker||'—'],['Codex',online?(a?.online?'在线':'离线'):'等待连接'],
    ['桌面通知',channel?.online?'在线':'离线'],['中台时区',snap?.timezone||'—'],['默认模型',namedModel(cfg.current)],['默认推理强度',cfg.effort||'跟随模型'],['服务等级',cfg.tier||'默认'],
    ['排队中',snap?.totals.queued??'—'],['近 7 天用量',num(snap?.spending.week.tokens)+' Token']
  ])+block('控制台只连接本机中台。关闭页面后，已提交任务和定时计划由 Autoloop 继续执行。模板保存在本机。','note'),btn('lock','锁定页面','btn','lock')+btn('diagnose','连接检查')+btn('close','知道了','btn primary'));
}
let folderTarget=null;
async function browse(at){
  const d=await api('folders',{path:at});
  folder=d.cwd;
  const dirs=d.folders.map(x=>[d.cwd?d.cwd.replace(/[\\/]$/,'')+'\\'+x:x,x]);
  if(d.parent!==null) dirs.unshift([d.parent,'上一级']);
  dialog('选择工作目录',`<div class="cluster">${btn('dir','磁盘','link','computer','')}${btn('dir','用户目录','link','folder',cfg.user)}${btn('dir','工作台目录','link','grid',cfg.defaultCwd)}</div>`+block(d.cwd||'本机磁盘')+`<div class="picker">${dirs.map(([p,x],i)=>`<button class="pick" data-act="dir" data-key="${esc(p)}">${ic(!i&&d.parent!==null?'back':'folder')}${esc(x)}${ic('right')}</button>`).join('')}</div>`,cancel()+(folder?btn('chooseFolder','选择此目录','btn primary'):''));
}
async function details(id){
  const r=allRuns().find(x=>x.id===id)||(await api('history',{before:id+1})).runs.find(x=>x.id===id);
  if(!r)throw Error('任务已更新，请刷新');
  const m=managed(r.rule),active=inProgress(r);
  const line=snap.lines.find(l=>l.name===r.rule);
  dialog('第 '+id+' 轮 · '+taskTitle(r.rule),`<div class="row">${pill(statOf(r))}${active?btn('detail','刷新进度','link','refresh',id):''}</div>`+
    pairs([['创建时间',clock(r.createdAt,true)],['执行耗时',duration(r)],['Token 用量',tokens(r)+(r.usage?.cached?'（缓存 '+num(r.usage.cached)+'）':'')],...(m?[['执行配置',modelsLabel(m)],['工作目录',m.cwd]]:[['执行端',r.agent]])])+
    (m?'<h3>任务指令</h3>'+block(m.prompt):'')+
    (r.summary?'<h3>结果摘要</h3>'+block(r.summary):'')+
    (r.state==='done'?btn('output','查看最终回复','link','task',id):'')+
    (r.error?block(r.error,'hint'):'')+'<h3>执行时间线</h3><div class="detail mono" id="why">正在加载…</div>',
    (m?btn('reuse','填入工作台','btn','copy',m.name):'')+
    (active?(!r.stopping?btn('stop','停止任务','btn danger','stop',id):''):line&&!line.paused?btn('rerun','再次执行','btn primary','play',r.rule):'')+btn('close','关闭'),true);
  const target=$('why');
  try {
    const {timeline}=await api('why',{id});
    target.textContent=timeline;
    // Only enable the local Codex protocol for a canonical thread ID in a timeline entry.
    const thread=timeline.match(/^\d\d-\d\d \d\d:\d\d:\d\d  会话：(codex:\/\/threads\/[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})$/m);
    if(thread){
      const link=document.createElement('a');
      link.href=thread[1];
      link.className='threadLink';
      link.textContent='在 Codex 中打开原会话 ↗';
      target.before(link);
    }
  }
  catch(e){target.textContent=e.message}
}
function answerDialog(id,resolve){
  const card=snap.cards.find(c=>c.id===id);
  if(!card)throw Error('未找到待处理卡片');
  const ask=card.kind==='ask';
  const choices=card.options.map((name,i)=>[String(i),name+(card.recommend===i?'（推荐）':'')]);
  pending=async()=>{
    const body={id};
    if($('choice')?.value)body.choice=Number($('choice').value);
    if($('answerText'))body.text=$('answerText').value.trim();
    const result=await api(resolve?'resolve':'answer',body);
    modal.close();toast(result.changed?'已处理':'卡片已由其他终端处理');await refresh(true);
  };
  dialog(card.title,block(card.text||'请确认处理方式')+
    (!resolve&&ask?field('选择回答',`<select id="choice">${options([['','选择一项或填写文字回复'],...choices],'')}</select>`):'')+
    (resolve||ask?field(resolve?'结束原因（不再续办）':'文字回复',`<textarea id="answerText" rows="3" maxlength="1000" placeholder="${resolve?'请输入原因':'也可以输入你的想法'}"></textarea>`):''),ok(resolve?'结束此事':ask?'回答并继续':'已处理',resolve));
}
function cron(){
  const freq=$('freq').value;
  const [hr,min]=$('time').value.split(':').map(Number);
  if(freq==='custom')return $('expr').value.trim();
  if(!Number.isInteger(hr)||!Number.isInteger(min))return '';
  return min+' '+hr+' * * '+(freq==='weekdays'?'1-5':freq==='weekly'?$('day').value:'*');
}
let previewID=0;
async function preview(){
  const id=++previewID, freq=$('freq').value, target=$('preview');
  $('dayField').hidden=freq!=='weekly';$('timeField').hidden=freq==='custom';$('exprField').hidden=freq!=='custom';
  const value=cron();
  target.textContent='正在计算下次执行时间…';
  try{
    const data=await api('cron',{cron:value});
    if(id===previewID)target.textContent='下次执行 '+clock(data.next,true)+' · '+data.zone+' · '+value;
  }catch(e){if(id===previewID)target.textContent=e.message}
}
const nameInput=(title,required=false)=>field(title,`<input autocomplete="off" id="taskTitle" maxlength="60" placeholder="${required?'请输入名称':'留空时自动使用指令首行'}">`);
function submitDialog(scheduled){
  const d=draft();
  if(!online)throw Error('中台离线，请先检查连接');
  pending=async()=>{
    const title=$('taskTitle').value.trim();
    const schedule=scheduled?cron():'';
    if(scheduled&&!schedule)throw Error('请填写执行时间');
    if(scheduled)await api('cron',{cron:schedule});
    const result=await api('submit',{...d,title,cron:schedule});
    modal.close();$('prompt').value='';changed();go(scheduled?'schedule':'home');
    toast(scheduled?'定时任务已创建':'已提交第 '+result.run+' 轮');
    await refresh(true);
  };
  let extra='';
  if(scheduled)extra=`<div class="cluster"><label class="field short"><span>重复频率</span><select id="freq">${options([['daily','每天'],['weekdays','工作日（周一至周五）'],['weekly','每周'],['custom','自定义 Cron']],'daily')}</select></label>
  <label class="field short" id="dayField" hidden><span>星期</span><select id="day">${options(Array.from('一二三四五六日',(x,i)=>[String(i+1),'周'+x]),'1')}</select></label>
  <label class="field short" id="timeField"><span>执行时间</span><input id="time" type="time" value="09:00"></label></div>
  <label class="field" id="exprField" hidden><span>五段 Cron · 分 时 日 月 周</span><input id="expr" maxlength="100" value="0 9 * * 1-5"></label>
  <div id="preview" class="note"></div>`;
  dialog(scheduled?'定时执行':'确认执行',nameInput('任务名称（可选）')+extra+
    pairs([['工作目录',d.cwd],['调用模型',namedModel(d.model)],['推理强度',d.effort||'跟随 Codex'],['执行权限',mode(d.access)]])+block(d.prompt)+
    block((d.access==='edit'?'允许在工作区修改文件。':'')+(scheduled?'计划会重复运行并使用 Codex 额度。':'执行将使用 Codex 额度。')+'指令会保存在本机规则和历史中，请勿填写密钥。',d.access==='edit'||scheduled?'hint':'note'),ok(scheduled?'创建定时任务':'确认执行'));
  if(scheduled){
    for(const k of ['day','time','freq','expr'])$(k).addEventListener('input',preview);
    preview();
  }
}
function saveDialog(){
  const d=draft();
  pending=async()=>{
    cfg.templates=(await api('template',{...d,title:$('taskTitle').value})).templates;
    modal.close();toast('已保存到模板库');
  };
  dialog('保存为模板',nameInput('模板名称',true)+block(d.prompt)+block(modelsLabel(d)+' · '+d.cwd,'note'),ok('保存模板'));
  $('taskTitle').focus();
}
async function action(a,k){
  switch(a){
    case 'output':{
      const {text}=await api('output',{id:Number(k)});
      dialog('第 '+k+' 轮 · 最终回复',block(text||'未记录完整回复','detail long')+block('仅能读取到摘要时显示中台摘要。','note'),btn('close','关闭'),true);break;
    }
    case 'close':modal.close();break;
    case 'confirm': await pending();break;
    case 'info':info();break;
    case 'diagnose':await diagnosis();break;
    case 'sample':sample();break;
    case 'hideGuide':
      $('startGuide').hidden=true;
      try{localStorage.setItem('autoloop.guide.dismissed','1')}catch{}
      break;
    case 'lock':
      try{await api('logout')}catch{}
      token=null;sessionStorage.removeItem('autoloop.session');
      history.replaceState({},'','/');location.reload();break;
    case 'refresh':await refresh(true);if(online)toast('已刷新');break;
    case 'expand':
      pending=()=>{$('prompt').value=$('largePrompt').value;changed();modal.close()};
      dialog('编辑任务指令',field('任务指令',`<textarea id="largePrompt" maxlength="12000" spellcheck="false">${esc($('prompt').value)}</textarea>`),ok('完成'),true);
      $('largePrompt').focus();break;
    case 'browse':folderTarget=null;try{await browse($('cwd').value)}catch{await browse('')}break;
    case 'dir':await browse(k);break;
    case 'chooseFolder':if(folderTarget){folderTarget(folder);folderTarget=null}else{$('cwd').value=folder;changed()}modal.close();break;
    case 'save':saveDialog();break;
    case 'chooseTemplate':
      dialog('使用模板',cfg.templates.length?`<div class="picker">${cfg.templates.map(t=>`<button class="pick" data-act="use" data-key="${esc(t.id)}">${ic('bookmark')}<div><strong>${esc(t.title)}</strong><small>${esc(modelsLabel(t))}</small></div>${ic('right')}</button>`).join('')}</div>`:empty('还没有模板','填写指令后点击「保存为模板」，下次就可以直接使用。'),btn('close','返回'));break;
    case 'forget':
      confirmBox('删除模板','只删除模板，已提交的任务不受影响。','删除',async()=>{cfg.templates=(await api('forget',{id:k})).templates;modal.close();render();toast('模板已删除')},true);break;
    case 'use':fill(cfg.templates.find(t=>t.id===k));break;
    case 'reuse':fill(managed(k));break;
    case 'new':go('home');$('prompt').focus();break;
    case 'newSchedule':go('home');if($('prompt').value.trim())submitDialog(true);else{$('prompt').focus();toast('填写指令后，选择「定时执行」')}break;
    case 'schedule':case 'submit':submitDialog(a==='schedule');break;
    case 'filter':filter=k;records();break;
    case 'stat':go(k==='inbox'?'inbox':'runs',k);break;
    case 'more':{
      if(!nextPage)return;
      const d=await api('history',{before:nextPage});
      older.push(...d.runs);nextPage=d.nextBefore;moreUsed=true;records();break;
    }
    case 'detail':await refresh();await details(Number(k));break;
    case 'stop':
      confirmBox('停止第 '+k+' 轮','已完成的文件更改不会撤销。若执行端失联，停止只会结束中台记录。','停止任务',async()=>{await api('stop',{id:Number(k)});modal.close();toast('已请求停止');await refresh(true)},true);break;
    case 'remove':
      confirmBox('移除规则','将移除「'+taskTitle(k)+'」，历史记录仍会保留。有未结束的任务或卡片时不能移除。','移除',async()=>{await api('remove',{name:k});modal.close();toast('规则已移除');await refresh(true)},true);break;
    case 'pause':case 'resume':case 'rerun':{
      const verb={pause:'暂停',resume:'恢复',rerun:'立即执行'}[a];
      const m=managed(k), desc=m?'\n'+modelsLabel(m)+'\n'+m.cwd+'\n'+m.prompt:'';
      confirmBox(verb+'任务','「'+taskTitle(k)+'」'+(a==='rerun'?'将按当前规则执行一次，使用当前执行端的额度。':a==='pause'?'暂停后，已有任务会继续执行。':'恢复后不会自动补跑错过的任务。')+desc,verb,async()=>{
        const result=await api('rule',{name:k,action:a==='rerun'?'run':a});
        modal.close();toast(result.run?'已提交第 '+result.run+' 轮':'已'+verb+(result.skipped?'，期间跳过 '+result.skipped+' 条事件':''));
        await refresh(true);
      });break;
    }
    case 'resolve':case 'answer':answerDialog(Number(k),a==='resolve');break;
    default:await team.action(a,k);
  }
}
let busy=false;
const team=teamPage({$,ic,esc,btn,block,field,pairs,dialog,toast,options,pill,clock,num,mode,namedModel,modelsLabel,empty,statOf,api,refresh,go,cancel,ok,confirmBox,details,
  conf:()=>cfg,state:()=>snap,isOnline:()=>online,setPending:fn=>pending=fn,
  browse:async(dir,fn)=>{folderTarget=fn;try{await browse(dir)}catch{await browse('')}}
});
document.addEventListener('click',async e=>{
  const el=e.target.closest('button,[data-run],.brand');
  if(!el)return;
  e.preventDefault();
  if(busy||!cfg)return;
  if(el.dataset.page||el.classList.contains('brand'))return go(el.dataset.page||'home');
  if(el.dataset.period){period=el.dataset.period;updateHome();return}
  const a=el.dataset.act,k=el.dataset.key;
  try{
    busy=true;
    if(el.dataset.run){await details(Number(el.dataset.run));return}
    const old=el.innerHTML;
    if(a==='confirm'){el.disabled=true;el.textContent='处理中…'}
    try{await action(a,k)}finally{if(a==='confirm'){el.disabled=false;el.innerHTML=old}}
  } catch(error){toast(error.message,true)}
  finally{busy=false}
});
document.addEventListener('keydown',e=>{
  if(e.key==='Enter'&&e.target.matches('tr[data-run]'))e.target.click();
  if(e.key==='Enter'&&(e.ctrlKey||e.metaKey)&&e.target===$('prompt')) document.querySelector('[data-act="submit"]').click();
});
modal.addEventListener('cancel',e=>{if(busy)e.preventDefault()});
modal.addEventListener('click',e=>{
  if(e.target===modal&&!busy){
    const r=modal.getBoundingClientRect();
    if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)modal.close();
  }
});
$('model').addEventListener('change',()=>efforts());
for(const key of ['prompt','cwd','model','effort','access']) $(key).addEventListener('input',changed);
$('search').addEventListener('input',records);
const signedGrant=key=>/^[a-f0-9]{64}\.[a-f0-9]{64}$/.test(key);
// Opening from the desktop may navigate an existing tab to a new fragment only.
window.addEventListener('popstate',()=>{
  const key=location.hash.slice(1);
  if(!signedGrant(key))go(Object.hasOwn(titles,key)?key:'home');
});
window.addEventListener('hashchange',()=>{
  if(signedGrant(location.hash.slice(1))) location.reload();
});
async function init(){
  const key=location.hash.slice(1);
  if(signedGrant(key)){
    history.replaceState({},'','/');
    const [nonce,proof]=key.split('.');
    token=(await api('unlock',{nonce,proof})).token;
    sessionStorage.setItem('autoloop.session',token);
  }
  if(!token){gate('请双击桌面的「Autoloop 控制台」快捷方式进入。');return}
  async function sync(){
    if(refreshPromise||busy)return null;
    if(!cfg){
      try{cfg=await api('settings')}catch(e){
        if(token)gate('正在重新连接本机控制台，连接后将自动恢复。');
        return false;
      }
      $('model').innerHTML=options([['','跟随 Codex'],...cfg.models.map(m=>[m.id,namedModel(m.id)])],cfg.current);
      efforts();$('cwd').value=cfg.defaultCwd;
      try{$('startGuide').hidden=localStorage.getItem('autoloop.guide.dismissed')==='1'}catch{$('startGuide').hidden=false}
      page=Object.hasOwn(titles,key)?key:'home';
    }
    await refresh();
    if(token){$('main').hidden=false;$('gate').hidden=true}
    return online;
  }
  const reconnect=poller({allowed:()=>!!token,hidden:()=>document.hidden,poll:sync});
  reconnect.wake();
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)reconnect.wake()});
  for(const event of ['online','pageshow','focus'])window.addEventListener(event,reconnect.wake);
}
init().catch(e=>gate(e.message));
