// A local, portable snapshot. Only allow-listed fields enter the page.
const style="*{box-sizing:border-box}body{margin:0;background:#f3f6f8;color:#183246;font:15px/1.6 \"Segoe UI\",\"Microsoft YaHei\",sans-serif;overflow-wrap:anywhere}header{background:#112e41;color:white}.wrap{max-width:1140px;margin:auto;padding:0 26px}header .wrap,.heading,nav,#tools:not([hidden]),.chips,#project{display:flex;gap:10px;align-items:center;flex-wrap:wrap}header .wrap{min-height:68px;justify-content:space-between;padding-block:12px}header b{font-size:18px;letter-spacing:1px}h1{margin:0;font-size:30px;letter-spacing:-.5px}h2{margin:20px 0 10px;font-size:18px}article h2{margin-top:0}.heading{margin-top:25px}p,small,footer,.line b{color:#536a7b}p{margin:8px 0 17px}small{font-size:13px;display:block}#subtitle{font-variant-numeric:tabular-nums;font-size:13px}nav{gap:4px;margin:16px 0 20px;padding:6px 0;border-bottom:1px solid #d5dfe4}button,input,select{font:inherit;border:1px solid #cfdee3;background:white;border-radius:7px;padding:8px 13px;color:inherit;max-width:100%}button,summary{cursor:pointer}button:hover,summary:hover{background:#e5f3f3}button:focus-visible,summary:focus-visible{outline:3px solid #c78300}nav button{background:none;border-color:transparent}header button{background:#254459;border-color:#527181;color:white}header button:hover{background:#3a6477}button[aria-pressed=true]{background:#006f68;color:white;border-color:#006f68}header button[aria-pressed=true]{background:#d3f5e9;color:#074c48}.cards,.split{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:14px;margin-bottom:14px}.split{grid-template-columns:1.12fr 1fr}article,details{background:white;border:1px solid #d9e2e7;border-radius:12px}article{padding:20px}em{display:block;font:600 29px/1.65 \"Segoe UI\",sans-serif;font-variant-numeric:tabular-nums;letter-spacing:-.7px}article button,.chips button{margin:2px;font-size:14px}.chips{gap:4px}.badge{display:inline-block;border-radius:6px;padding:3px 9px;white-space:nowrap;font-size:13px;background:#e8eef4;color:#33536c}.pass{background:#d5f4e7;color:#065944}.review,.blocked,.pending{background:#fff0ce;color:#805206}.block,.fail,.flaky{background:#ffe3e2;color:#9c2334}details{margin-bottom:8px;overflow:hidden}summary{display:flex;align-items:center;gap:14px;padding:15px 19px;justify-content:space-between}summary>span:first-child{flex:1}summary:before{content:'＋';color:#006f68;font-weight:bold}details[open] summary:before{content:'−'}details[open] summary{background:#eef8f7}summary strong{font-weight:600}summary small{margin-top:4px}.inside{padding:16px 22px}.line{display:grid;grid-template-columns:84px minmax(0,1fr);margin:8px 0;gap:8px;white-space:pre-wrap;font-size:14px}.line b{font-weight:500}progress{display:block;width:100%;height:7px;accent-color:#00766d}.meter{width:125px;color:#215c60;font-size:13px}ul{padding-left:20px}li{margin:6px 0}footer{border-top:1px solid #d3dde3;margin-top:34px;padding:15px 0 36px;font-size:13px}#tools{margin-bottom:14px}input{flex:1;min-width:150px}@media(max-width:790px){.cards{grid-template-columns:1fr 1fr}.split{grid-template-columns:1fr}.wrap{padding:0 14px}article{padding:14px}h1{font-size:23px}em{font-size:23px}nav button{font-size:14px;padding:7px}summary{padding:12px;gap:7px}.meter{width:82px}.line{grid-template-columns:63px minmax(0,1fr)}.inside{padding:10px}.chips button{padding:7px}#tools input{flex-basis:100%}.cards,.split{gap:9px}}";
function viewer(data){
  'use strict';
  const by=id=>document.getElementById(id);
  const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const labels={pass:'通过',fail:'失败',flaky:'不稳定',pending:'待判断',untested:'未测',blocked:'受阻',review:'待验收',block:'暂缓交付'};
  const badge=x=>'<span class="badge '+esc(x)+'">'+esc(labels[x]??x)+'</span>';
  const line=(title,value)=>'<div class="line"><b>'+esc(title)+'</b><div>'+esc(typeof value==='object'?JSON.stringify(value,null,2):value)+'</div></div>';
  const steps=x=>line('操作',(Array.isArray(x.steps)?x.steps:[]).map((v,i)=>i+1+'. '+v).join('\n'))+line('预期',x.expect);
  const tabs=['概览','功能覆盖','用例与证据','缺陷台账','回归对照','独立验收'];
  const diffLabels={regressed:'新增回归',redGreen:'旧失败、新通过',unstable:'不稳定',changed:'新增或断言变化',missing:'本轮移除',incomplete:'证据不足'};
  let current=0,tab=0,filter='',query='',feature='';
  const button=(attr,i,name,on=false)=>'<button type="button" data-'+attr+'="'+esc(i)+'" aria-pressed="'+on+'">'+esc(name)+'</button>';
  const group=(title,desc,contents,tag='')=>'<details><summary><span><strong>'+esc(title)+'</strong><small>'+esc(desc)+'</small></span>'+tag+'</summary><div class="inside">'+contents+'</div></details>';
  const fmt=date=>new Date(date).toLocaleString('zh-CN',{hour12:false});
  function render(){
    const {suite:s,run:r}=data[current],{summary:q,gate:g}=r,{counts:c}=q;
    const rows=new Map(r.rows.map(x=>[x.id,x]));
    const cases=new Map(s.cases.map(x=>[x.id,x]));
    const features=new Map(s.features.map(x=>[x.id,x]));
    const bugs=new Map(r.bugs.map(x=>[x.id,x]));
    const result=id=>rows.get(id).status;
    const match=(x,status)=>(!filter||status===filter)&&(!query||JSON.stringify(x).toLowerCase().includes(query));
    const link=id=>button('case',id,id);
    const list=xs=>xs.map(x=>'<li>'+esc(x)+'</li>').join('');
    const chips=xs=>'<div class="chips">'+xs.map(link).join('')+'</div>';
    const card=(name,value,extra)=>'<article><small>'+esc(name)+'</small><em>'+esc(value)+'</em><small>'+esc(extra)+'</small></article>';
    by('project').innerHTML=data.map(({suite},i)=>button('project',i,suite.project,i===current)).join('');
    by('nav').innerHTML=tabs.map((t,i)=>button('tab',i,t,i===tab)).join('');
    by('title').textContent=s.project+' · '+tabs[tab];
    by('status').innerHTML=badge(g.level);
    by('subtitle').textContent=[r.artifacts.subject,fmt(r.start),r.build.slice(0,12),r.plan.effective].join('   /   ');
    by('tools').hidden=tab<1||tab>3;
    by('statusFilter').hidden=tab===1;
    by('statusFilter').value=filter;
    by('search').value=query;
    by('clear').textContent=feature?'清除 '+feature:'重置';
    let html='';
    const autoPass=s.cases.filter(x=>x.driver!=='manual'&&result(x.id)==='pass').length;
    const manual=s.cases.filter(x=>x.driver==='manual'&&result(x.id)==='untested').length;
    if(tab===0){
      html='<section class="cards">'+card('自动项通过',autoPass+' / '+r.automated,'本轮选中 · '+(r.automatedOK?'检查通过':'检查未通过'))+
        card('全清单执行率',q.executionPct+'%',q.executed+' / '+q.total+' 项已执行')+
        card('失败与不稳定',c.fail+' / '+c.flaky,'受阻 '+c.blocked+' · 待判断 '+c.pending)+
        card('尚未测试',c.untested,'其中人工 '+manual+' 项')+'</section>'+
        '<section class="split"><article><h2>交付判断 '+badge(g.level)+'</h2><ul>'+list([...g.block,...g.review,...g.notes])+'</ul>'+
        '<p>'+esc(r.trigger.why)+' · '+(r.audit.ok?'已核对入口和测试':'发现登记差异')+'</p>'+
        button('tab',5,'查看独立验收')+' '+button('tab',4,'查看回归对照')+'</article>'+
        '<article><h2>核对范围</h2>'+line('功能',s.features.length+' 组 · '+r.audit.entries+' 个静态入口')+
        line('缺陷',s.bugs.filter(x=>x.origin==='product').length+' 项产品记录 · '+s.bugs.filter(x=>x.origin!=='product').length+' 项其他记录')+
        line('执行',q.passPctOfExecuted==null?'无执行证据':'已执行项通过率 '+q.passPctOfExecuted+'%')+
        line('构建',r.build)+line('运行',r.id)+'</article></section><h2>按结果查看用例</h2><div class="chips">'+
        Object.entries(c).map(([key,n])=>button('status',key,labels[key]+' '+n)).join('')+'</div>'+
        '<p>执行率以全清单为分母。手工、受阻和未选项保留在清单中。静态入口数只表示盘点范围。</p>';
      const problems=[...Object.entries(r.audit.problems).filter(([,x])=>x.length).map(([k,v])=>k+' · '+v.join('、')),...(r.drift??[])];
      if(problems.length)html+=group('盘点与指纹差异',problems.length+' 组','<ul>'+list(problems)+'</ul>');
      const kb=data[current].knowledge;
      const plan=r.plan.knowledge;
      if(kb||plan){
        const ok=kb?.ok===true;
        const status=ok?'检索和入库已核对':'知识库流程未核对完整';
        const info=kb?.retrieval==='stale'?'检索版本变化，重新核对计划':
          kb?.retrieval==='missing'?'缺少测试前检索记录':
          kb?.retrieval==='unavailable'?'检索时知识库不可用':
          kb?.collection==='recorded'?'已保存脱敏回执':'缺少入库回执，请核对 run.json';
        const items=Array.isArray(plan?.items)?plan.items:[];
        html+=group('跨项目 QA 知识库 · '+status,info,
          line('版本',(plan?.version??'未检索').slice(0,12))+
          line('匹配',items.length+' / '+(plan?.total??'未知')+' 条，已有用例关联 '+(kb?.linked??'待核')+' 条')+
          line('实际采用',(kb?.attempted??'待核')+' 条，其中跨项目 '+(kb?.foreignAttempted??'待核')+' 条')+
          (kb?.backupStatus?line('私有备份',({synced:'已同步',unchanged:'无变化',pending:'待重试',disabled:'未启用','out-of-scope':'未配置此库'})[kb.backupStatus]??'待核'):'')+
          line('待复核信号',(kb?.signals??'待核')+' 条，新增候选 '+(kb?.added??'待核')+' 条')+
          line('范围','执行关联用例不保证覆盖整个历史场景。未执行的建议不计入通过。')+
          items.filter(x=>x.status==='suggested').map(x=>group(x.id+' · '+x.title,'建议补测 · '+(x.feature??'待匹配'),line('操作',x.test)+line('预期',x.expect))).join(''));
      }
    }else if(tab===1){
      html=q.groups.filter(x=>match(features.get(x.id))).map(x=>{
        const f=features.get(x.id);
        return group(f.title,x.id+' · '+f.entries.length+' 个入口 · 已执行 '+x.executed+' / '+x.total,
          button('feature',x.id,'查看本组用例')+line('入口',f.entries.join('\n'))+line('来源',f.sources.join('\n'))+line('相关',f.related.join('、')),
          '<span class="meter">通过 '+x.pass+' / '+x.total+'<progress value="'+x.pass+'" max="'+Math.max(x.total,1)+'"></progress></span>');
      }).join('');
    }else if(tab===2){
      const found=s.cases.filter(x=>(!feature||x.feature===feature)&&match([x,rows.get(x.id)],result(x.id)));
      html='<p class="count">'+found.length+' / '+s.cases.length+' 项'+(feature?' · '+esc(features.get(feature).title):'')+'</p>';
      html+=found.map(x=>{
        const y=rows.get(x.id);
        return group(x.title,x.id+' · '+x.priority+' · '+features.get(x.feature).title+' · '+x.driver,
          steps(x)+line('断言',x.tests?.join('\n')??x.driver)+
          (y.attempts.length?y.attempts.map((a,i)=>{
            const record=y.manual?.[i];
            return line('实际 '+(i+1),labels[a.status]+' · '+a.reason)+
              (record?line('人工验收',[record.device,record.tester,record.time].join(' · ')):'')+
              line('证据',a.evidence??'缺少证据');
          }).join(''):
          line('实际',!y.selected?'本轮未选':x.driver==='manual'?'需人工验收':'尚未执行'))+
          line('关联缺陷',s.bugs.filter(b=>b.cases.includes(x.id)).map(x=>x.id).join('、')||'无'),badge(y.status));
      }).join('')||'<p>没有匹配用例。</p>';
    }else if(tab===3){
      const found=s.bugs.filter(x=>match(x,bugs.get(x.id).status));
      html='<p>'+found.length+' 条记录。状态取关联用例的本轮结果。旧版复现依据另列，关闭缺陷需独立复核。</p>';
      html+=found.map(x=>{
        const h=r.probes?.find(p=>p.bug===x.id);
        return group(x.title,x.id+' · '+x.priority+' · '+({product:'产品',driver:'驱动',fixture:'样本',environment:'环境'}[x.origin])+' · '+x.proof,
          line('来源',x.source)+line('原现象',x.observed)+steps(x)+(h?line('旧版',h.old.version+' · '+h.old.status+' · '+JSON.stringify(h.old.actual))+
          line('本版',h.current.version+' · '+h.current.status+' · '+JSON.stringify(h.current.actual)):'')+
          line('证据范围',x.limit??x.proof)+(x.location?line('原记录',x.location):'')+chips(x.cases),badge(bugs.get(x.id).status));
      }).join('');
    }else if(tab===4){
      html='<article><h2>本轮选例</h2>'+line('触发',r.trigger.action+' · '+r.trigger.why)+line('请求范围',r.plan.mode)+line('实际范围',r.plan.effective+' · '+r.plan.ids.length+' 项')+line('入选用例',r.plan.ids.join('、')||'无')+line('直接与关联',r.plan.impact.join('、')||'无指定功能')+line('输入变化',r.plan.changed.join('\n')||'无')+'</article>';
      if(r.previous){
        html+='<h2>上次运行</h2><p>'+esc(fmt(r.previous.start)+' · '+r.previous.id+' · '+r.previous.build.slice(0,12))+'</p>';
        for(const [k,v] of Object.entries(r.difference))
          html+=group(diffLabels[k],v.length+' 项',k==='missing'?line('原编号',v.join('、')):chips(v));
      }else html+='<p>首轮基线，暂无可比运行。</p>';
      html+='<p>构建相同且结果相反时计为不稳定。断言变化、受阻和未执行均不能证明修复。</p>';
      if(r.probes?.length)html+='<h2>旧版同条件对照</h2>'+r.probes.map(h=>group(h.title??h.bug,h.bug+' · '+h.old.version+' → '+h.current.version,
        line('预期',h.expect)+(h.adapter?line('方法',h.adapter):'')+line('旧版',h.old.status+' · '+JSON.stringify(h.old.actual))+line('本版',h.current.status+' · '+JSON.stringify(h.current.actual))+chips([h.case_id]))).join('');
    }else{
      const x=r.review;
      const audit=g.independent;
      const mode={missing:'缺回执','self-test':'仅自测',independent:'独立验收'}[audit?.mode]??'旧记录未核验';
      html='<article><h2>独立 QA · '+esc(mode)+'</h2>'+
        (audit?.items??[]).map(i=>group(i.id,i.reason,line('证据编号',i.evidenceId??'无有效编号')+
          (i.fix?line('处理建议',i.fix):''),badge(i.level))).join('')+
        (x?line('轮次',x.id)+line('审阅者',x.reviewer)+line('回执自报',labels[x.status]??x.status)+line('观察',x.summary)+line('范围',x.scope)+
        (x.findings??[]).map(v=>group(v.title,v.priority+' · '+v.id+' · '+v.status,line('实际',v.observed)+steps(v)+line('证据',v.evidence))).join(''):
        '<p>本构建未附独立验收记录，自动测试单独计数。</p>')+'</article>';
      html+='<h2>自动发现</h2>'+(r.findings.map(x=>group(x.title,x.caseId+' · '+x.priority,steps(x)+link(x.caseId))).join('')||'<p>本轮未产生失败或不稳定用例。</p>');
    }
    by('main').innerHTML=html||'<p>没有匹配项。</p>';
  }
  document.addEventListener('click',event=>{
    const b=event.target.closest('button');if(!b)return;
    const d=b.dataset;
    feature=filter=query='';
    if(d.project!==undefined){current=Number(d.project);tab=0}
    if(d.tab!==undefined)tab=Number(d.tab);
    if(d.status){tab=2;filter=d.status}
    if(d.feature){tab=2;feature=d.feature}
    if(d.case){tab=2;query=d.case.toLowerCase()}
    render();
    if(d.case){const first=document.querySelector('details');if(first)first.open=true}
    window.scrollTo(0,0);
  });
  by('search').oninput=e=>{query=e.target.value.toLowerCase();render()};
  by('statusFilter').innerHTML='<option value="">全部结果</option>'+Object.keys(data[0].run.summary.counts).map(k=>'<option value="'+esc(k)+'">'+esc(labels[k])+'</option>').join('');
  by('statusFilter').onchange=e=>{filter=e.target.value;render()};
  render();
}
export function dashboard(items){
  const pick=(x,keys)=>Object.fromEntries(keys.split(' ').map(k=>[k,x[k]]));
  const fields=(xs,keys)=>(Array.isArray(xs)?xs:[]).filter(Boolean).map(x=>pick(x,keys));
  const payload=items.map(({suite,run,knowledge})=>{
    const {id,build,start,summary,gate,audit,trigger,plan,automated,automatedOK,rows,bugs,review,previous,difference,findings,drift,probes}=run;
    const publicSuite={project:suite.project,features:fields(suite.features,'id title entries sources related'),
      cases:fields(suite.cases,'id title priority feature driver steps expect tests'),
      bugs:fields(suite.bugs,'id title priority origin source observed steps expect proof cases limit location')};
    return {suite:publicSuite,knowledge:knowledge&&{...pick(knowledge,'ok retrieval collection linked attempted foreignAttempted signals added'),backupStatus:knowledge.backup?.status},run:{id,build,start,summary,gate,audit:pick(audit,'entries ok problems'),trigger,plan,automated,automatedOK,
      rows:rows.map(x=>({...pick(x,'id status selected'),manual:x.manual?.map(m=>m&&pick(m,'device tester time')),attempts:fields(x.attempts,'status reason evidence')})),
      bugs:fields(bugs,'id status'),review:review&&{...pick(review,'id reviewer summary scope status'),
        findings:fields(review.findings,'id title priority status observed steps expect evidence').map(f=>({...f,evidence:typeof f.evidence==='string'?f.evidence:f.evidence?.sha256}))},
      previous,difference,findings:fields(findings,'caseId priority title steps expect'),drift,
      probes:fields(probes,'title bug case_id expect old current adapter'),
      artifacts:{subject:run.artifacts?.subject??suite.project}}};
  });
  return '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\'; style-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'"><title>后台 QA · 验收报告</title><style>'+style+'</style><body><header><div class="wrap"><b>后台 QA</b><div id="project"></div></div></header><main class="wrap"><div class="heading"><h1 id="title"></h1><span id="status"></span></div><p id="subtitle"></p><nav id="nav"></nav><section id="tools" hidden><input type="search" id="search" aria-label="检索" placeholder="搜索标题、编号或证据"><select aria-label="按状态筛选" id="statusFilter"></select><button id="clear">重置</button></section><section id="main"></section><footer>本地只读快照 · 证据路径相对于项目或本轮报告目录。仅适用于上列构建。</footer></main><script>('+viewer.toString()+')('+JSON.stringify(payload).replaceAll('<','\\u003c')+')</script></body></html>';
}
