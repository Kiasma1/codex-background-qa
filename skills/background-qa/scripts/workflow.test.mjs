import test from 'node:test';
import assert from 'node:assert/strict';
import {runSuite,compare} from './regression.mjs';
import {trigger,gate,exitCode,watch,scan,finish,lastRun} from './workflow.mjs';
import {dashboard} from './report.mjs';
import {mkdtempSync,readFileSync,writeFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';

const s={schema:1,project:'Synthetic',features:[{id:'VIEW',title:'View',entries:['open'],sources:['src/main'],related:[]}],
  cases:[{id:'SHOW',title:'Show',driver:'local',priority:'P1',steps:['open'],expect:'shown',feature:'VIEW'}],bugs:[]};
const review={id:'QA-01',status:'pass',summary:'shown',scope:'view',evidence:'receipt',build:'A',findings:[]};
async function run(status='pass',build='A'){
  const r=await runSuite(s,{entries:['open'],tests:[],build,drivers:{
    local:()=>new Map([['SHOW',{status,reason:'visible',evidence:'visible.log'}]])}});
  r.artifacts={ok:true,subject:'fixture'};
  r.trigger={why:'test'};
  r.review=structuredClone(review);
  r.gate=gate(s,r);
  return r;
}
function temp(t){
  const root=mkdtempSync(join(tmpdir(),'qa-automation-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  return root;
}
test('release needs business results plus a complete independent receipt',async()=>{
  const r=await run();
  assert.equal(exitCode('release',r),0);
  for(const patch of [{evidence:'  '},{summary:''},{build:'B'},{findings:undefined},{status:'pending'}]){
    r.review={...review,...patch};r.gate=gate(s,r);
    assert.equal(exitCode('release',r),2);
    assert.equal(exitCode('run',r),0);
  }
  for(const status of ['open',undefined,'unknown']){
    r.review={...review,findings:[{id:'BUG',priority:'P0',status,title:'data'}]};
    assert.equal(gate(s,r).level,'block');
  }
});
test('high risk failures and blockers stop delivery, lower priority retains review',async()=>{
  for(const x of ['blocked','pending','fail']){
    const r=await run(x);
    assert.equal(r.gate.level,'block');
    assert.equal(exitCode('run',r),x==='fail'?1:2);
    const light=structuredClone(s);light.cases[0].priority='P2';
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
