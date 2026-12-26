// Built-in Node modules and synthetic device observations only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {applyManual} from './manual.mjs';
import {compare,runSuite} from './regression.mjs';
import {gate,digest,exitCode} from './workflow.mjs';

function sample(){
  const view={id:'VIEW',title:'View',entries:['open'],sources:['view'],related:[]};
  return {schema:1,project:'Notes',features:[view],
    cases:['OPEN','TOUCH','MOUSE'].map((id,i)=>({id,title:id,steps:['Reopen'],expect:'Keep text',
      priority:i===1?'P0':'P2',feature:'VIEW',driver:i?'manual':'local'})),
    bugs:[{id:'BUG',title:'Lost edits',priority:'P0',origin:'product',source:'retest',steps:['Reopen'],
      observed:'Lost edits',expect:'Keep text',cases:['TOUCH'],proof:'historical'}]};
}
async function fixture(t,{build='A',mode='full',suite=sample()}={}){
  const run=await runSuite(suite,{build,mode,entries:['open'],drivers:{
    local:()=>new Map([['OPEN',{status:'pass',reason:'Saved',evidence:'reopened'}]])
  }});
  run.artifacts={ok:true,after:[]};
  const evidenceRoot=mkdtempSync(join(tmpdir(),'manual-'));
  t.after(()=>rmSync(evidenceRoot,{recursive:true,force:true}));
  let n=0;
  function record(caseId='TOUCH',status='pass',patch={}){
    const raw={project:suite.project,build,runId:run.id,caseId,oracle:run.rows.find(x=>x.id===caseId)?.oracle,
      device:'test phone',tester:'Test-01',time:new Date().toISOString(),status,
      actual:status==='pass'?'Text persisted':'Text missing',...patch};
    const path='manual-'+(++n)+'.json',bytes=JSON.stringify(raw);
    writeFileSync(join(evidenceRoot,path),bytes);
    return {...raw,evidence:{path,type:'json',sha256:digest(bytes)}};
  }
  function apply(records) {
    applyManual(suite,run,{evidenceRoot,records});
    run.gate=gate(suite,run);
  }
  return {run,record,apply,suite,evidenceRoot};
}

test('one receipt closes one case only and duplicate records never add attempts',async t=>{
  const {run,record,apply}=await fixture(t);
  const proof=record();
  apply([proof,structuredClone(proof)]);
  assert.deepEqual(run.rows.map(x=>x.status),['pass','pass','untested']);
  assert.equal(run.rows[1].attempts.length,1);
  assert.equal(run.rows[1].manual.length,1);
  assert.equal(run.summary.executed,2);
  assert.equal(run.bugs[0].status,'pass');
  assert.equal(run.complete,false);
  assert.equal(run.automatedOK,true);
  assert.equal(exitCode('auto',run),0);
  assert.equal(exitCode('release',run),2);
  assert.throws(()=>apply([]),/封存/);
});

test('wrong identity, stale assertion, mismatched attachment or missing observation remains pending',async t=>{
  for(const patch of [{build:'old'},{project:'foreign'},{oracle:'stale'},{runId:'old'},{actual:''},
      {device:' '},{tester:''},{status:'verified'},{time:'yesterday'}]){
    const {run,record,apply}=await fixture(t);
    apply([record('TOUCH','pass',patch)]);
    assert.equal(run.rows[1].status,'pending');
    assert.equal(run.summary.executed,1);
    assert.equal(run.automatedOK,true);
    assert.equal(run.gate.level,'review');
  }
  const {run,record,apply}=await fixture(t);
  const first=record(),second=record('MOUSE');
  apply([{...first,actual:'different'},{...second,evidence:{...second.evidence,path:'absent.json'}}]);
  assert.equal(run.summary.counts.pending,2);
  assert.equal(run.complete,false);
});

test('manual input cannot overwrite a driver or add an unselected or unknown case',async t=>{
  const {run,record,apply}=await fixture(t,{mode:'quick'});
  apply([record('OPEN'),record('MOUSE'),record('UNKNOWN')]);
  assert.equal(run.manualIssues.length,3);
  assert.deepEqual(run.rows.map(x=>x.status),['untested','untested','untested']);
  const full=await fixture(t);
  full.apply([full.record('OPEN','fail')]);
  assert.equal(full.run.rows[0].status,'pass');
  assert.equal(full.run.automatedOK,true);
  assert.equal(full.run.manualIssues.length,1);
});

test('conflicting results retain observations and rebuild findings, bug status and counts',async t=>{
  const {run,record,apply}=await fixture(t);
  apply([record('TOUCH','fail'),record(),record('MOUSE')]);
  assert.equal(run.bugs[0].status,'flaky');
  assert.equal(run.summary.counts.flaky,1);
  assert.equal(run.findings[0].action,'investigate');
  assert.deepEqual(run.rows[1].manual.map(x=>x.status),['fail','pass']);
  assert.equal(run.automatedOK,true);
  assert.equal(exitCode('release',run),2);
  assert.equal(run.gate.level,'block');
});

test('only a new matching test can establish a repair after a build change',async t=>{
  const old=await fixture(t),stale=await fixture(t,{build:'B'}),fresh=await fixture(t,{build:'B'});
  const proof=old.record('TOUCH','fail');
  old.apply([proof]);
  stale.apply([proof]);
  fresh.apply([fresh.record()]);
  assert.equal(stale.run.rows[1].status,'pending');
  assert.deepEqual(compare(old.run,stale.run).redGreen,[]);
  assert.deepEqual(compare(old.run,fresh.run).redGreen,['TOUCH']);
});

test('even a fully observed manual-only suite lacks automated results',async t=>{
  const suite=sample();
  suite.cases.shift();
  const {run,record,apply}=await fixture(t,{suite});
  apply([record(),record('MOUSE')]);
  assert.equal(run.complete,true);
  assert.equal(run.automated,0);
  assert.equal(run.automatedOK,false);
  assert(run.gate.review.some(x=>x.includes('没有可执行的自动项')));
  assert.equal(exitCode('auto',run),2);
  assert.equal(exitCode('release',run),2);
});
