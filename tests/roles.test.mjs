import test from 'node:test';
import assert from 'node:assert/strict';
import { createRoles } from '../roles.mjs';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'autoloop-roles-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  return ()=>createRoles(dir,()=>[{id:'test',efforts:['low','high']}]);
}
test('role settings persist, preserve task permission, and do not change queued instructions', t=>{
  const make=fixture(t);
  const first=make();
  assert.equal(first.list().length,5);
  const role=first.update({name:'QA',instructions:'check output',model:'test',effort:'high'}).roles.at(-1);
  const second=make();
  const task={role:'QA',prompt:'verify',access:'read',model:'test',effort:'low'};
  const copy=second.assign(task);
  assert.equal(copy.access,'read');
  assert.equal(copy.effort,'low');
  assert.match(copy.prompt,/check output/);
  second.update({...role,instructions:'another check'});
  assert.match(first.assign(task).prompt,/another check/);
  assert.match(copy.prompt,/check output/);
  first.remove(role.id);
  assert.throws(()=>second.assign(task),/重新选择/);
  assert.equal(first.list().length,5);
});
test('duplicate or malformed roles are rejected before saving', t=>{
  const roles=fixture(t)();
  const draft={name:'QA',instructions:'inspect'};
  assert.throws(()=>roles.update({...draft,name:' 编程 '}),/同名/);
  assert.throws(()=>roles.update({...draft,model:'test',effort:'unknown'}),/模型/);
  assert.throws(()=>roles.update({...draft,instructions:' '}),/角色说明/);
  assert.throws(()=>roles.update({...draft,id:'absent'}),/刷新/);
  assert.throws(()=>roles.remove('absent'),/不存在/);
  assert.equal(roles.list().length,5);
});
