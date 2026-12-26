import test from 'node:test';
import assert from 'node:assert/strict';
import {runSuite,compare} from './regression.mjs';
import {trigger,gate,digest,exitCode,watch,scan,finish,lastRun} from './workflow.mjs';
import {dashboard} from './report.mjs';
import {mkdtempSync,readFileSync,writeFileSync,rmSync,realpathSync,symlinkSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';

const s={schema:1,project:'Synthetic',features:[{id:'VIEW',title:'View',entries:['open'],sources:['src/main'],related:[]}],
  cases:[{id:'SHOW',title:'Show',driver:'local',priority:'P1',steps:['open'],expect:'shown',feature:'VIEW'}],bugs:[]};
const review={id:'QA-01',status:'pass',summary:'shown',scope:'view',evidence:'receipt',build:'A',findings:[]};
async function run(status='pass',build='A'){
  const r=await runSuite(s,{entries:['open'],tests:[],build,drivers:{
    local:()=>new Map([['SHOW',{status,reason:'visible',evidence:'visible.log'}]])}});
  r.artifacts={ok:true,after:[],subject:'fixture'};
  r.trigger={why:'test'};
  r.review=structuredClone(review);
  r.gate=gate(s,r);
  return r;
}
function temp(t){
  // macOS exposes TMPDIR through /var, an alias of /private/var. Resolve only the trusted test base.
  const root=mkdtempSync(join(realpathSync(tmpdir()),'qa-automation-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  return root;
}
function independent(t,r){
  const evidenceRoot=temp(t),taskId='delivery-42',roundId='QA-01',reviewer='agent-2',scope='view';
  const acceptance={taskId,roundId,reviewer,scope,independent:true,requiredCases:['SHOW'],evidenceRoot};
  const {project,build}=r, caseId='SHOW',oracle=r.rows[0].oracle;
  const observation={project,build,taskId,roundId,reviewer,scope,caseId,oracle,status:'pass',actual:'Shown after reopening'};
  function proof(path,fields={}){
    const bytes=JSON.stringify({...observation,...fields});
    writeFileSync(join(evidenceRoot,path),bytes);
    return {path,type:'json',sha256:digest(bytes)};
  }
  const check={caseId,oracle,status:'pass',evidence:proof('observed.json')};
  const finding={caseId,oracle,id:'BUG',title:'data',priority:'P0',status:'verified',
    evidence:proof('retest.json',{findingId:'BUG'})};
  r.review={project,build,taskId,id:roundId,reviewer,scope,status:'pass',summary:'Shown',checks:[check],findings:[finding]};
  return {acceptance,receipt:r.review,check,finding,proof};
}
test('full release needs an independent task, actual observations and verified retests',async t=>{
  const r=await run(),{acceptance}=independent(t,r);
  assert.notEqual(r.id,r.review.id);
  const out=acceptance.evidenceRoot;
  assert.equal(finish({suite:s,run:r,out,action:'release',inputs:{},after:{},review:r.review,acceptance}),0);
  assert.deepEqual(r.gate.independent.items.map(i=>i.level),['pass','pass']);
  assert(!readFileSync(join(out,'run.json'),'utf8').includes(out));
  const html=readFileSync(join(out,'index.html'),'utf8');
  assert(html.includes(r.review.checks[0].evidence.sha256.slice(0,16)));
  assert(html.includes('Shown after reopening'));
  r.plan.effective='quick';
  r.gate=gate(s,r,acceptance);
  assert.equal(exitCode('release',r),2);
  assert.equal(exitCode('auto',r),0);
});
test('legacy, missing, self-test, unrelated or incomplete independent receipts cannot release',async t=>{
  const r=await run();
  for(const old of [undefined,review]){
    r.review=old;r.gate=gate(s,r);
    assert.equal(exitCode('release',r),2);
    assert.equal(exitCode('auto',r),0);
  }
  const {acceptance,receipt,check,proof}=independent(t,r);
  const clean={...receipt,findings:[]};
  for(const patch of [{scope:'unrelated'},{id:'QA-OTHER'},{taskId:'new'},{reviewer:'developer'},
    {summary:''},{findings:undefined},{status:'pending'},{checks:[]},{checks:[check,check]},
    {checks:[{...check,oracle:'wrong'}]},{checks:[{...check,evidence:{...check.evidence,path:'missing.json'}}]},
    {checks:[{...check,evidence:proof('other.json',{caseId:'OTHER'})}]}]){
    r.review={...clean,...patch};r.gate=gate(s,r,acceptance);
    assert.equal(exitCode('release',r),2);
    assert.equal(exitCode('auto',r),0);
  }
  r.review=clean;
  for(const patch of [{independent:false},{requiredCases:[]},{requiredCases:['SHOW','EXTRA']},{requiredCases:['SHOW','SHOW']}]){
    r.gate=gate(s,r,{...acceptance,...patch});
    assert.equal(exitCode('release',r),2);
    assert.equal(exitCode('auto',r),0);
  }
  for(const patch of [{project:'Other'},{build:'B'}]){
    r.review={...clean,...patch};
    assert.equal(gate(s,r,acceptance).level,'block');
  }
});
test('wrong-project receipts never feed local project findings', async t=>{
  const r=await run(),{acceptance,receipt}=independent(t,r);
  const out=acceptance.evidenceRoot;
  assert.equal(finish({suite:s,run:r,out,action:'release',inputs:{},after:{},
    review:{...receipt,project:'Other'},acceptance}),2);
  const saved=JSON.parse(readFileSync(join(out,'run.json'),'utf8'));
  assert.equal(saved.review,undefined);
  assert.equal(saved.gate.level,'block');
  assert(saved.gate.block.some(x=>x.includes('项目')));
});
test('a P0 finding needs its own matching retest even when a case has passed',async t=>{
  const r=await run(),{acceptance,receipt,check,finding,proof}=independent(t,r);
  for(const patch of [{status:'open'},{status:undefined},{status:'unknown'},{evidence:'not-a-file'},
    {evidence:{...finding.evidence,path:'missing.json'}},{evidence:check.evidence},
    {evidence:proof('other.json',{findingId:'OTHER'})},{evidence:proof('stale.json',{findingId:'BUG',build:'B'})}]){
    r.review={...receipt,findings:[{...finding,...patch}]};
    r.gate=gate(s,r,acceptance);
    assert.equal(r.gate.level,'block');
    assert.equal(exitCode('release',r),2);
    assert(r.gate.block.some(x=>x.includes('BUG')));
  }
  r.review=receipt;
  writeFileSync(join(acceptance.evidenceRoot,'retest.json'),'{}');
  assert.equal(gate(s,r,acceptance).level,'block');
  const failed=await run('fail');
  assert.equal(exitCode('release',failed),1);
});
test('high risk failures and blockers stop delivery, lower priority retains review',async()=>{
  for(const x of ['blocked','pending','fail']){
    const r=await run(x);
    assert.equal(r.gate.level,'block');
    assert.equal(exitCode('run',r),x==='fail'?1:2);
    const light=structuredClone(s);light.cases[0].priority='P2';
    r.suiteHash=digest(JSON.stringify(light));
    assert.equal(gate(light,r).level,'review');
  }
});
test('change selection covers first run, changed tests, release, unchanged and unknown files',async()=>{
  const prior=await run(),inputs={'src/main':'a'};
  assert.equal(trigger('auto',undefined,inputs).mode,'full');
  prior.inputs=inputs;
  assert.equal(trigger('auto',prior,inputs).mode,'quick');
  assert.equal(trigger('auto',prior,{'src/main':'b'}).mode,'standard');
  assert.equal(trigger('auto',prior,{...inputs,'qa/features.json':'c'}).mode,'full');
  assert.equal(trigger('release',prior,inputs,{mode:'quick'}).mode,'full');
  const plan=trigger('auto',prior,{...inputs,unknown:'z'});
  assert.equal((await runSuite(s,{...plan,build:'B',entries:['open'],tests:[],drivers:{}})).plan.effective,'full');
  prior.automatedOK=false;
  assert.equal(trigger('auto',prior,inputs).mode,'full');
});
test('invalid artifact, audit or in-run drift can never prove regression or repair',async()=>{
  const a=await run(),b=await run('fail','B');
  assert.deepEqual(compare(a,b).regressed,['SHOW']);
  for(const patch of [{artifacts:{ok:false}},{audit:{ok:false}},{artifacts:{after:['x']}},{drift:['x']}]){
    const bad={...a,...patch};
    assert.deepEqual(compare(bad,b).incomplete,['SHOW']);
    assert.deepEqual(compare(b,bad).redGreen,[]);
  }
});
test('single watcher callback per settled edit, guard blocks script replacement',async t=>{
  const root=temp(t),file=join(root,'input'),script=join(root,'runner');
  writeFileSync(file,'1');writeFileSync(script,'a');
  const read=fast=>scan(root,['input'],fast);
  const stop=new AbortController();let calls=0;
  await watch(read,[script],{interval:5,signal:stop.signal,fire:()=>{
    if(++calls===1){writeFileSync(file,'12');writeFileSync(file,'123')}
    else stop.abort();
  }});
  assert.equal(calls,2);
  await assert.rejects(watch(read,[script],{interval:5,fire:()=>writeFileSync(script,'new')}),/pins changed/);
});
test('report keeps evidence as text and omits unlisted private fields',async()=>{
  const r=await run(),copy=structuredClone(s);
  copy.cases[0].title='</script><script>bad()</script>';
  copy.cases[0].memo=r.review.internalMemo='PRIVATE_SENTINEL';
  const html=dashboard([{suite:copy,run:r}]);
  assert(!html.includes('PRIVATE_SENTINEL'));
  assert.equal(html.match(/<\/script>/g).length,1);
  assert(html.includes('default-src'));
  assert(!html.includes('<script>bad()'));
});
test('saved pair is immutable, scoped to project and subject, drift rejects a clean run',async t=>{
  const root=temp(t),out=mkdtempSync(join(root,'auto-'));
  const r=await run();
  const args={suite:s,run:r,out,action:'auto',inputs:{x:'a'},after:{x:'b'},review};
  assert.equal(finish(args),2);
  assert.equal(r.automatedOK,false);
  assert.equal(gate(s,r).level,'block');
  assert.equal(lastRun(root,'wrong','fixture'),undefined);
  assert.equal(lastRun(root,s.project,'working'),undefined);
  assert.equal(lastRun(root,s.project,'fixture').id,r.id);
  assert(readFileSync(join(out,'index.html'),'utf8').includes(r.id));
  assert.throws(()=>finish(args),/EEXIST/);
});

test('unchanged auto after a full baseline really executes P1 and seals the new selection',async t=>{
  const inputs={'src/main':'a'},root=temp(t),calls=[];
  for(let round=0;round<2;round++){
    const prior=lastRun(root,s.project,'fixture');
    const request=trigger('auto',prior,inputs);
    const r=await runSuite(s,{...request,entries:['open'],tests:[],build:'A',drivers:{
      local:cases=>{
        calls.push(cases.map(c=>c.id));
        return new Map([['SHOW',{status:'pass',reason:'visible',evidence:'observed'}]]);
      }
    }});
    r.artifacts={ok:true,after:[],subject:'fixture'};
    const out=mkdtempSync(join(root,'auto-'));
    assert.equal(finish({suite:s,run:r,out,prior,inputs,after:inputs,action:'auto'}),0);
    const saved=JSON.parse(readFileSync(join(out,'run.json'),'utf8'));
    assert.equal(saved.trigger.why,request.why);
    assert.equal(saved.plan.mode,round?'quick':'full');
    assert.equal(saved.plan.effective,round?'standard':'full');
    assert.deepEqual(saved.plan.ids,['SHOW']);
    assert.equal(saved.automatedOK,true);
    if(round)assert.deepEqual(saved.plan.fallback,['quick']);
  }
  assert.deepEqual(calls,[['SHOW'],['SHOW']]);
});

test('release combines an independent check and a single matching manual receipt before sealing',async t=>{
  const suite=structuredClone(s);
  suite.cases.push({...suite.cases[0],id:'DEVICE',driver:'manual'});
  const r=await runSuite(suite,{entries:['open'],build:'A',drivers:{
    local:()=>new Map([['SHOW',{status:'pass',reason:'visible',evidence:'shown.txt'}]])
  }});
  assert.equal(r.complete,false);
  const {acceptance,receipt}=independent(t,r);
  r.artifacts={ok:true,after:[],subject:'fixture'};
  const out=acceptance.evidenceRoot;
  const raw={project:suite.project,build:r.build,runId:r.id,caseId:'DEVICE',oracle:r.rows[1].oracle,
    device:'mock device',tester:'QA',actual:'Visible after reopen',status:'pass',time:new Date().toISOString()};
  const path='device.json',bytes=JSON.stringify(raw);
  writeFileSync(join(out,path),bytes);
  const manual={evidenceRoot:out,records:[{...raw,evidence:{path,type:'json',sha256:digest(bytes)}}]};
  const args={suite,run:r,out,action:'release',inputs:{},after:{},review:receipt,acceptance,manual};
  assert.equal(finish(args),0);
  const saved=readFileSync(join(out,'run.json'),'utf8');
  assert.equal(JSON.parse(saved).rows[1].manual[0].caseId,'DEVICE');
  assert.equal(r.automated,1);
  assert.equal(r.complete,true);
  assert.equal(r.summary.counts.pass,2);
  assert(readFileSync(join(out,'index.html'),'utf8').includes('mock device'));
  assert.throws(()=>finish(args),/封存/);
  assert.equal(readFileSync(join(out,'run.json'),'utf8'),saved);
});

test('a linked QA input or report folder is still rejected below the trusted root',t=>{
  const root=temp(t), folder=mkdtempSync(join(root,'reports-')), alias=join(root,'alias');
  symlinkSync(folder,alias,process.platform==='win32'?'junction':'dir');
  assert.throws(()=>scan(root,['alias']),/Linked QA input/);
  assert.throws(()=>lastRun(alias,'Synthetic','fixture'),/Linked report directory/);
});
