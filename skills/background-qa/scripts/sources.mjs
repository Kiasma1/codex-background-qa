// Explicitly reviewed regression evidence. Paths and raw observations stay in the project.
import {existsSync,mkdirSync} from 'node:fs';
import {basename,dirname,join,resolve} from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {assert,backup,catalog,digest,files,inspectStore,json,plain,publish} from './knowledge.mjs';
import {checkEvidence,readLocal} from './evidence.mjs';
import {sourceKey,validSourceRecord} from './source-record.mjs';

const text=x=>typeof x==='string' && !!x.trim();
const empty=x=>Array.isArray(x) && x.length===0;
const decode=bytes=>JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));

// Require a prior stable collection and re-read each sealed observation, not only the verdict.
function receipt(root,dir,project,target,caseId,path,status){
  assert(text(path) && basename(path)==='run.json','Provide a project-relative run.json');
  const run=decode(readLocal(dir,path));
  assert(run.schema===1 && !run.scope && run.project===project && text(run.id) && text(run.build) &&
    run.audit?.ok===true && run.artifacts?.ok===true && empty(run.artifacts.after) && empty(run.drift),
    'Require a stable regression for this project');
  const key=digest(digest(project)+'|'+run.id);
  const usage=json(join(plain(join(root,'usage'),true),key+'.json'));
  assert(usage.key===key && usage.receipt===digest(JSON.stringify(run)) && usage.project===digest(project) &&
    usage.build===digest(run.build) && usage.stable===true && usage.stale===false,
    'No matching stable receipt');
  if(status==='fail')assert(usage.hits.includes(target),'Pattern was not retrieved before reproduction');
  const rows=run.rows.filter(row=>row.id===caseId), row=rows[0];
  assert(rows.length===1 && row.selected===true && run.plan.ids.includes(caseId) && !row.manual &&
    row.status===status && row.attempts.length && row.attempts.every(x=>x.status===status) &&
    /^[a-f0-9]{64}$/.test(row.oracle),'Expected a matching automatic case and consistent attempts');
  const out=dirname(join(dir,path));
  assert(!run.proofs?.gaps?.some(g=>g.caseId===caseId),'Unverified proof');
  for(const [attemptIndex,a] of row.attempts.entries()){
    const entries=run.proofs?.entries?.filter(x=>x.caseId===caseId && x.attemptIndex===attemptIndex);
    const e=entries?.[0];
    assert(entries?.length===1 && e.path===a.evidence && e.oracle===row.oracle &&
      e.mediaType==='application/json','Missing sealed proof');
    const data=checkEvidence(out,{type:'json',path:e.path,sha256:e.sha256},
      {project,runId:run.id,build:run.build,suiteHash:run.suiteHash,caseId,attemptIndex,oracle:row.oracle,actual:e.actual});
    assert(text(data.expected) && (data.status===undefined||data.status===status),'Wrong observation');
  }
  const start=Date.parse(run.start), end=Date.parse(run.end);
  assert(text(run.start) && text(run.end) && start<=end,'Invalid regression timing');
  return {start,end,id:run.id,asset:usage.receipt,oracle:row.oracle,build:run.build};
}

function prepare(root,dir,input){
  const {target,project,caseId,before,after,reviewer,level}=input;
  assert(input.reviewed===true && input.samePattern===true && text(reviewer) && text(project) &&
    !project.startsWith('private:') && ['L2','L3'].includes(level) &&
    (level==='L3'?text(after):after===undefined),'Confirm pattern, reviewer and source grade');
  assert(decode(readLocal(dir,'qa/features.json')).project===project,'Project manifest mismatch');
  const red=receipt(root,dir,project,target,caseId,before,'fail');
  const assets=[red.asset];
  if(level==='L3'){
    const green=receipt(root,dir,project,target,caseId,after,'pass');
    assert(red.build!==green.build && red.id!==green.id && red.oracle===green.oracle,
      'Verification requires a distinct build and unchanged oracle');
    assert(red.end<=green.start,'Expected chronological reproduction and verification');
    assets.push(green.asset);
  }
  const evidence={project:digest(project),ref:digest(caseId),cases:[caseId],
    verifiedCases:after?[caseId]:[],assets,level};
  const key=sourceKey(target,evidence), name='E-'+key+'.json';
  const record={schema:1,action:'add-evidence',target,reviewer:digest(reviewer.trim()),key,evidence};
  assert(validSourceRecord(name,record),'Invalid evidence record');
  const local={target,project,caseId,before,...(after?{after}:{}),level};
  return {record,local,name};
}

export function verifySources(root,db,dir,project,proposal){
  const folder=join(dir,'qa','knowledge-evidence');
  const expected=new Set(db.additions.filter(r=>r.evidence.project===digest(project)).map(r=>r.key));
  // An interrupted apply may have written exactly one of the two immutable files.
  if(proposal)expected.delete(proposal.record.key);
  if(existsSync(folder))for(const file of files(folder)){
    const local=json(file);
    if(proposal?.name===basename(file)){
      assert(isDeepStrictEqual(proposal.local,local),'Conflicting local evidence link');
      continue;
    }
    assert(local.project===project,'Foreign source link');
    const {name,record}=prepare(root,dir,{...local,reviewer:'local-check',reviewed:true,samePattern:true});
    assert(name===basename(file) && expected.delete(record.key) &&
      isDeepStrictEqual(db.evidence[record.key],record.evidence),'Broken appended evidence link');
  }
  assert(!expected.size,'Missing appended evidence link');
}

export function addSource(root,db,folder,input,apply,verify){
  const dir=plain(resolve(folder),true);
  const {record,local,name}=prepare(root,dir,input);
  verify(dir,db,root,{record,local,name});
  const {target,key,evidence}=record;
  const p=db.patterns.find(x=>x.id===target);
  assert(p,'Unknown pattern');
  const prior=db.additions.find(r=>r.key===key);
  if(prior)assert(isDeepStrictEqual(prior,record),'Conflicting project evidence');
  const sources=p.sources.map(k=>db.evidence[k]);
  if(!prior)assert(!sources.some(s=>s.project===evidence.project && s.level>=evidence.level),
    'Project already has this grade or higher');
  const projects=new Set([...sources,evidence].filter(s=>s.level==='L3').map(s=>s.project));
  const level=projects.size>=2?'L4':[p.level,evidence.level].sort().at(-1);
  const token=digest(JSON.stringify([root,dir,db.version,record,local,level]));
  const result={target,key,level,independentProjects:projects.size,duplicate:!!prior};
  if(apply===undefined)return {...result,preview:token};
  assert(apply===token,'Repeat the preview against current evidence');
  inspectStore(root,db);
  backup(root);
  const links=join(dir,'qa','knowledge-evidence');
  if(!existsSync(links))mkdirSync(links,{mode:0o700});
  const link=join(plain(links,true),name);
  assert(publish(link,local)||isDeepStrictEqual(json(link),local),'Conflicting local evidence link');
  const file=join(plain(join(root,'patterns'),true),name);
  assert(isDeepStrictEqual(prepare(root,dir,input).record,record) && catalog(root).version===db.version,
    'Source or catalog changed. Recheck both copies.');
  assert(publish(file,record)||isDeepStrictEqual(json(file),record),'Conflicting evidence record');
  const fresh=catalog(root);
  inspectStore(root,fresh);
  verify(dir,fresh,root);
  return {...result,applied:true};
}
