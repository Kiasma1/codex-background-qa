import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync,writeFileSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {exportReview,inspectProofs} from './export.mjs';
import {runSuite,saveRun,compare} from './regression.mjs';
import {finish} from './workflow.mjs';
import {digest,json} from './knowledge.mjs';

const item={id:'SAVE-001',feature:'EDITOR',title:'保存并重开',priority:'P0',driver:'local',
  steps:['将正文改成新版正文','保存','关闭文档后重开'],expect:'新版正文'};
const suite={schema:1,project:'DemoNotes',features:[{id:'EDITOR',title:'编辑器',entries:['file:save'],
  sources:['src/editor.ts'],related:[]}],cases:[item],bugs:[]};
const suiteHash=digest(JSON.stringify(suite));
const project=suite.project;
async function simulate(t,versions=['v2'],contract){
  const root=mkdtempSync(join(tmpdir(),'export-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const build=digest(versions.join('/'));
  const file=join(root,'notes.txt');
  const run=await runSuite(suite,{entries:['file:save'],tests:[],build,contract,repeat:versions.length,
    drivers:{local:([c],{id,index})=>{
      writeFileSync(file,'旧版正文');
      if(versions[index]==='v2')writeFileSync(file,c.expect);
      const actual=readFileSync(file,'utf8'),status=actual===c.expect?'pass':'fail';
      const evidence='reopen-'+index+'.json';
      const oracle=digest(JSON.stringify([c,contract?.(c)]));
      saveRun(join(root,evidence),{project,build,runId:id,suiteHash,caseId:c.id,attemptIndex:index,
        oracle,actual,expected:c.expect,status});
      return new Map([[c.id,{status,evidence,reason:'reopened'}]]);
    }}});
  run.artifacts={ok:true,after:[]};
  return {run,root,opts:{project,build,contract},out:()=>finish({run,out:root,suite,
    action:'release',inputs:{},after:{},proofs:{contract}})};
}

test('real save and reopen, immutable exports, and independent visual/QA verdicts',async t=>{
  const [first,next]=await Promise.all([simulate(t,['v1']),simulate(t)]);
  assert.equal(first.out(),1);
  assert.equal(next.out(),2); // no independent review
  assert.deepEqual(compare(first.run,next.run).redGreen,[item.id]);
  for(const {root,run,opts} of [first,next]){
    const read=()=>readFileSync(join(root,'run.json'));
    const before=read(), priorFiles=readdirSync(root);
    const result=exportReview(root,suite,opts);
    assert.deepEqual(result,{runId:run.id,exported:1,gaps:[]});
    assert.deepEqual(exportReview(root,suite,opts),result);
    const index=json(join(root,'proof-index.json'));
    assert.deepEqual(index.entries,run.proofs.entries);
    assert.equal(index.runFileSha256,digest(before));
    assert.equal(index.suiteHash,digest(readFileSync(join(root,'suite.snapshot.json'))));
    assert.equal(index.entries[0].actual,run===first.run?'旧版正文':'新版正文');
    assert.deepEqual(read(),before);
    assert.deepEqual(readdirSync(root).filter(f=>!priorFiles.includes(f)).sort(),['proof-index.json','suite.snapshot.json']);
  }
});

test('all attempts preserved, changed proof cannot be rebound to a passing attempt',async t=>{
  const {root,run,out,opts}=await simulate(t,['v1','v2']);
  out();
  assert.equal(run.rows[0].status,'flaky');
  assert.deepEqual(run.proofs.entries.map(e=>e.attemptIndex),[0,1]);
  const file=join(root,'reopen-1.json');
  writeFileSync(file,JSON.stringify({...json(file),actual:'changed'}));
  const result=exportReview(root,suite,opts);
  assert.equal(result.exported,1);
  assert.equal(result.gaps[0].attemptIndex,1);
  assert.equal(json(join(root,'run.json')).rows[0].status,'flaky');
});

test('evidence gaps are visible before sealing and in CLI export, no overwrite on conflict',async t=>{
  const {root,run,out,opts}=await simulate(t);
  rmSync(join(root,'reopen-0.json'));
  out();
  assert.ok(run.gate.review.some(reason=>reason.includes(item.id)));
  const config=join(root,'suite.json');
  saveRun(config,suite);
  const cli=()=>spawnSync(process.execPath,[join(import.meta.dirname,'export.mjs'),root,config,
    '--project',project,'--build',run.build],{encoding:'utf8',cwd:root});
  const result=cli();
  assert.equal(result.status,2,result.stderr);
  assert.equal(JSON.parse(result.stdout).gaps[0].caseId,item.id);
  const name=join(root,'proof-index.json');
  writeFileSync(name,'old');
  assert.throws(()=>exportReview(root,suite,opts),/Conflicting/);
  assert.equal(readFileSync(name,'utf8'),'old');
});

test('mismatched builds, suites, rows, scopes, drift and custom oracles are refused',async t=>{
  const {root,run,out,opts}=await simulate(t,['v2'],()=>({format:2}));
  out();
  for(const patch of [{build:'wrong'},{project:'other'},{contract:undefined}]){
    assert.throws(()=>exportReview(root,suite,{...opts,...patch}));
  }
  assert.throws(()=>exportReview(root,{...suite,extra:true},opts));
  for(const patch of [{scope:'exploration'},{rows:[]},{rows:[{...run.rows[0],status:'fail'}]},
    {rows:[{...run.rows[0],selected:false}]},{audit:{ok:false}},{artifacts:{ok:true,after:['a']}},{drift:['a']}]){
    writeFileSync(join(root,'run.json'),JSON.stringify({...run,...patch}));
    assert.throws(()=>exportReview(root,suite,opts));
  }
  assert.equal(readdirSync(root).includes('proof-index.json'),false);
  assert.equal(inspectProofs(root,suite,run,opts).entries.length,1);
});

test('manual records must still match the verified device, tester, timestamp and bytes',async t=>{
  const {root,opts}=await simulate(t);
  const s={...suite,cases:[{...item,driver:'manual'}]};
  const run=await runSuite(s,{...opts,entries:['file:save'],tests:[],drivers:{}});
  run.artifacts={ok:true,after:[]};
  const data={...opts,runId:run.id,caseId:item.id,oracle:run.rows[0].oracle,device:'simulator',
    tester:'fixture',actual:'reopened',status:'pass',time:run.start};
  const path='manual.json',body=JSON.stringify(data);
  writeFileSync(join(root,path),body);
  const evidence={path,type:'json',sha256:digest(body)};
  finish({suite:s,run,out:root,inputs:{},after:{},action:'release',proofs:{},
    manual:{evidenceRoot:root,records:[{...data,evidence}]}});
  assert.equal(exportReview(root,s,opts).exported,1);
  run.rows[0].manual[0].device='other';
  assert.equal(inspectProofs(root,s,run,opts).gaps.length,1);
});

test('duplicate sealed evidence or an unresolved gap prevents an export claim',async t=>{
  const {root,run,out}=await simulate(t);
  out();
  const entry=run.proofs.entries[0];
  run.proofs.entries.push(entry);
  assert.equal(inspectProofs(root,suite,run).gaps.length,1);
  run.proofs.entries.pop();
  run.proofs.gaps.push({caseId:entry.caseId,attemptIndex:0});
  assert.equal(inspectProofs(root,suite,run).entries.length,0);
});
