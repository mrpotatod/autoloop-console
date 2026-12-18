// Multiple Codex sessions, role presets and editable dependency graphs.
export function teamPage(ui) {
  const {$,ic,esc,btn,block,field,pairs,dialog,toast,options,pill,clock,num,mode,namedModel,
    modelsLabel,empty,statOf,api,refresh,go,cancel,ok,confirmBox,details,conf,state,isOnline,setPending,browse}=ui;
  const modal=$('modal'),root=$('team');
  const roles=()=>conf().roles||[];
  const flows=()=>state()?.flows||[];
  const limits=()=>state()?.service||conf().service||{};
  const uuid=()=>crypto.randomUUID();
  const closed=['cancelled','done','failed'];
  const words={pending:'待派发',dispatching:'派发中',queued:'排队中',running:'执行中',waiting:'等待中',done:'已完成',failed:'失败',blocked:'前置未完成',cancelled:'已取消',uncertain:'待核对',paused:'已暂停',review:'待审核',issued:'已派发',prepared:'方案已生成'};
  const status=s=>pill([words[s]||s,s==='done'||s==='issued'?'':['failed','uncertain'].includes(s)?'red':['blocked','cancelled','pending','paused'].includes(s)?'gray':['waiting','review'].includes(s)?'amber':'blue']);
  const typeText={batch:'批量任务',team:'协作任务',plan:'自动拆分'};
  const group=(...buttons)=>'<div class="cluster">'+buttons.join('')+'</div>';
  let view='board',editing=false,batch,index=0,opened=new Set(),showAll=false;
  const planIssued=w=>w.mode==='plan'&&flows().some(f=>f.planId===w.id);
  const flowStatus=w=>w.mode==='plan'&&w.status==='done'?(planIssued(w)?'issued':'review'):w.status;
  const stepStatus=(w,t)=>w.mode==='plan'&&t.status==='done'?'prepared':t.status;
  function nextAction(w){
    if(flowStatus(w)==='review')return btn('reviewPlan','审核并派发','btn primary','compose',w.id);
    if(w.status==='done'&&['batch','team'].includes(w.mode)&&w.tasks.every(t=>t.status==='done'&&t.rule&&t.run)){
      return btn('followup','交给主代理继续','btn','compose',w.id);
    }
    return '';
  }
  function planNote(w){
    if(flowStatus(w)!=='review')return '';
    const similar=flows().some(f=>f.mode!=='plan'&&f.title===w.title&&!f.planId);
    return block('主代理已生成分工方案。审核后还需确认派发，子任务才会开始。'+(similar?' 另有同名任务组，请先核对，避免重复派发。':''),'hint');
  }
  function roleCard(r){
    const base=r.model?namedModel(r.model)+' · '+(r.effort||'默认强度'):'沿用任务的模型和强度';
    return `<article class="panel tile"><div class="row"><div class="entry"><span class="square violet">${ic('users')}</span><h3>${esc(r.name)}</h3></div>${btn('roleEdit','编辑','link','compose',r.id)}</div>
     <p>${esc(r.instructions)}</p><div class="row"><span class="note">${esc(base)}</span>${btn('roleRemove','删除','quiet red','trash',r.id)}</div></article>`;
  }
  function stepCard(t,i,w){
    const depends=t.dependsOn.map(id=>w.tasks.findIndex(o=>o.id===id)+1).join('、');
    return `<div class="step">
      <div class="stepHead"><span class="idx">${i+1}</span><strong>${esc(t.title)}</strong>${status(stepStatus(w,t))}</div>
      <div class="meta"><span>${ic('users')}${esc(t.role||'通用 Codex')}</span><span>${esc(modelsLabel(t))}</span>${depends?'<span>'+ic('branch')+'依赖步骤 '+depends+'</span>':''}</div>
      ${t.summary?block(t.summary,'note'):''}
      ${t.error?block(t.error,'hint'):''}
      <div class="row"><span class="sub">${num(t.tokens)} Token</span><div class="cluster">
        ${t.status==='waiting'?'<button class="link" data-page="inbox">查看待处理</button>':''}
        ${t.run?btn('detail','第 '+t.run+' 轮','link','right',t.run):''}
        ${t.run&&['running','queued'].includes(t.status)?btn('stop','停止','quiet red','stop',t.run):''}
        ${t.status==='uncertain'&&!t.run&&state()?.lines.some(l=>l.name===t.rule)?btn('rerun','核对后手动运行原规则','link','play',t.rule):''}
        ${btn('stepInfo','详情','quiet','',w.id+':'+i)}</div>
      </div></div>`;
  }
  function flowCard(w){
    const done=w.tasks.filter(t=>t.status==='done').length,n=w.tasks.length;
    const open=opened.has(w.id);
    const actions=[nextAction(w)];
    if(!closed.includes(w.status)){
      actions.push(w.status==='paused'?btn('flowResume','恢复派发','link','play',w.id):btn('flowPause','暂停派发','link','pause',w.id));
      actions.push(btn('flowCancel','取消待派','quiet red','',w.id));
    }
    actions.push(btn('flowToggle',open?'收起':'展开','quiet',open?'down':'right',w.id));
    return `<section class="panel flow"><div class="row wrap">
      <div class="flowTitle"><div class="entry"><h3>${esc(w.title)}</h3>${status(flowStatus(w))}</div>
      <div class="meta"><span>${typeText[w.mode]}</span><span>${clock(w.createdAt,true)}</span>${w.mode==='plan'?'':'<span>'+done+' / '+n+' 步完成</span>'}<span>${num(w.tokens)} Token</span></div></div>${group(...actions)}</div>
      ${planNote(w)}
      <div class="segments">${w.tasks.map((t,i)=>`<span class="${esc(stepStatus(w,t))}" title="${i+1}. ${esc(t.title)} · ${esc(words[stepStatus(w,t)])}"></span>`).join('')}</div>
      ${open?'<div class="steps">'+w.tasks.map((t,i)=>stepCard(t,i,w)).join('')+'</div>':''}
      </section>`;
  }
  function overview(){
    const s=state(),cap=limits().capacity||2,total=s?.totals||{};
    const runs=s?.runs||[],active=runs.filter(r=>['claimed','queued','unknown'].includes(r.state));
    const lineByRule=new Map(flows().flatMap(w=>w.tasks.map(t=>[t.rule,t])));
    const rows=active.map(r=>{
      const t=lineByRule.get(r.rule)||s.managed.find(m=>m.name===r.rule);
      return `<div class="row wrap activeRow"><div><div class="entry"><strong>#${r.id} · ${esc(t?.title||r.rule)}</strong>${pill(statOf(r))}</div>
        <div class="meta"><span>${esc(t?.role||r.agent)}</span>${t?'<span>'+esc(modelsLabel(t))+'</span>':''}<span>${r.usage?num((r.usage.input||0)+(r.usage.output||0))+' Token':'用量待上报'}</span></div></div>
        ${group(btn('detail','进度','link','activity',r.id),r.stopping?'':btn('stop','停止','quiet red','stop',r.id))}</div>`;
    }).join('');
    const stats=[['运行中',(total.running||0)+' / '+cap,'activity',''],['排队中',total.queued||0,'clock','violet'],['待处理',total.attention||0,'bell','gold'],['今日完成',total.doneToday||0,'check','teal']];
    const data=flows();
    return `<div class="teamStats panel">${stats.map(([title,n,icon,c],i)=>`<button data-act="${i===0?'capacity':'stat'}" data-key="${['','running','inbox','done'][i]}"><span class="square ${c}">${ic(icon)}</span><span>${title}<strong>${n}</strong></span></button>`).join('')}</div>
      ${rows?'<div class="panel activeList">'+rows+'</div>':''}
      <div class="row sectionhead"><h2>协作记录</h2>${data.length>10?btn('flowMore',showAll?'只看最近 10 组':'显示全部 '+data.length+' 组','link'):''}</div>
      <div class="stack">${data.length?data.slice(0,showAll?data.length:10).map(flowCard).join(''):`<div class="panel welcome"><div class="demoFlow"><span>${ic('users')}分工</span>${ic('arrow')}<div><span>${ic('task')}分析</span><span>${ic('box')}实现</span></div>${ic('arrow')}<span>${ic('shield')}审查</span>${ic('arrow')}<span>${ic('check')}汇总</span></div>
      <h3>让多个 Agent 一起完成任务</h3><p class="note">手动分配任务，或输入一个目标，让主代理先拟定分工。<br>没有依赖的步骤可以同时执行，后续步骤会收到前置结果。</p>
      ${group(btn('plan','自动拆分','btn','spark'),btn('batch','批量派发','btn primary','plus'))}</div>`}</div>`;
  }
  function render(force=false){
    if(editing){
      if(force||!$('batchEditor'))drawEditor();
      return;
    }
    const buttons=view==='roles'?btn('roleEdit','新建角色','btn primary','plus'):
      (flows().length||batch?group(btn('plan','自动拆分','btn','spark'),btn('batch','批量派发','btn primary','plus')):'');
    root.innerHTML=`<div class="row wrap teamTools"><div class="tabs">
      ${btn('board','实时看板',view==='board'?'active':'','grid')}
      ${btn('roles','角色管理',view==='roles'?'active':'','users')}
      ${batch?btn('resumeDraft','继续编辑','link','compose'):''}</div>${buttons}</div>`+
      (view==='roles'?'<div class="tiles">'+roles().map(roleCard).join('')+'</div>':overview());
  }
  function fieldsFor(model,effort){
    return field('模型',`<select id="tmModel">${options([['','跟随默认值'],...conf().models.map(m=>[m.id,namedModel(m.id)])],model)}</select>`)+
      field('推理强度','<select id="tmEffort">'+levelOptions(model,effort)+'</select>');
  }
  function levelOptions(model,effort){
    const o=conf().models.find(m=>m.id===model);
    return options([['','跟随默认值'],...(o?.efforts||[]).map(v=>[v,v[0].toUpperCase()+v.slice(1)])],effort);
  }
  function bindModel(fn){
    $('tmModel').onchange=()=>{
      const m=conf().models.find(o=>o.id===$('tmModel').value);
      $('tmEffort').innerHTML=levelOptions(m?.id,m?.defaultEffort||'');fn?.();
    };
    $('tmEffort').onchange=()=>fn?.();
  }
  function roleEditor(id){
    const r=roles().find(o=>o.id===id)||{name:'',instructions:'',model:'',effort:''};
    dialog(id?'编辑角色':'新建角色',
      field('角色名称',`<input id="roleName" maxlength="24" value="${esc(r.name)}" placeholder="例如 代码审查">`)+
      field('职责说明',`<textarea id="roleText" rows="5" maxlength="1000" placeholder="说明角色的职责、工作方法和交付标准">${esc(r.instructions)}</textarea>`)+
      '<div class="two">'+fieldsFor(r.model,r.effort)+'</div>'+block('选择角色后将带入职责和指定的模型设置。执行权限由每个任务单独决定。','note'),ok('保存角色'));
    bindModel();
    setPending(async()=>{
      const data=await api('role',{id,name:$('roleName').value,instructions:$('roleText').value,model:$('tmModel').value,effort:$('tmEffort').value});
      conf().roles=data.roles;modal.close();render();toast('角色已保存');
    });
  }
  function capacity(){
    const info=limits(),n=info.capacity||2;
    dialog('并发设置',pairs([['当前并发上限',n+' 个任务'],['执行中 / 排队中',(state()?.totals.running||0)+' / '+(state()?.totals.queued||0)],['自动重连','已启用'],['最近恢复',info.lastRecovery?clock(info.lastRecovery,true):'暂无记录']])+
      field('同时运行的任务数',`<select id="capSelect">${options(Array.from({length:10},(_,i)=>[i+1,(i+1)+' 个任务']),n)}</select>`)+
      block('修改后会重启本机中台。请等运行和排队任务结束后再保存。并发越高，账号额度消耗可能越快。','hint')+
      (info.lastError?block(info.lastError,'note'):''),ok('应用并重启'));
    setPending(async()=>{
      const value=Number($('capSelect').value);
      if(value===n){modal.close();return}
      if(!isOnline())throw Error('请等待中台重新上线');
      $('modalErr').hidden=false;$('modalErr').textContent='中台正在应用设置，请稍候。失败时将尝试恢复原设置。';
      try{await api('capacity',{capacity:value});modal.close();toast('并发上限已更新为 '+value)}
      finally{await refresh(true)}
    });
  }
  const base=()=>({cwd:$('cwd').value.trim()||conf().defaultCwd,model:$('model').value,effort:$('effort').value});
  const step=(opt={})=>({id:uuid(),title:'',prompt:'',role:'',access:'read',dependsOn:[],...base(),...opt});
  function make(tasks,title='',planId){
    batch={id:uuid(),title,tasks,...(planId?{planId}:{})};
    index=0;editing=true;view='board';go('team');drawEditor();
  }
  function selected(){return batch.tasks[index]}
  function workingTitle(t,i){return t.title.trim()||t.prompt.trim().split('\n')[0].slice(0,26)||'任务 '+(i+1)}
  function drawEditor(){
    const t=selected();
    const choices=batch.tasks.slice(0,index).map((prev,i)=>`<label class="depend"><input type="checkbox" data-dep="${prev.id}" ${t.dependsOn.includes(prev.id)?'checked':''}><span>${i+1} · ${esc(workingTitle(prev,i))}</span></label>`).join('');
    root.innerHTML=`<section id="batchEditor" class="panel">
      <div class="row wrap builderHeader">${btn('backBoard','返回看板','quiet','back')}<div class="cluster">${btn('bulk','粘贴多条指令','link','copy')}${btn('discard','清空草稿','quiet','trash')}</div></div>
      ${batch.planId?block('方案尚未执行。请检查每一步的指令、目录和权限，再点击下方「核对并派发」并确认。','hint'):''}
      <div class="builder">
        <div class="stepsNav">
          ${field('任务组名称','<input id="batchName" maxlength="80" placeholder="例如 项目分析" value="'+esc(batch.title)+'">')}
          <div class="navEntries">${batch.tasks.map((o,i)=>`<button data-act="selectStep" data-key="${i}" class="stepTab ${i===index?'selected':''}"><span class="idx">${i+1}</span><span><strong>${esc(workingTitle(o,i))}</strong><small>${esc(o.role||'通用 Codex')} · ${o.dependsOn.length?'依赖 '+o.dependsOn.length+' 步':'独立执行'}</small></span></button>`).join('')}</div>
          ${btn('addStep','添加任务','btn','plus')}
        </div>
        <div class="stepForm stack">
          <div class="row"><h2>任务 ${index+1} <small>/ ${batch.tasks.length}</small></h2><div class="cluster">${btn('duplicate','复制','quiet','copy')}${batch.tasks.length>1?btn('dropStep','移除','quiet red','trash'):''}</div></div>
          <div class="two">${field('任务名称','<input id="stepName" maxlength="80" placeholder="自动使用指令首行" value="'+esc(t.title)+'">')}
          ${field('Agent 角色',`<select id="tmRole">${options([['','通用 Codex'],...roles().map(r=>[r.name,r.name])],t.role)}</select>`)}</div>
          ${t.role?block(roles().find(r=>r.name===t.role)?.instructions||'角色已更新，请重新选择','roleText'):''}
          ${field('任务指令',`<textarea rows="4" maxlength="8000" id="tmPrompt" placeholder="输入这个 Agent 负责完成的具体任务…">${esc(t.prompt)}</textarea>`)}
          <div class="taskFolder">${field('工作目录','<input id="tmCwd" value="'+esc(t.cwd)+'">')}${btn('tmFolder','浏览','btn','folder')}</div>
          <div class="three">${fieldsFor(t.model,t.effort)}${field('执行权限',`<select id="tmAccess">${options([['read','只读'],['edit','工作区可写']],t.access)}</select>`)}</div>
          <div><h4>等待前置任务 <small>${choices?'可多选，完成后传入结果':'第一步可直接执行'}</small></h4><div class="deps">${choices}</div></div>
        </div>
      </div>
      <div class="row wrap builderFoot"><span class="note">最多 12 项 · 当前并发上限 ${limits().capacity||2}</span>${group(btn('join','添加汇总','btn','branch'),btn('previewBatch','核对并派发','btn primary','arrow'))}</div>
    </section>`;
    $('batchName').oninput=e=>batch.title=e.target.value;
    $('stepName').oninput=e=>{t.title=e.target.value;root.querySelector('.selected strong').textContent=workingTitle(t,index)};
    $('tmPrompt').oninput=e=>{t.prompt=e.target.value;root.querySelector('.selected strong').textContent=workingTitle(t,index)};
    $('tmCwd').oninput=e=>t.cwd=e.target.value;
    $('tmAccess').onchange=e=>t.access=e.target.value;
    bindModel(()=>{t.model=$('tmModel').value;t.effort=$('tmEffort').value});
    $('tmRole').onchange=e=>{
      t.role=e.target.value;const r=roles().find(o=>o.name===t.role);
      if(r?.model){t.model=r.model;t.effort=r.effort}drawEditor();
    };
    root.querySelectorAll('[data-dep]').forEach(check=>check.onchange=()=>{
      t.dependsOn=[...root.querySelectorAll('[data-dep]:checked')].map(e=>e.dataset.dep);
      root.querySelector('.selected small').textContent=(t.role||'通用 Codex')+' · '+(t.dependsOn.length?'依赖 '+t.dependsOn.length+' 步':'独立执行');
    });
  }

  function room(){
    if(batch.tasks.length>=12)throw Error('每组最多 12 个任务');
  }
  function append(task){
    room();index=batch.tasks.push(task)-1;drawEditor();
  }
  function bulk(){
    dialog('粘贴多条指令',block('每行创建一个独立的只读任务。保留已填写的步骤，移除空白步骤。','note')+
      field('任务列表','<textarea id="bulkCommands" rows="8" placeholder="梳理当前项目结构&#10;整理未解决的问题"></textarea>'),ok('加入草稿'));
    setPending(()=>{
      const lines=$('bulkCommands').value.split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
      const keep=batch.tasks.filter(t=>t.prompt.trim()||t.title.trim()||t.dependsOn.length||t.role||batch.tasks.some(o=>o.dependsOn.includes(t.id)));
      if(!lines.length||lines.some(s=>s.length>8000))throw Error('请输入至少一条指令，每行最多 8000 字');
      if(keep.length+lines.length>12)throw Error('加入后超过 12 个任务，请分批派发');
      index=keep.length;batch.tasks=keep.concat(lines.map(prompt=>step({prompt,cwd:selected().cwd})));
      modal.close();drawEditor();
    });
  }
  function preview(){
    const tasks=batch.tasks.map((t,i)=>{
      if(!t.prompt.trim()||t.prompt.length>8000||!t.cwd.trim()||(t.role&&!roles().find(r=>r.name===t.role))){
        index=i;drawEditor();throw Error('请检查第 '+(i+1)+' 项的指令、工作目录和角色，指令限 8000 字');
      }
      return {...t,cwd:t.cwd.trim(),title:workingTitle(t,i)};
    });
    const editingDirs=tasks.filter(t=>t.access==='edit').map(t=>t.cwd.toLowerCase().replace(/[\\/]+$/,''));
    const multiple=new Set(editingDirs).size!==editingDirs.length;
    const mode=tasks.some(t=>t.dependsOn.length)?'team':'batch';
    const payload={...batch,mode,tasks,title:batch.title.trim()||tasks[0].title+(tasks.length>1?' 等 '+tasks.length+' 项':'')};
    if(payload.title.length>80)payload.title=payload.title.slice(0,80);
    dialog('核对任务组',block(payload.title+' · 最多同时执行 '+limits().capacity+' 项。每个步骤会调用 Codex，使用账号额度。','note')+
      (multiple?block('多个可写任务指向同一目录。若可能修改同一个文件，请返回并设置先后依赖，或使用不同目录。','hint'):'')+
      tasks.map((t,i)=>`<section class="previewStep"><h3>${i+1}. ${esc(t.title)}</h3>${pairs([['角色',t.role||'通用 Codex'],['执行设置',modelsLabel(t)],['工作目录',t.cwd],['等待步骤',t.dependsOn.map(id=>tasks.findIndex(o=>o.id===id)+1).join('、')||'无']])}${block(t.prompt,'detail long')}</section>`).join(''),ok('确认派发 '+tasks.length+' 项'),true);
    setPending(async()=>{
      if(!isOnline())throw Error('中台正在重连，请稍后确认');
      const result=await api('batch',payload);
      batch=null;editing=false;opened.add(result.id);view='board';go('team');
      toast('任务组已登记，等待派发');await refresh(true);
    });
  }
  function plan(){
    const {cwd,model,effort}=base(),id=uuid(),taskId=uuid();
    dialog('自动拆分任务',block('主代理会先运行一次只读任务，生成可编辑的分工草案。你审核并确认后，其他 Agent 才会开始执行。','hint')+
      field('协作目标','<textarea rows="5" maxlength="4500" id="tmGoal" placeholder="说明目标、限制和最终交付内容">'+esc($('prompt').value.slice(0,4500))+'</textarea>')+
      field('工作目录','<input id="planDir" value="'+esc(cwd)+'">')+'<div class="two">'+fieldsFor(model,effort)+'</div>',ok('只读生成方案'));
    bindModel();
    setPending(async()=>{
      const goal=$('tmGoal').value.trim();
      if(!goal)throw Error('请填写协作目标');
      if(!isOnline())throw Error('中台正在重连，请稍后确认');
      const result=await api('plan',{id,taskId,goal,cwd:$('planDir').value.trim(),model:$('tmModel').value,effort:$('tmEffort').value});
      opened.add(result.id);view='board';go('team');toast('方案生成后，请点击「审核并派发」继续');await refresh(true);
    });
  }
  async function review(id){
    const flow=flows().find(w=>w.id===id);
    if(!flow||flowStatus(flow)!=='review')throw Error('没有可派发的方案，请刷新核对。');
    if(batch?.planId===id){editing=true;go('team');drawEditor();return}
    const {tasks}=await api('draftplan',{id});
    const ids=tasks.map(()=>uuid());
    const owner=flow.tasks[0];
    const draft=tasks.map((t,i)=>{
      const role=roles().find(r=>r.name===t.role);
      return step({id:ids[i],title:t.title,prompt:t.prompt,role:role?.name||'',cwd:owner.cwd,
        model:role?.model||owner.model,effort:role?.model?role.effort:owner.effort,dependsOn:t.dependsOn.map(k=>ids[k-1])});
    });
    const apply=()=>{make(draft,flow.title,id);toast('只读草稿尚未执行。请检查后点击「核对并派发」。')};
    if(batch)confirmBox('替换协作草稿','当前未派发的多 Agent 草稿将被新方案替换。','替换草稿',apply);
    else apply();
  }
  function showStep(key){
    const [id,k]=key.split(':'),w=flows().find(o=>o.id===id),t=w.tasks[k];
    dialog('任务 '+(+k+1)+' · '+t.title,
      pairs([['角色',t.role||'通用 Codex'],['执行设置',modelsLabel(t)],['工作目录',t.cwd],['当前状态',words[stepStatus(w,t)]],['用量',num(t.tokens)+' Token'],['前置任务',t.dependsOn.map(uid=>w.tasks.find(a=>a.id===uid)?.title).join('、')||'无']])+
      (t.error?block(t.error,'hint'):'')+'<h3>任务指令</h3>'+block(t.prompt,'detail long')+(t.summary?'<h3>结果摘要</h3>'+block(t.summary,'detail long'):''),
      btn('close','关闭')+(t.run?btn('detail','查看第 '+t.run+' 轮','btn primary','right',t.run):''),true);
  }
  const kinds={all:'全部类型',team:'多 Agent',schedule:'定时任务',single:'独立任务'};
  let category='all';
  const historyOpen=new Set();
  const replies=new Map();
  function resetHistory(){
    category='all';
    historyOpen.clear();
    replies.clear();
  }
  function categoryBar(items){
    return '<div class="resultKinds" role="group" aria-label="任务类型">'+Object.entries(kinds).map(([id,label])=>{
      const count=id==='all'?items.length:items.filter(g=>g.kind===id).length;
      return `<button data-act="resultKind" data-key="${id}" aria-pressed="${category===id}">${label}<b>${count}</b></button>`;
    }).join('')+'</div>';
  }
  const expandButton=(g,label)=>`<button class="quiet" aria-expanded="${historyOpen.has(g.key)}" data-act="resultToggle" data-key="${esc(g.key)}">${historyOpen.has(g.key)?ic('down')+'收起':ic('right')+label}</button>`;
  const excerpt=(text,warning=false)=>text?block(String(text).slice(0,720),warning?'resultText resultError':'resultText'):'';
  const meta=values=>'<div class="meta">'+values.filter(Boolean).map(v=>'<span>'+esc(v)+'</span>').join('')+'</div>';
  function runLinks(r,inline=false){
    if(!r?.id)return '';
    const reply=inline?`<button class="link" aria-expanded="${replies.has(r.id)}" data-act="resultOutput" data-key="${esc(r.id)}">${replies.has(r.id)?ic('down')+'收起回复':ic('task')+'展开回复'}</button>`:
      btn('output','查看回复','link','task',r.id);
    return btn('detail','第 '+r.id+' 轮','quiet','history',r.id)+
      (['done','nothing'].includes(r.state)?reply:'');
  }
  function bodyFor(r){
    if(!replies.has(r.id))return excerpt(r.error||r.summary,!!r.error);
    return block(replies.get(r.id),'resultFull')+block('原始回复不可用时显示中台摘要。','note');
  }
  function turnRow(r){
    const usage=r.usage?num((r.usage.input||0)+(r.usage.output||0))+' Token':'';
    return `<li><div class="resultLine">${pill(statOf(r))}${meta([clock(r.createdAt,true),usage])}${group(runLinks(r,true))}</div>
      ${bodyFor(r)}</li>`;
  }
  function taskRow(w,t,stage){
    const i=w.tasks.indexOf(t);
    const deps=t.dependsOn.map(k=>w.tasks.findIndex(s=>s.id===k)+1).join('、');
    const runs=stage.runs.filter(r=>r.rule===t.rule&&r.id!==t.run);
    const current=stage.runs.find(r=>r.id===t.run)||{id:t.run,state:t.status};
    return `<li>
      <div class="resultLine"><span class="idx">${i+1}</span><strong>${esc(t.title)}</strong>${status(stepStatus(w,t))}
      ${group(btn('stepInfo','分工详情','quiet','',w.id+':'+i),runLinks(current,true))}</div>
      ${meta([t.role||'通用 Codex',mode(t.access),deps?'依赖步骤 '+deps:'',num(t.tokens)+' Token'])}
      ${w.mode==='plan'&&!replies.has(t.run)?'':bodyFor({...t,id:t.run})}
      ${runs.length?'<ol class="resultTurns">'+runs.map(turnRow).join('')+'</ol>':''}
    </li>`;
  }
  function stageSection(stage,main){
    const {flow:w,parent,plan}=stage;
    const steps=w.tasks.map(t=>taskRow(w,t,stage)).join('');
    const design=plan?`<div class="resultLine"><span>已派发的分工方案</span></div>
      <ol class="resultSteps">${taskRow(plan,plan.tasks[0],stage)}</ol>`:'';
    return `<section class="resultStage">
      <div class="resultLine"><h4>${esc(w.title)}</h4>${status(flowStatus(w))}${!main?group(nextAction(w)):''}</div>
      ${meta([clock(w.createdAt,true),parent?'接续「'+parent.title+'」':'首次任务',typeText[w.mode]])}
      ${!main?planNote(w):''}${design}
      <ol class="resultSteps">${steps}</ol>
    </section>`;
  }
  function flowPreview(w){
    if(w.mode==='plan')return planNote(w)||excerpt(w.tasks[0].error);
    // A single terminal step in a DAG covers every other step. Parallel
    // branches without a join must not be presented as one final answer.
    const used=new Set(w.tasks.flatMap(t=>t.dependsOn));
    const ends=w.tasks.filter(t=>!used.has(t.id));
    const final=ends.length===1&&ends[0].status==='done'?ends[0]:null;
    if(final){
      const joined=w.tasks.length>1;
      const summary=final.dependsOn.length===w.tasks.length-1&&(w.tasks.length>2||final.title.includes('汇总'));
      const label=joined?(summary?'汇总结果':'最终步骤'):'执行结果';
      return `<div class="resultPreview"><div class="resultLine"><strong>${label}</strong>${joined&&label!==final.title?'<span>'+esc(final.title)+'</span>':''}
        ${group(final.run?btn('output','查看完整回复','link','task',final.run):'')}</div>
        ${excerpt(final.summary)}</div>`;
    }
    const issues=w.tasks.filter(t=>t.error&&t.status!=='blocked');
    const ready=w.tasks.filter(t=>t.status==='done');
    const selected=issues.length?issues:ready;
    return selected.slice(0,2).map(t=>`<div class="resultSnippet"><div class="resultLine"><strong>${esc(t.title)}</strong>
      ${group(t.run?btn(t.error?'detail':'output',t.error?'核对原因':'查看回复','link','right',t.run):'')}</div>
      ${excerpt(t.error||t.summary,!!t.error)}</div>`).join('');
  }
  function resultHeader(g,badge,info){
    const [icon,tint]=g.kind==='team'?['users','violet']:g.kind==='schedule'?['calendar','teal']:['task',''];
    return `<div class="resultHead"><span class="square ${tint}">${ic(icon)}</span>
      <div><h3>${esc(g.title)}</h3>${meta([kinds[g.kind],...info])}</div>${badge}</div>`;
  }
  function flowResult(g){
    const {flow:w,parent,focus}=g.target;
    const progress=w.mode==='plan'?'分工方案':w.tasks.filter(t=>t.status==='done').length+' / '+w.tasks.length+' 步完成';
    const info=[g.stages.length>1?g.stages.length+' 个阶段':'',progress,clock(w.createdAt,true),(g.stages.length>1?'本阶段 ':'')+num(w.tokens)+' Token'];
    const expanded=historyOpen.has(g.key);
    const archive=g.stages[0]!==g.target;
    const label=w.mode==='plan'?'查看方案详情':'查看分工与轮次';
    const ordered=[g.target,...g.stages.filter(s=>s!==g.target)];
    const reviews=g.stages.filter(s=>s!==g.target&&flowStatus(s.flow)==='review');
    return `<article class="resultCard">
      ${resultHeader(g,status(flowStatus(w)),info)}
      ${parent||archive?block((archive?'匹配阶段':'当前目标')+' · '+w.title,'resultGoal'):''}
      ${focus?`<div class="resultLine"><strong>${esc(focus.title)}</strong>${focus.badge?pill(statOf(focus)):''}${group(runLinks(focus))}</div>`:''}
      ${focus&&w.mode!=='plan'?excerpt(focus.error||focus.summary,!!focus.error):flowPreview(w)}
      ${!expanded?reviews.map(({flow})=>`<div class="resultLine hint"><strong>另有待审核方案 · ${esc(flow.title)}</strong>${group(nextAction(flow))}</div>`).join(''):''}
      <div class="resultLine">${expandButton(g,g.stages.length>1?'查看各阶段与分工':label)}
        ${group(w.mode==='plan'&&w.tasks[0].run?btn('detail','生成记录','link','history',w.tasks[0].run):'',nextAction(w))}</div>
      ${expanded?ordered.map(s=>stageSection(s,s===g.target)).join(''):''}
    </article>`;
  }
  function singleResult(g){
    const r=g.target,older=g.runs.filter(o=>o.id!==r.id);
    const info=[g.runs[0]===r?'第 '+r.id+' 轮':'匹配第 '+r.id+' 轮',clock(r.createdAt,true),
      g.kind==='schedule'?(g.line?.paused?'已暂停':g.line?.every||g.managed?.cron):'',
      r.usage?num((r.usage.input||0)+(r.usage.output||0))+' Token':''];
    return `<article class="resultCard">
      ${resultHeader(g,pill(statOf(r)),info)}
      ${!replies.has(r.id)?bodyFor(r):''}
      <div class="resultLine">
        ${older.length?expandButton(g,'其他 '+older.length+' 轮'):''}
        ${group(g.managed?.cron?btn('scheduleSettings','调整要求','quiet','settings',g.managed.name):'',runLinks(r,true))}
      </div>
      ${replies.has(r.id)?bodyFor(r):''}
      ${historyOpen.has(g.key)?'<ol class="resultTurns">'+older.map(turnRow).join('')+'</ol>':''}
    </article>`;
  }
  function history(rows,filter,query){
    const groups=historyGroups(state(),rows,filter,query);
    const cards=groups.filter(g=>category==='all'||g.kind===category).map(g=>g.stages?flowResult(g):singleResult(g));
    return categoryBar(groups)+(cards.length?'<div class="resultList">'+cards.join('')+'</div>':
      empty('没有匹配的记录','试试其他任务类型、状态或关键词，也可以加载更早记录。'));
  }
  async function action(a,k){
    switch(a){
      case 'resultKind':case 'resultToggle':case 'resultOutput':{
        if(a==='resultKind')category=k;
        else if(a==='resultOutput'){
          const id=Number(k);
          if(replies.has(id))replies.delete(id);
          else{
            const {text}=await api('output',{id});
            if(replies.size>=12)replies.delete(replies.keys().next().value);
            replies.set(id,text||'未记录完整回复');
          }
        }
        else if(historyOpen.has(k))historyOpen.delete(k);
        else historyOpen.add(k);
        ui.records();
        const button=[...$('table').querySelectorAll('[data-act="'+a+'"]')].find(el=>el.dataset.key===k);
        button?.focus({preventScroll:true});break;
      }
      case 'capacity':capacity();break;
      case 'board':case 'roles':view=a;render();break;
      case 'roleEdit':roleEditor(k);break;
      case 'roleRemove':{
        const name=roles().find(r=>r.id===k).name;
        confirmBox('删除角色','删除「'+name+'」后，已登记的任务仍沿用原有职责。','删除',async()=>{
          conf().roles=(await api('delrole',{id:k})).roles;modal.close();render();toast('角色已删除');
        },true);break;
      }
      case 'batch':case 'resumeDraft':{
        if(batch){editing=true;go('team');drawEditor();break}
        const prompt=$('prompt').value;
        make([step({prompt:prompt.length<=8000?prompt:''}),step()]);
        if(prompt.length>8000)toast('工作台指令超过 8000 字，未自动带入');
        break;
      }
      case 'backBoard':editing=false;view='board';render();break;
      case 'discard':confirmBox('清空草稿','将清空当前任务组内尚未派发的所有内容。','清空',()=>{
        batch=null;editing=false;modal.close();render();
      },true);break;
      case 'bulk':bulk();break;
      case 'selectStep':index=Number(k);drawEditor();break;
      case 'addStep':append(step({cwd:selected().cwd}));break;
      case 'duplicate':append({...structuredClone(selected()),id:uuid()});break;
      case 'dropStep':{
        const drop=()=>{
          const [removed]=batch.tasks.splice(index,1);
          for(const o of batch.tasks)o.dependsOn=o.dependsOn.filter(id=>id!==removed.id);
          index=Math.min(index,batch.tasks.length-1);modal.close();drawEditor();
        };
        if(selected().prompt||batch.tasks.some(o=>o.dependsOn.includes(selected().id)))confirmBox('移除任务','该任务及其他步骤对它的依赖将被移除。','移除',drop,true);
        else drop();break;
      }
      case 'join':{
        const r=roles().find(r=>r.id==='lead');
        append(step({title:'汇总结果',prompt:'综合各项前置结果，交叉核对关键结论。给出最终交付内容、依据、分歧和待确认事项。',role:r?.name||'',cwd:selected().cwd,
          ...(r?.model?{model:r.model,effort:r.effort}:{}),dependsOn:batch.tasks.map(t=>t.id)}));break;
      }
      case 'tmFolder':await browse(selected().cwd,dir=>{selected().cwd=dir;drawEditor()});break;
      case 'previewBatch':preview();break;
      case 'plan':plan();break;
      case 'reviewPlan':await review(k);break;
      case 'flowToggle':if(opened.has(k))opened.delete(k);else opened.add(k);render();break;
      case 'flowMore':showAll=!showAll;render();break;
      case 'stepInfo':showStep(k);break;
      case 'flowPause':case 'flowResume':case 'flowCancel':{
        const act=a.slice(4).toLowerCase(),label={pause:'暂停派发',resume:'恢复派发',cancel:'取消待派任务'}[act];
        confirmBox(label,act==='resume'?'已满足前置条件的步骤将继续派发。':
          '只影响尚未派发的步骤。已排队或执行中的任务会继续运行，如需停止，请单独操作。',label,async()=>{
          await api('flowcontrol',{id:k,action:act});modal.close();await refresh(true);
        },act==='cancel');break;
      }
    }
  }
  return {render,action,history,resetHistory};
}

