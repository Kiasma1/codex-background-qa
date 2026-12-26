// Synthetic inputs only. These tests never start a browser or a product process.
import test from 'node:test';
import assert from 'node:assert/strict';
import {coverage, inspect, select, validate} from './coverage.mjs';
import {combine, compare, runSuite} from './regression.mjs';
import {observeSave} from './typex.mjs';

test('TypeX: wait for the clean title after durable bytes, cleared draft and history',async()=>{
  const log={}, ready={bytes:true,draftCleared:true,history:true,cleanTitle:true};
  const samples=[{...ready,history:false,draftCleared:false,cleanTitle:false},
    {...ready,cleanTitle:false},{...ready,cleanTitle:false},ready];
  await observeSave(()=>samples.shift(),()=>{},log);
  assert.equal(log.saveChecks.length,4);
  assert(log.saved&&log.history);
  for(const key of Object.keys(ready)){
    const broken={};
    await assert.rejects(observeSave(()=>({...ready,[key]:false}),()=>{},broken),/mismatch/);
    assert.equal(broken.saveChecks.length,24);
    assert(broken.failedAssertion);
  }
});

const feature=(id,related=[])=>({
  id,title:id,related,entries:['menu:'+id],sources:['src/'+id+'.js']
});
const scenario=(feature,priority='P2')=>({
  id:'CASE-'+feature,feature,title:feature,steps:['Open '+feature],expect:'Visible',
  priority,driver:'sample'
});
function suite(){
  return {
    schema:1,project:'Disposable notes',
    features:[feature('SAVE',['HISTORY']),feature('HISTORY'),feature('DRAFT',['SAVE']),
      feature('START'),feature('SEARCH'),feature('PRINT')],
    cases:[scenario('SAVE'),scenario('HISTORY'),scenario('DRAFT'),scenario('START','P0'),
      scenario('SEARCH'),scenario('PRINT')],
    bugs:[{id:'BUG-SEARCH',title:'Hidden match',origin:'fixture',source:'Synthetic search',
      observed:'No match',steps:['Search for an existing word'],expect:'One match',
      cases:['CASE-SEARCH'],priority:'P2',proof:'historical'}]
  };
}
const inventory=s=>s.features.flatMap(f=>f.entries);
const observed=(status,evidence)=>({status,evidence,reason:'Read back the saved note'});

test('inventory distinguishes new, removed and untested entries and exact test names',()=>{
  const s=suite();
  Object.assign(s.cases[0],{driver:'rust',tests:['notes::save']});
  const entries=inventory(s);
  assert.equal(inspect(s,entries,['notes::save']).ok,true);
  s.features.push(feature('UNDO'),{...feature('HIDDEN'),entries:[]});
  const result=inspect(s,[...entries.slice(1),'menu:UNDO','menu:NEW'],['notes::other']);
  assert.equal(result.ok,false);
  assert.deepEqual(result.problems,{
    added:['menu:NEW'],missing:['menu:SAVE'],noCase:['HIDDEN','UNDO'],
    withoutEntry:['HIDDEN'],newTests:['notes::other'],missingTests:['notes::save']
  });
});

test('reject invalid references, duplicates and absent assertions before execution',()=>{
  for(const edit of [
    s=>s.cases[1].id=s.cases[0].id,
    s=>s.bugs[0].id=s.features[0].id,
    s=>s.cases[0].feature='MISSING',
    s=>s.features[0].related=['MISSING'],
    s=>s.features[0].entries=s.features[1].entries,
    s=>s.bugs[0].cases=['MISSING'],
    s=>s.cases[0].driver='rust',
    s=>s.cases[0].expect=' '
  ]){
    const s=suite();
    edit(s);
    assert.throws(()=>validate(s));
  }
});

test('standard selects dependencies in both directions, core and historical cases',()=>{
  const s=suite();
  for(const changed of ['SAVE','menu:SAVE','src/SAVE.js','src\\SAVE.js']){
    const plan=select(s,'standard',[changed]);
    assert.deepEqual(new Set(plan.ids),new Set([
      'CASE-SAVE','CASE-HISTORY','CASE-DRAFT','CASE-START','CASE-SEARCH'
    ]));
  }
  assert.deepEqual(select(s,'quick',['SAVE']).ids,['CASE-SAVE','CASE-START']);
  const fallBack=select(s,'standard',['SAVE','unknown.js']);
  assert.equal(fallBack.effective,'full');
  assert.deepEqual(fallBack.unknown,['unknown.js']);
  assert.deepEqual(fallBack.ids,s.cases.map(c=>c.id));
});

