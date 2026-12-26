// Explicit trusted app-ui-review checkout. No network, installed skills or product state.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,rmSync,readFileSync,writeFileSync,copyFileSync,mkdirSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
const app=resolve(process.argv[2] || assert.fail('Pass a trusted app-ui-review checkout'));
const fixtures=join(app,'tests/fixtures/regression-v1');
const base=mkdtempSync(join(tmpdir(),'qa-review-'));
process.env.HOME=process.env.USERPROFILE=base;
const {digest,json}=await import('../skills/background-qa/scripts/knowledge.mjs');
const {runSuite,saveRun,compare}=await import('../skills/background-qa/scripts/regression.mjs');
const {finish}=await import('../skills/background-qa/scripts/workflow.mjs');
const {exportReview}=await import('../skills/background-qa/scripts/export.mjs');
function read(root,{project,build},qa,frames){
  const script=`import json, sys
from pathlib import Path
sys.path.insert(0, sys.argv[1])
from import_qa import import_run
print(json.dumps(import_run(Path(sys.argv[2]), *json.load(sys.stdin))))`;
  return JSON.parse(execFileSync(process.argv[3] || 'python3',['-I','-B','-X','utf8','-c',script,join(app,'scripts'),root],
    {encoding:'utf8',input:JSON.stringify([project,build,qa,frames]),cwd:base}));
}
try {
  const expected=json(join(fixtures,'expected.json'));
  let prior;
  for(const target of json(join(fixtures,'manifest.json')).builds){
    const {project,build,folder}=target;
    const src=join(fixtures,folder), suite=json(join(src,'suite.snapshot.json'));
    const {qa}=json(join(src,'review.fragment.json')), {frames}=json(join(src,'frames.stub.json'));
    const frozen=join(base,folder), root=join(base,folder+'-live');
    for(const dir of [frozen,root])mkdirSync(join(dir,'proof'),{recursive:true});
    for(const name of ['run.json','proof/reopen.json'])copyFileSync(join(src,name),join(frozen,name));
    exportReview(frozen,suite,target);
    for(const name of ['run.json','suite.snapshot.json','proof-index.json'])
      assert.deepEqual(readFileSync(join(frozen,name)),readFileSync(join(src,name)));
    assert.equal(read(frozen,target,qa,frames).checks[0].status,expected[folder]);
    const run=await runSuite(suite,{build,entries:['file:save'],tests:[],drivers:{
      local:([c],{id,index})=>{
        const file=join(root,'note.txt');
        writeFileSync(file,'旧版正文');
        if(folder==='v2')writeFileSync(file,c.expect);
        const actual=readFileSync(file,'utf8'), status=actual===c.expect?'pass':'fail';
        const evidence='proof/reopen.json';
        saveRun(join(root,evidence),{project,build,runId:id,suiteHash:digest(JSON.stringify(suite)),
          caseId:c.id,attemptIndex:index,oracle:digest(JSON.stringify([c,null])),actual,expected:c.expect,status});
        return new Map([[c.id,{status,evidence,reason:'reopened'}]]);
      }
    }});
    run.artifacts={ok:true,after:[]};
    finish({suite,run,out:root,action:'release',inputs:{},after:{},proofs:{},prior});
    if(prior){
      assert.deepEqual(compare(prior,run),expected.delta);
      assert.equal(run.gate.level,expected.releaseVerdict);
    }
    prior=run;
    assert.equal(exportReview(root,suite,target).exported,1);
    qa.runId=run.id;
    const result=read(root,target,qa,frames);
    assert.deepEqual(result.gaps,[]);
    assert.equal(result.checks[0].status,expected[folder]);
    assert.equal(result.checks[0].frameId,frames[0].id);
    assert.equal(read(root,{project,build:'wrong'},qa,frames).checks.length,0);
    writeFileSync(join(root,'proof/reopen.json'),'{}');
    const damaged=read(root,target,qa,frames);
    assert.ok(damaged.gaps.length>0);
    assert.equal(damaged.checks[0].status,folder==='v2'?'pending':'fail');
    console.log(folder,result.checks[0].status,'after evidence change:',damaged.checks[0].status,'release:',run.gate.level);
  }
} finally {rmSync(base,{recursive:true,force:true});}