// An agent run belongs to a specific step rule, never to a display name.
// Keep the saved stages even if their turns are outside the current hub page.
export function historyGroups(snapshot,rows,filter='all',query=''){
  const flows=snapshot?.flows||[], byId=new Map(flows.map(f=>[f.id,f]));
  const issued=new Set(flows.map(f=>f.planId).filter(Boolean));
  const managed=new Map((snapshot?.managed||[]).map(m=>[m.name,m]));
  const lines=new Map((snapshot?.lines||[]).map(l=>[l.name,l]));
  const turns=new Map(),owned=new Set(),items=new Map();
  const stamp=x=>Date.parse(x?.createdAt)||0;
  const q=query.trim().toLowerCase(),number=/^#(\d+)$/.exec(q)?.[1];
  const contains=(...text)=>text.some(s=>String(s??'').toLowerCase().includes(q));
  const runMatches=r=>number?String(r.id)===number:contains('#'+r.id,r.rule,r.agent,r.summary,r.error);
  const matches=(active,done)=>filter==='all'||(filter==='running'?active:filter==='done'?done:!active&&!done);
  const live=r=>['claimed','queued','unknown'].includes(r.state);
  const runStatus=r=>matches(live(r),r.state==='done');
  // Earlier pages may overlap the live state. Prefer the first (live) row.
  const unique=new Map();
  for(const r of rows)if(!unique.has(r.id))unique.set(r.id,r);
  for(const r of [...unique.values()].sort((a,b)=>b.id-a.id)){
    if(!turns.has(r.rule))turns.set(r.rule,[]);
    turns.get(r.rule).push(r);
  }
  for(const w of flows){
    if(w.mode==='plan'&&issued.has(w.id))continue;
    const plan=byId.get(w.planId),parent=byId.get(w.parentId);
    const root=byId.get(w.rootId)||byId.get(parent?.rootId)||parent||w;
    const key='flow:'+root.id;
    if(!items.has(key))items.set(key,{key,title:root.title,stages:[],kind:'single'});
    const group=items.get(key);
    if(plan||w.mode!=='batch'||w.tasks.length>1||parent)group.kind='team';
    const all=plan?[...w.tasks,...plan.tasks]:w.tasks;
    const runs=all.flatMap(t=>{
      if(!t.rule)return [];
      owned.add(t.rule);
      return turns.get(t.rule)||[];
    }).sort((a,b)=>b.id-a.id);
    const active=['queued','running'].includes(w.status)||runs.some(r=>live(r)&&all.some(t=>t.run===r.id));
    const done=w.status==='done'&&w.mode!=='plan';
    // A later manual rerun can fail or be active while the recorded step is
    // still complete. Show that specific turn, without replacing the saved result.
    const groupHit=!number&&contains(root.title,w.title,plan?.title);
    const stepHit=t=>number?String(t.run)===number:contains('#'+t.run,t.title,t.role,t.rule,t.summary,t.error);
    const task=groupHit?null:all.find(stepHit);
    const row=groupHit?null:runs.find(runMatches);
    const hit=matches(active,done)&&(groupHit||task||row);
    const extra=runs.find(r=>!all.some(t=>t.run===r.id)&&runStatus(r)&&(groupHit||runMatches(r)));
    let focus=null;
    if(hit&&task){
      focus={id:task.run,title:task.title,state:task.status,error:task.error,summary:task.summary};
    }else if(hit&&row||extra&&(!hit||live(extra))){
      const r=hit&&row||extra;
      focus={...r,title:all.find(t=>t.rule===r.rule)?.title||r.rule,badge:true};
    }
    group.stages.push({flow:w,plan,parent,runs,hit:!!(hit||extra),focus,at:Math.max(stamp(w),stamp(runs[0]))});
  }
  const result=[];
  for(const group of items.values()){
    group.stages.sort((a,b)=>stamp(b.flow)-stamp(a.flow));
    const target=group.stages.find(s=>s.hit);
    if(target)result.push({...group,target,at:Math.max(...group.stages.map(s=>s.at))});
  }
  for(const [rule,runs] of turns){
    if(owned.has(rule))continue;
    const m=managed.get(rule),line=lines.get(rule);
    const title=m?.title||rule;
    const target=runs.find(r=>runStatus(r)&&((!number&&contains(title))||runMatches(r)));
    if(!target)continue;
    const kind=m?.cron||line?.next||line?.every?'schedule':'single';
    result.push({key:'rule:'+rule,kind,title,managed:m,line,runs,target,at:stamp(target)});
  }
  return result.sort((a,b)=>b.at-a.at);
}
