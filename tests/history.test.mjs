import assert from 'node:assert/strict';
import test from 'node:test';
import {historyGroups,teamPage} from '../web/team.js';

const when=n=>new Date(2000+n*1000).toISOString();
const run=(id,rule,extra={})=>({id,rule,state:'done',summary:'结果 '+id,createdAt:when(id),...extra});
const step=(id,n,extra={})=>({id,title:id,run:n,rule:'rule-'+id,dependsOn:[],summary:'产出 '+id,access:'read',
  role:'测试',status:'done',tokens:10,prompt:'私有指令',cwd:'工作区',...extra});
const flow=(id,tasks,extra={})=>({id,title:'目标 '+id,mode:'team',status:'done',createdAt:when(tasks[0].run),
  tokens:30,tasks,...extra});
const root=flow('root',[step('检查',3),step('校对',4),step('报告',5,{dependsOn:['检查','校对']})]);
const issued=flow('design',[step('编制方案',1)],{mode:'plan'});
const child=flow('child',[step('跟进',6)],{mode:'batch',rootId:'root',parentId:'root'});
const proposal=flow('proposal',[step('拟定新版',7)],{mode:'plan',rootId:'root',parentId:'child'});
const branch=flow('branch',[step('另一路',8)],{mode:'batch',rootId:'root',parentId:'root'});
const schedule={name:'periodic',title:'主页巡检',cron:'0 8 * * *'};
const live=run(11,'periodic',{state:'claimed',summary:''});
const setup=(flows=[root])=>({flows,managed:[schedule],lines:[{name:'periodic',every:'每天上午八点'}]});

