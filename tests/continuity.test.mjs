import {test} from 'node:test'
import assert from 'node:assert/strict'
import {collectResults,followupDraft,legacyPlans} from '../continuity.mjs'

const origin={
  id:'p',mode:'plan',status:'done',title:'项目评审',createdAt:'2026-01-01T10:00:00Z',
  tasks:[{rule:'p',run:1,cwd:'C:\\demo'}]
}
const steps=[
  {title:'检索',prompt:'找数据',role:'研究',dependsOn:[]},
  {title:'汇总',prompt:'整理报告',role:'主代理',dependsOn:[1]}
]
const work={
  id:'w',title:origin.title,mode:'team',status:'done',createdAt:'2026-01-01T11:00:00Z',
  tasks:steps.map((s,i)=>({...s,id:'t'+i,rule:'r'+i,status:'done',run:i+2,cwd:origin.tasks[0].cwd,
    prompt:'角色「'+s.role+'」\n职责\n\n任务要求\n'+s.prompt,dependsOn:i?['t0']:[]}))
}
const row={id:1,rule:'p',state:'done'}
const parse=async()=>JSON.stringify({tasks:steps})

test('legacy plans require a unique exact match, including archived rows and dependencies', async()=>{
  const link=legacyPlans(parse,async id=>id===1?row:undefined)
  const [matched]=await link([structuredClone(work),origin],[])
  assert.equal(matched.planId,'p')
  for(const mutate of [
    w=>w.tasks[0].prompt='读别的材料',w=>w.tasks[1].dependsOn=[],w=>w.tasks[1].cwd='C:\\other',
    w=>w.createdAt='2025',w=>w.rootId='w',w=>w.tasks[0].title='改过的步骤'
  ]){
    const copy=structuredClone(work)
    mutate(copy)
    assert.equal((await link([copy,origin],[row]))[0].planId,undefined)
  }
  const ambiguous=await link([work,{...work,id:'w2'},origin],[row])
  assert.ok(ambiguous.every(w=>!w.planId))
  const candidates=await link([work,origin,{...origin,id:'p2'}],[row])
  assert.ok(candidates.every(w=>!w.planId))
  assert.equal((await legacyPlans(parse)([work,origin],[{...row,rule:'changed'}]))[0].planId,undefined)
})

test('reference preview favors the final step, removes secrets and receipts, and checks the source at send time',async()=>{
  const rows=work.tasks.map(t=>({id:t.run,rule:t.rule,state:'done'}))
  const preview=await collectResults(work,rows,async r=>r.id===2?'Bearer token-secret\n```agent-autoloop\n不应带入\n```':'最终报告')
  assert.equal(preview.sourceTaskId,'t1')
  assert.equal(preview.results[0].text,'最终报告')
  assert.doesNotMatch(JSON.stringify(preview),/token-secret|不应带入|agent-autoloop/)
  const request={parentId:'w',mode:'plan',goal:'复核报告',revision:preview.revision,access:'read',sourceTaskId:'t1'}
  const draft=followupDraft(work,preview,{...request,cwd:'C:\\wrong'},[],p=>p)
  assert.equal(draft.tasks[0].cwd,work.tasks[1].cwd)
  assert.throws(()=>followupDraft(work,preview,request,[],()=> 'C:\\elsewhere'),/重定向/)
  await assert.rejects(collectResults(work,[{...rows[0],rule:'wrong'}],parse),/记录已变化/)
  await assert.rejects(collectResults(work,[],parse),/没有找到/)
})

test('twelve independent results have no invented leader and survive bounded JSON quoting',async()=>{
  const tasks=Array.from({length:12},(_,i)=>({...work.tasks[0],run:i+2,id:'task'+i,rule:'r'+i,
    title:'双引号"'.repeat(20),summary:'长文本😀\t"'.repeat(900)}))
  const group={...work,tasks}
  const p=await collectResults(group,[],parse)
  assert.ok(p.results.every(r=>r.text.endsWith('…')&&!r.lead&&r.source==='摘要'))
  assert.equal(JSON.parse(p.context).结果.length,12)
  const request={parentId:'w',mode:'direct',goal:'复核',revision:p.revision,access:'read',sourceTaskId:'task0'}
  const prompt=followupDraft(group,p,request,[],x=>x).tasks[0].prompt
  assert.ok(prompt.isWellFormed()&&prompt.length<=12000)
})
