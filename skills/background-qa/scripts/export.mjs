// Explicit, local-only interchange. Does not start a run or write to knowledge storage.
import {lstatSync, writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {isDeepStrictEqual,parseArgs} from 'node:util';
import {assert,digest,json} from './knowledge.mjs';
import {validate} from './coverage.mjs';
import {combine} from './regression.mjs';
import {checkEvidence,readLocal} from './evidence.mjs';

const text = value => typeof value==='string' && !!value.trim();
const empty = value => Array.isArray(value) && value.length===0;

function proof(root,header,row,c,index) {
  const attempt=row.attempts[index], path=attempt.evidence;
  const base={caseId:c.id,attemptIndex:index,oracle:row.oracle};
  assert(text(path) && path.endsWith('.json'),'Expected a local JSON observation');
  const sha256=digest(readLocal(root,path));
  const ref={type:'json',path,sha256};
  const {project,build,runId}=header;
  let observed;
  if(c.driver==='manual'){
    const record=row.manual?.[index];
    assert(record && isDeepStrictEqual(ref,record.evidence),'Unverified manual evidence');
    const {tester,time,device,status,actual}=record;
    assert([tester,time,device,actual].every(text) && new Date(time).toISOString()===time &&
      status===attempt.status && actual===attempt.reason,'Invalid manual observation');
    const expected={project,build,runId,caseId:c.id,oracle:row.oracle,tester,time,device,status,actual};
    assert(isDeepStrictEqual(record,{...expected,evidence:ref}),'Wrong manual context');
    observed=checkEvidence(root,ref,expected);
  }else{
    observed=checkEvidence(root,ref,{...header,...base,expected:c.expect});
    assert(!Object.hasOwn(observed,'status') || observed.status===attempt.status,'Wrong verdict');
  }
  return {...base,actual:observed.actual,path,mediaType:'application/json',sha256};
}

// Used both before finish seals a run and when preparing an optional review package.
// A gap does not rewrite the business outcome, especially a failure or a flaky result.
export function inspectProofs(root,suite,run,{contract}={}) {
  validate(suite);
  const {schema,id:runId,project,build,suiteHash}=run;
  assert(schema===1 && !run.scope && text(runId) && text(build) && project===suite.project &&
    suiteHash===digest(JSON.stringify(suite)),'Expected a matching project regression');
  const cases=new Map(suite.cases.map(c=>[c.id,c])), ids=run.plan?.ids;
  assert(Array.isArray(ids) && new Set(ids).size===ids.length && ids.every(id=>cases.has(id)) &&
    Array.isArray(run.rows) && run.rows.length===cases.size &&
    new Set(run.rows.map(r=>r.id)).size===cases.size,'Incomplete selection or rows');
  const entries=[],gaps=[],header={project,build,runId,suiteHash};
  for(const row of run.rows){
    const c=cases.get(row.id);
    assert(c && row.selected===ids.includes(row.id) && Array.isArray(row.attempts) &&
      (row.selected || !row.attempts.length) && (c.driver==='manual' || (!row.manual && row.attempts.length<=3)),
      'Unexpected selection or attempts');
    assert(row.oracle===digest(JSON.stringify([c,contract?.(c)])),'Wrong oracle or missing adapter contract');
    const normalized=combine(row.id,row.attempts);
    assert(normalized.status===row.status &&
      normalized.attempts.every((a,i)=>a.status===row.attempts[i].status && text(row.attempts[i].reason)),
      'Inconsistent attempt verdict');
    for(const [attemptIndex,attempt] of row.attempts.entries()){
      if(!['pass','fail'].includes(attempt.status))continue;
      try {
        const entry=proof(root,header,row,c,attemptIndex);
        if(Object.hasOwn(run,'proofs')){
          const same=e=>e.caseId===c.id && e.attemptIndex===attemptIndex;
          const sealed=run.proofs.entries.filter(same);
          assert(sealed.length===1 && isDeepStrictEqual(sealed[0],entry) && !run.proofs.gaps.some(same),
            'Conflicting or changed proof after sealing');
        }
        entries.push(entry);
      } catch {
        gaps.push({caseId:c.id,attemptIndex,reason:'附件缺失、变化或与本轮断言不符'});
      }
    }
  }
  return {entries,gaps};
}

export function exportReview(root,suite,{project,build,contract}={}){
  const bytes=readLocal(root,'run.json');
  const run=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
  assert(text(project) && project===run.project && text(build) && build===run.build,'Wrong project or build');
  assert(run.audit?.ok===true && run.audit.project===project && run.audit.cases===suite.cases.length &&
    run.artifacts?.ok===true && empty(run.artifacts.after) && empty(run.drift),'Unverified build, audit or drift');
  const {entries,gaps}=inspectProofs(root,suite,run,{contract});
  const index={schema:1,project,build,runId:run.id,suiteHash:run.suiteHash,runFileSha256:digest(bytes),entries};
  const outputs=[['suite.snapshot.json',JSON.stringify(suite)],['proof-index.json',JSON.stringify(index,null,2)+'\n']];
  // Preflight both names. An interrupted export can be retried with the same bytes.
  const missing=outputs.filter(([name,body])=>{
    if(!lstatSync(join(root,name),{throwIfNoEntry:false}))return true;
    assert(readLocal(root,name).equals(Buffer.from(body)),'Conflicting review file: '+name);
    return false;
  });
  assert(readLocal(root,'run.json').equals(bytes),'Run changed during export');
  for(const [name,body] of missing)writeFileSync(join(root,name),body,{flag:'wx',mode:0o600});
  return {runId:run.id,exported:entries.length,gaps};
}

if(process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href) {
  try{
    const {positionals,values}=parseArgs({allowPositionals:true,options:{project:{type:'string'},build:{type:'string'}}});
    assert(positionals.length===2,'export.mjs <run-folder> <suite.json> --project <name> --build <revision>');
    const result=exportReview(resolve(positionals[0]),json(positionals[1]),values);
    console.log(JSON.stringify(result));
    if(result.gaps.length)process.exitCode=2;
  }catch(e){console.error(e.message);process.exitCode=1;}
}