function view(state){
  const elements=new Map(),calls=[];
  let redraw=0,pending;
  const $=id=>{
    if(!elements.has(id))elements.set(id,{value:'',querySelectorAll:()=>[],close(){}});
    return elements.get(id);
  };
  const esc=v=>String(v??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;');
  const app=teamPage({
    $,esc,ic:()=>'',clock:when=>when,num:String,mode:String,
    state:()=>state,conf:()=>({roles:[],models:[]}),records:()=>redraw++,
    btn:(a,label,c,i,k)=>`<button data-act="${a}" data-key="${esc(k)}">${esc(label)}</button>`,
    block:(s,c)=>`<div class="${c}">${esc(s)}</div>`,pill:([name])=>esc(name),statOf:r=>[r.state],
    field:(_,s)=>s,options:()=>'',pairs:()=>'',modelsLabel:()=>'',empty:s=>s,go(){},toast(){},ok(){},dialog(){},
    isOnline:()=>true,refresh:async()=>{},setPending:f=>pending=f,
    api:async(op,body)=>{
      calls.push([op,body]);
      if(op==='output')return {text:'正文 '+body.id+'\n<script>alert(0)</script>\n'+('补充细节'.repeat(220))+'结尾'};
      if(op==='draftplan')return {tasks:[{title:'复查',prompt:'核对',role:'',dependsOn:[]}]};
      if(op==='batch')return {id:body.id};
      throw Error('unexpected '+op);
    }
  });
  return {app,$,calls,redraws:()=>redraw,confirm:()=>pending()};
}

test('deduplicates loaded pages and groups by exact rule, retaining distinct equal titles',()=>{
  const snapshot=setup();
  snapshot.managed.push({name:'one',title:'主页巡检',cron:''});
  const rows=[run(3,'rule-检查'),live,run(12,'one'),run(1,'periodic'),run(1,'periodic'),run(5,'rule-报告')];
  const groups=historyGroups(snapshot,rows);
  assert.deepEqual(groups.map(g=>[g.kind,g.title]),[['single','主页巡检'],['schedule','主页巡检'],['team','目标 root']]);
  assert.deepEqual(groups[1].runs.map(t=>t.id),[11,1]);
  assert.equal(historyGroups(snapshot,rows,'running')[0].target.id,11);
  assert.equal(historyGroups(snapshot,[live,run(11,'periodic')],'running')[0].target.state,'claimed');
  assert.equal(historyGroups(snapshot,rows,'done').find(g=>g.kind==='schedule').target.id,1);
  assert.deepEqual(historyGroups(snapshot,rows,'all','#1').map(g=>g.target.id),[1]);
  assert.deepEqual(historyGroups(snapshot,rows,'all','校对').map(g=>g.key),['flow:root']);
  assert.deepEqual(historyGroups(snapshot,rows,'all','测试').map(g=>g.key),['flow:root']);
});

test('latest plan retains review action and nested output opens inline, escapes markup and survives a refresh',async()=>{
  const {app,calls}=view(setup([proposal,child,{...root,planId:issued.id},issued]));
  const pending=app.history([],'all','');
  assert.match(pending,/待审核/);
  assert.match(pending,/data-act="reviewPlan" data-key="proposal"/);
  assert.doesNotMatch(pending,/data-act="followup"/);
  const completed=app.history([],'done','');
  assert.match(completed,/data-act="followup" data-key="child"/);
  assert.match(completed,/另有待审核方案/);
  await app.action('resultToggle','flow:root');
  const expanded=app.history([],'all','');
  assert.match(expanded,/已派发的分工方案/);
  assert.match(expanded,/data-act="resultOutput" data-key="5"/);
  await app.action('resultOutput','5');
  for(let i=0;i<2;i++){
    const refreshed=app.history([],'all','');
    assert.match(refreshed,/正文 5\n&lt;script>/);
    assert.match(refreshed,/结尾/);
    assert.doesNotMatch(refreshed,/<script>/);
  }
  await app.action('resultOutput','5');
  assert.doesNotMatch(app.history([],'all',''),/正文 5/);
  assert.deepEqual(calls,[['output',{id:5}]]);
});

test('exact search brings back the matching step and active reruns remain visible under their status',()=>{
  const {app}=view(setup());
  const found=app.history([],'all','#3');
  assert.match(found,/产出 检查/);
  assert.match(found,/data-act="detail" data-key="3"/);
  const active=run(35,'rule-报告',{state:'claimed',summary:''});
  const failed=run(36,'rule-报告',{state:'failed',error:'拒绝提交'});
  assert.match(app.history([active,failed],'running',''),/data-act="detail" data-key="35"/);
  assert.match(app.history([active,failed],'other',''),/拒绝提交/);
  assert.doesNotMatch(app.history([active,failed],'running','#36'),/拒绝提交/);
});

test('links proposals and branching follow-ups by IDs, retains old snapshots and pending reviews',()=>{
  const linked={...root,planId:'design'};
  const old=flow('old',[step('旧任务',2)],{title:linked.title});
  const s=setup([linked,proposal,child,issued,branch,old]);
  const groups=historyGroups(s,[run(1,'rule-编制方案'),run(7,'rule-拟定新版')]);
  assert.equal(groups.length,2);
  assert.deepEqual(groups[0].stages.map(x=>x.flow.id),['branch','proposal','child','root']);
  assert.equal(groups[0].stages[1].parent.id,'child');
  assert.equal(groups[0].stages[0].parent.id,'root');
  assert.equal(groups[0].stages[3].plan.id,'design');
  assert.equal(groups[0].target.flow.id,'branch');
  assert.equal(historyGroups(s,[],'all','#1')[0].target.flow.id,'root');
  assert.equal(historyGroups(s,[],'other')[0].target.flow.id,'proposal');
  assert.equal(historyGroups(setup([issued]),[],'done').length,0);
});

test('group summary comes first and history exposes every loaded run including manual reruns',async()=>{
  const {app,redraws}=view(setup([root]));
  const rows=[run(5,'rule-报告'),run(3,'rule-检查'),run(2,'rule-检查',{state:'failed',error:'网络中断'})];
  const collapsed=app.history(rows,'all','');
  assert.match(collapsed,/汇总结果/);
  assert.match(collapsed,/data-act="output" data-key="5"/);
  assert.match(collapsed,/data-act="followup" data-key="root"/);
  assert.doesNotMatch(collapsed,/私有指令|产出 检查/);
  await app.action('resultToggle','flow:root');
  assert.equal(redraws(),1);
  const expanded=app.history(rows,'all','');
  assert.ok(expanded.indexOf('产出 报告')<expanded.indexOf('产出 检查'));
  assert.match(expanded,/依赖步骤 1、2/);
  assert.match(expanded,/网络中断/);
  for(const id of [2,3,4,5])assert.match(expanded,new RegExp('data-act="detail" data-key="'+id+'"'));
  assert.equal(historyGroups(setup(),rows,'other').length,1);
});

test('unjoined results remain separate and user-controlled text cannot become page markup',async()=>{
  const unsafe='<svg onload="x">';
  const w=flow('unjoined',[step('甲',9,{summary:unsafe}),step('乙',10)],{title:unsafe,mode:'batch'});
  const {app}=view(setup([w]));
  const rows=[live,run(1,'periodic'),run(4,'manual')];
  const all=app.history(rows,'all','');
  assert.doesNotMatch(all,/汇总结果|<svg|私有指令/);
  assert.match(all,/&lt;svg/);
  assert.match(all,/产出 乙/);
  assert.match(all,/data-act="scheduleSettings" data-key="periodic"/);
  await app.action('resultKind','schedule');
  await app.action('resultToggle','rule:periodic');
  const scheduled=app.history(rows,'all','');
  assert.match(scheduled,/其他|收起/);
  assert.match(scheduled,/结果 1/);
  assert.doesNotMatch(scheduled,/产出 乙|manual/);
  assert.match(app.history(rows,'all','没有这个任务'),/没有匹配的记录/);
  app.resetHistory();
  assert.match(app.history(rows,'all',''),/产出 乙/);
});

test('only the pending plan invites review, keeps its plan ID in the confirmed draft',async()=>{
  const {app,$,calls,confirm}=view(setup([issued]));
  app.render();
  for(const card of [$('team').innerHTML,app.history([],'all','')]){
    assert.match(card,/待审核/);
    assert.match(card,/审核并派发/);
    assert.doesNotMatch(card,/已完成|data-act="followup"/);
  }
  await app.action('reviewPlan','design');
  assert.match($('team').innerHTML,/方案尚未执行/);
  await app.action('previewBatch');
  assert.deepEqual(calls.map(a=>a[0]),['draftplan']);
  await confirm();
  assert.equal(calls[1][0],'batch');
  assert.equal(calls[1][1].planId,'design');
  const loaded=view(setup([issued,{...root,planId:'design'}]));
  loaded.app.render();
  assert.doesNotMatch(loaded.$('team').innerHTML,/待审核|审核并派发/);
  await assert.rejects(loaded.app.action('reviewPlan','design'),/刷新核对/);
  assert.deepEqual(loaded.calls,[]);
});
