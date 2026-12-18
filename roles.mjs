import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, mkdirSync, renameSync } from 'node:fs';
import { join } from 'node:path';

const initial = [
  ['lead','主代理','负责协调任务并综合结论。根据各步骤的结果检查一致性，说明证据、限制和仍未解决的事项。'],
  ['developer','编程','阅读项目约定和已有实现，选择最小可验证的修改。汇报改动、测试结果和剩余风险。'],
  ['analyst','数据分析','核对数据结构、单位、范围与缺失值，解释方法，提供可复现的结论和局限。'],
  ['reader','文献阅读','区分原文证据、作者判断与自己的推断。记录可核实的出处，不虚构引文。'],
  ['reviewer','独立审查','独立复核输入和上游结果。按重要程度列出具体问题、证据位置、改进建议和未核实项。']
].map(([id,name,instructions])=>({id,name,instructions,model:'',effort:''}));
function check(ok,msg){if(!ok)throw Error(msg)}
export function createRoles(store,models){
  const file=join(store,'roles.json');
  const list=()=>existsSync(file)?JSON.parse(readFileSync(file,'utf8')):structuredClone(initial);
  function save(roles){
    mkdirSync(store,{recursive:true});
    const temp=file+'.'+randomUUID()+'.tmp';
    writeFileSync(temp,JSON.stringify(roles,null,2),{mode:0o600,flag:'wx',flush:true});
    renameSync(temp,file);
    return {roles};
  }
  function update({id,name,instructions,model='',effort=''}){
    const roles=list(),old=roles.find(r=>r.id===id);
    check(!id||old,'角色已更改，请刷新');
    check(old||roles.length<30,'最多保存 30 个角色');
    check(typeof name==='string'&&name.trim()&&name.length<=24&&!/[\u0000-\u001f]/.test(name),'角色名称应为 1–24 个字符');
    check(!roles.some(r=>r.id!==id&&r.name===name.trim()),'同名角色已存在');
    check(typeof instructions==='string'&&instructions.trim()&&instructions.length<=1000,'请填写 1–1000 字的角色说明');
    const selected=models().find(m=>m.id===model);
    check((model===''||selected)&&(effort===''||selected?.efforts.includes(effort)),'请检查模型和推理强度');
    const record={id:old?.id||randomUUID(),name:name.trim(),instructions:instructions.trim(),model,effort};
    if(old)Object.assign(old,record);else roles.push(record);
    return save(roles);
  }
  function remove(id){
    const roles=list();
    check(roles.some(r=>r.id===id),'角色不存在');
    return save(roles.filter(r=>r.id!==id));
  }
  function assign(t){
    if(!t.role)return {...t,role:''};
    const role=list().find(r=>r.name===t.role);
    check(role,'角色已修改，请重新选择');
    check(typeof t.prompt==='string'&&t.prompt.trim(),'请填写每个任务的指令');
    const prompt='角色「'+role.name+'」\n'+role.instructions+'\n\n任务要求\n'+t.prompt.trim();
    return {...t,prompt,role:role.name};
  }
  return {list,update,remove,assign};
}
