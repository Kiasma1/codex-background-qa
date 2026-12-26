// A local lifecycle for explorations without a project-specific runner.
// Only hashes, catalog IDs and verdicts persist. Project data never names code.
import {validSkipped} from './adoption.mjs';
import {homedir} from 'node:os';
import {join,resolve} from 'node:path';
import {existsSync,readFileSync,readdirSync,realpathSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {assert,catalog,digest,ingest,json,plain,publish,recommend,usageAudit} from './knowledge.mjs';

const home=join(homedir(),'.background-qa');
const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const valid=x=>typeof x==='string'&&x.trim().length>0;
const key=(id,kind)=>{
  assert(uuid.test(id),'Invalid session ID');
  return join(plain(home,true),'qa-'+id+'.'+kind);
};
function identity(dir) {
  const qa=join(dir,'qa');
  if(existsSync(qa))plain(qa,true);
  const info=join(qa,'features.json');
  if(!existsSync(info))return {project:'unregistered-'+digest(dir),features:[],cases:[]};
  const s=json(info);
  assert(valid(s.project)&&Array.isArray(s.features),'Invalid QA project');
  const cases=join(qa,'cases');
  s.cases=existsSync(cases)?readdirSync(plain(cases,true)).filter(x=>x.endsWith('.json')).sort().flatMap(x=>json(join(cases,x))):[];
  return s;
}
function discovery(folder) {
  const dir=realpathSync(plain(resolve(folder),true));
  const suite=identity(dir);
  if(!suite.features.length){
    const readme=join(dir,'README.md');
    const headers=existsSync(readme)?readFileSync(plain(readme),'utf8').split(/\r?\n/).filter(l=>/^#{1,5} /.test(l)).slice(0,100):[];
    const names=[];
    // Treat names as weak hints only. Do not descend into dependencies or user data.
    for(const name of ['.','src','ui','lib','app','tests']){
      const sub=join(dir,name);
      if(!existsSync(sub))continue;
      try{
        for(const entry of readdirSync(plain(sub,true),{withFileTypes:true}).slice(0,300)){
          if(!entry.isSymbolicLink()&&!entry.name.startsWith('.')&&
            (entry.isDirectory()||/\.(?:js|mjs|jsx|tsx?|py|rs|dart|go|kt|java|swift|cs|cpp|html)$/i.test(entry.name)))
            names.push(entry.name.replace(/([a-z])([A-Z])/g,'$1 $2'));
        }
      }catch{/* An inaccessible optional directory contributes no signals. */}
    }
    suite.features=[{id:'PROJECT',title:[...headers,...names].join(' ')}];
  }
  return suite;
}
function lookup(suite,db,opts){
  const changed=opts.changed??[],effective=opts.mode??'standard';
  assert(['quick','standard','full'].includes(effective),'Bad mode');
  const impact=suite.features.filter(f=>changed.some(x=>x===f.id||f.sources?.includes(x)||f.entries?.includes(x))).map(f=>f.id);
  const split=x=>x?x.split(',').map(t=>t.trim()).filter(Boolean):[];
  return recommend(db,suite,{effective,changed,impact,ids:[]},{tags:split(opts.tags),exclude:split(opts.exclude),drivers:opts.drivers});
}
export const projection=(folder,db,opts)=>lookup(discovery(folder),db,opts);

function start(folder,opts,root){
  assert(valid(opts.build),'Supply --build for this QA session');
  const suite=discovery(folder);
  let knowledge={unavailable:true},db;
  try{if(root)db=catalog(root);}catch{/* preserve a visible retrieval gap */}
  if(db)knowledge=lookup(suite,db,opts);
  const session=randomUUID();
  const outstanding=lifecycle('pending',null,null,{},root).sessions.filter(x=>
    json(key(x.session,'start')).project==='private:'+digest(suite.project));
  const plan=knowledge.unavailable?knowledge:{...knowledge,items:knowledge.items.map(x=>({
    id:x.id,linked:x.cases.length>0,why:{local:x.why.local}
  }))};
  const start={session,project:'private:'+digest(suite.project),build:digest(opts.build),plan};
  assert(publish(key(session,'start'),start),'Session already exists');
  return {session,retrieval:db?'ok':'unavailable',outstanding,knowledge};
}
function normalize(start,input){
  assert(valid(input.build)&&digest(input.build)===start.build,'Build does not match the session');
  assert(Array.isArray(input.checks)&&input.checks.length>0,'Supply at least one check');
  const allowed=new Set(start.plan.items?.map(x=>x.id));
  const seen=new Set(),findings=[];
  const rows=input.checks.map(x=>{
    assert(valid(x.id)&&!seen.has(x.id),'Empty or duplicate check ID');
    seen.add(x.id);
    assert(['pass','fail','blocked','flaky','untested'].includes(x.status),'Invalid status');
    assert(valid(x.expect)&&valid(x.evidence),'Expected outcome and local evidence required');
    assert(!x.pattern||allowed.has(x.pattern),'Pattern was not retrieved');
    assert(!x.priority||/^P[0-3]$/.test(x.priority),'Invalid priority');
    const id=digest(x.id);
    if(['fail','flaky'].includes(x.status))findings.push({caseId:id,priority:x.priority||'P2'});
    return {id,status:x.status,pattern:x.pattern||null,oracle:digest(x.expect),evidenceHash:digest(x.evidence)};
  });
  // Validate before publishing the immutable receipt, including when the store is offline.
  const attempted=rows.filter(x=>['pass','fail','flaky'].includes(x.status)).map(x=>x.pattern);
  assert(validSkipped(input.skipped,[...allowed],attempted),'Invalid skipped pattern, reason or adoption');
  const run={schema:1,scope:'exploration',project:start.project,id:start.session,build:start.build,reviewed:input.reviewed===true,
    plan:{knowledge:start.plan},rows,findings};
  if(input.skipped!==undefined)run.skipped=input.skipped;
  return run;
}
function seal(session,root,file){
  const begin=json(key(session,'start'));
  assert(begin.session===session,'Session mismatch');
  const local=key(session,'receipt');
  if(file){
    const run=normalize(begin,file==='-'?JSON.parse(readFileSync(0,'utf8').replace(/^\uFEFF/,'')):json(file));
    if(!publish(local,run))assert(JSON.stringify(json(local))===JSON.stringify(run),'Immutable session already closed with different observations');
  }
  const run=json(local);
  assert(run.id===session&&run.build===begin.build&&run.project===begin.project&&
    JSON.stringify(begin.plan)===JSON.stringify(run.plan.knowledge),'Receipt does not match session');
  assert(root,'Knowledge unavailable. Receipt retained. Retry this session after recovery.');
  const result=ingest(root,run);
  const summary={session,...usageAudit(root,run),added:result.added,duplicate:result.duplicate,backup:result.backup};
  if(summary.collection==='recorded')publish(key(session,'closed'),{receipt:result.key,ok:summary.ok});
  return summary;
}
export function lifecycle(cmd,arg,other,opts,root){
  if(cmd==='begin'){
    if(!root && !existsSync(join(home,'knowledge.json')))
      return {retrieval:'unavailable',reason:'No local knowledge store configured. Continue product checks without a knowledge session.'};
    return start(arg,opts,root);
  }
  if(cmd==='finish'){assert(other,'Provide observations JSON or - for stdin');return seal(arg,root,other);}
  if(cmd==='retry')return seal(arg,root);
  if(cmd==='pending'){
    const sessions=[];
    if(!existsSync(home))return {sessions};
    for(const f of readdirSync(plain(home,true))){
      if(!f.startsWith('qa-')||!f.endsWith('.start'))continue;
      const session=f.slice(3,-6);
      if(!uuid.test(session))continue;
      const path=key(session,'closed');
      if(!existsSync(path))sessions.push({session,state:existsSync(key(session,'receipt'))?'retry':'unfinished'});
      else if(!json(path).ok)sessions.push({session,state:'retrieval-gap'});
    }
    return {sessions};
  }
  assert(cmd==='audit'&&valid(arg),'Provide a regression run or exploration session ID');
  if(!uuid.test(arg))return usageAudit(root,json(arg));
  if(!existsSync(key(arg,'receipt')))return {ok:false,session:arg,state:'unfinished'};
  return {session:arg,...usageAudit(root,json(key(arg,'receipt')))};
}