test('unavailable drivers, missing observations and manual checks remain in the denominator',async()=>{
  const s=suite();
  s.cases[1].driver='manual';
  s.cases[2].driver='offline';
  const result=await runSuite(s,{build:'1',entries:inventory(s),drivers:{
    sample:()=>new Map([
      ['CASE-SAVE',observed('pass','stored: OK')],
      ['CASE-START',observed('pass',' ')],
      ['CASE-PRINT',observed('pending','queue paused')]
    ])
  }});
  assert.equal(result.complete,false);
  assert.equal(result.automatedOK,false);
  assert.equal(result.bugs[0].status,'blocked');
  assert.deepEqual(result.summary.counts,{pass:1,fail:0,blocked:3,untested:1,flaky:0,pending:1});
  assert.equal(result.summary.passPctOfAll,16.7);
  assert.equal(result.summary.passPctOfExecuted,100);
  assert.equal(coverage(s,[]).passPctOfExecuted,null);
});

test('one broken adapter does not interrupt independent checks',async()=>{
  for(const broken of [()=>{throw Error('No device')},()=>new Map([['UNRELATED',observed('pass','ok')]])]){
    const s=suite();
    s.cases[0].driver='broken';
    const result=await runSuite(s,{build:'1',entries:inventory(s),drivers:{
      broken,sample:cases=>new Map(cases.map(c=>[c.id,observed('pass','verified')]))
    }});
    assert.equal(result.rows[0].status,'blocked');
    assert.equal(result.summary.counts.pass,5);
    assert.equal(result.complete,false);
  }
});

// The success message stays identical on both builds. Only the persisted value matters.
function noteRun(build,writes,{repeat=1,expect='B',entries=['menu:SAVE']}={}){
  const s={schema:1,project:'Notes',features:[feature('SAVE')],
    cases:[{...scenario('SAVE','P0'),steps:['Replace A with B','Save and reopen'],expect}],
    bugs:[{...suite().bugs[0],id:'BUG-SAVE',title:'Stale note',source:'Note fixture',
      observed:'Saved message with stale content',steps:['Save and reopen'],expect,cases:['CASE-SAVE']}]};
  return runSuite(s,{build,entries,repeat,drivers:{
    sample:([c],{index})=>{
      const disk=new Map([['note','A']]);
      if(writes[index])disk.set('note','B');
      const after=disk.get('note');
      const status=after===c.expect?'pass':'fail';
      return new Map([[c.id,observed(status,'UI: saved, disk: '+after)]]);
    }
  }});
}

test('a save defect goes red, then green, then alerts on recurrence in another build',async()=>{
  const first=await noteRun('old',[false]);
  const fixed=await noteRun('fixed',[true]);
  const again=await noteRun('next',[false]);
  assert.deepEqual([first,fixed,again].map(r=>r.bugs[0].status),['fail','pass','fail']);
  assert.deepEqual([first,fixed,again].map(r=>r.complete),[false,true,false]);
  assert.deepEqual(compare(first,fixed).redGreen,['CASE-SAVE']);
  assert.deepEqual(compare(fixed,again).regressed,['CASE-SAVE']);
  assert.equal(again.findings[0].action,'review-recurrence');
  assert.deepEqual(again.findings[0].linked,['BUG-SAVE']);
  const extra=await noteRun('fixed',[true],{entries:['menu:SAVE','menu:NEW']});
  assert.equal(extra.automatedOK,false);
  assert.equal(extra.complete,false);
});

