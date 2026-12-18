import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const root=resolve(import.meta.dirname,'..');
const read=p=>readFileSync(join(root,p),'utf8');
const quoted=s=>[...s.matchAll(/'([^']+)'/g)].map(m=>m[1].replaceAll('\\','/'));
const manifest=quoted(read('scripts/package.ps1').split('$files = @(')[1].split('\n)')[0]);
const installed=quoted(read('install-console.ps1').split('$files=@(')[1].split(')')[0]);
const feishuSetup=['scripts/pair-feishu.mjs','scripts/enable-feishu-cards.mjs'];

test('Feishu runtime is installed, setup scripts and guide ship only in the release',()=>{
  for(const path of ['feishu.mjs','feishu-profile.mjs','feishu-events.mjs','feishu-commands.mjs']){
    assert.ok(installed.includes(path),path);
    assert.ok(manifest.includes(path),path);
  }
  for(const path of [...feishuSetup,'docs/feishu.md']){
    assert.ok(manifest.includes(path),path);
    assert.ok(!installed.includes(path),path);
  }
  assert.deepEqual(manifest.filter(path=>path.startsWith('scripts/')).sort(),[...feishuSetup].sort());
});

test('release contains the installer, runtime dependencies, documentation and no local data',()=>{
  assert.equal(new Set(manifest).size,manifest.length);
  for(const path of manifest){
    assert.ok(existsSync(join(root,path)),path);
    if(feishuSetup.includes(path))continue;
    assert.match(path,/^(?:[a-z0-9-]+\.mjs|(?:watch|launch)\.js|(?:install|打开控制台)\.cmd|install-console\.ps1|package\.json|LICENSE|(?:CHANGELOG|README|SECURITY)\.md|先读我\.html|web\/[a-z]+\.(?:css|js|html|svg)|docs\/[a-z-]+\.(?:md|svg))$/);
  }
  for(const path of [...installed,'install.cmd','install-console.ps1','icon.mjs','先读我.html','打开控制台.cmd','LICENSE']){
    assert.ok(manifest.includes(path),path);
  }
  assert.ok(installed.includes('package.json'));
  for(const path of [...installed,...feishuSetup].filter(p=>/\.m?js$/.test(p))){
    for(const [,dep] of read(path).matchAll(/from ['"](\.\.?\/[^'"]+)['"]/g)){
      const target=join(dirname(path),dep).replaceAll('\\','/');
      assert.ok((feishuSetup.includes(path)?manifest:installed).includes(target),path+' missing '+target);
    }
  }
  for(const p of ['install-console.ps1','scripts/package.ps1'])assert.equal(read(p).charCodeAt(0),0xfeff,'UTF-8 BOM required for Windows PowerShell 5.1');
});
test('relative user guide links stay inside the Windows distribution',()=>{
  for(const file of manifest.filter(p=>p.endsWith('.md'))){
    for(const [,href] of read(file).matchAll(/\]\(([^)]+)\)/g)){
      if(href.startsWith('https://')||href.startsWith('#'))continue;
      const target=join(dirname(file),decodeURIComponent(href.split('#')[0])).replaceAll('\\','/');
      assert.ok(manifest.includes(target),file+' missing '+target);
    }
  }
});