test('a changed assertion or missing evidence cannot prove a fix',async()=>{
  const first=await noteRun('old',[false]);
  const changed=await noteRun('new',[false],{expect:'A'});
  assert.equal(changed.complete,true);
  assert.deepEqual(compare(first,changed).changed,['CASE-SAVE']);
  assert.deepEqual(compare(first,changed).redGreen,[]);
  const fixed=await noteRun('new',[true]);
  delete fixed.rows[0].attempts[0].evidence;
  assert.deepEqual(compare(first,fixed).redGreen,[]);
  assert.deepEqual(compare(first,fixed).incomplete,['CASE-SAVE']);
  assert.equal(combine('CASE-SAVE',[observed('fail','')]).status,'blocked');
  assert.throws(()=>compare(first,first));
  assert.throws(()=>compare(first,{...fixed,project:'Other'}));
  await assert.rejects(noteRun(' ',[false]));
});

test('mixed observations on the same build stay unstable within or between runs',async()=>{
  const retry=await noteRun('same',[false,true],{repeat:2});
  assert.equal(retry.bugs[0].status,'flaky');
  assert.equal(retry.automatedOK,false);
  assert.equal(retry.rows[0].attempts.length,2);
  const first=await noteRun('same',[false]);
  const second=await noteRun('same',[true]);
  for(const [a,b] of [[first,second],[second,first],[retry,second]]){
    const delta=compare(a,b);
    assert.deepEqual(delta.unstable,['CASE-SAVE']);
    assert.deepEqual(delta.redGreen,[]);
    assert.deepEqual(delta.regressed,[]);
  }
});

test('registered tests require an observed inventory, even when the driver reports success',async()=>{
  const s=suite();
  Object.assign(s.cases[0],{driver:'rust',tests:['notes::save']});
  const entries=inventory(s);
  const audit=inspect(s,entries);
  assert.equal(audit.testsChecked,false);
  assert.equal(audit.ok,false);
  assert.deepEqual(audit.problems.missingTests,['notes::save']);
  const pass=cases=>new Map(cases.map(c=>[c.id,observed('pass','stored: OK')]));
  const run=await runSuite(s,{build:'1',entries,drivers:{sample:pass,rust:pass}});
  assert.equal(run.automatedOK,false);
  assert.equal(run.complete,false);
});

test('a historical report missing either build cannot establish a red-green transition',async()=>{
  const old=await noteRun('old',[false]);
  const fixed=await noteRun('fixed',[true]);
  for(const build of [undefined,'',' ']){
    assert.throws(()=>compare({...old,build},fixed));
    assert.throws(()=>compare(old,{...fixed,build}));
  }
  assert.deepEqual(compare(old,fixed).redGreen,['CASE-SAVE']);
});

test('reject a duplicate test in one case but allow separate oracles on a shared test',async()=>{
  const s=suite();
  s.cases[0].tests=['same','same'];
  assert.throws(()=>validate(s),/Duplicate test/);
  s.cases[0].tests=s.cases[1].tests=['same'];
  const result=await runSuite(s,{entries:inventory(s),tests:['same'],build:'shared',drivers:{
    sample:cases=>new Map(cases.map(c=>[c.id,observed(c.id==='CASE-HISTORY'?'fail':'pass','data')]))
  }});
  assert.equal(result.audit.ok,true);
  assert.deepEqual(result.rows.slice(0,2).map(x=>x.status),['pass','fail']);
  assert.notEqual(result.rows[0].oracle,result.rows[1].oracle);
});

test('only an empty unchanged auto selection can widen quick before the driver starts',async()=>{
  const s=suite();
  s.bugs=[];
  s.cases.find(c=>c.priority==='P0').driver='manual';
  const base={build:'A',mode:'quick',entries:inventory(s),drivers:{}};
  const requested=await runSuite(s,base);
  assert.equal(requested.plan.effective,'quick');
  assert.equal(requested.automated,0);
  const expanded=await runSuite(s,{...base,autoFallback:true});
  assert.equal(expanded.plan.effective,'full');
  assert.deepEqual(expanded.plan.fallback,['quick','standard']);
  assert.equal(expanded.automated,5);
  assert.equal(expanded.summary.counts.blocked,5);
  let calls=0;
  s.cases[0].priority='P1';
  const failed=await runSuite(s,{...base,autoFallback:true,drivers:{
    sample:()=>{calls++;throw Error('No device')}
  }});
  assert.equal(calls,1);
  assert.equal(failed.plan.effective,'standard');
  assert.equal(failed.summary.counts.blocked,1);
  assert.equal(failed.automatedOK,false);
});
