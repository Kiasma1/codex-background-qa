// A manifest is data. Never import or run code named by a manifest.
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {augment, registerSuite} from './knowledge.mjs';

const ok=(test,message)=>{if(!test) throw Error(message)};
const text=x=>typeof x==='string' && !!x.trim();
const strings=(a,min=0)=>Array.isArray(a)&&a.length>=min&&a.every(text);
const id=/^[A-Z][A-Z0-9-]{0,94}$/;
const unique=(a,name)=>ok(new Set(a).size===a.length,'Duplicate '+name);
function plain(path,folder=false) {
  const stat=lstatSync(path);
  ok(folder?stat.isDirectory():stat.isFile() && stat.size<=4*1024*1024,'Unexpected file or link: '+path);
  return path;
}
function read(path){return JSON.parse(readFileSync(plain(path),'utf8').replace(/^\uFEFF/,''))}
function group(dir){
  return readdirSync(plain(dir,true)).filter(x=>x.endsWith('.json')).sort().flatMap(x=>{
    const rows=read(join(dir,x));
    ok(Array.isArray(rows),'Expected array: '+x);
    return rows;
  });
}
export function loadSuite(root){
  const base=plain(resolve(root),true);
  return registerSuite(validate({...read(join(base,'features.json')),cases:group(join(base,'cases')),bugs:group(join(base,'bugs'))}));
}
export function validate(s){
  ok(s.schema===1 && text(s.project) && Array.isArray(s.features) && s.features.length &&
    Array.isArray(s.cases) && s.cases.length && Array.isArray(s.bugs),'Invalid or empty QA suite');
  const all=[...s.features,...s.cases,...s.bugs];
  for (const x of all) ok(text(x.id)&&id.test(x.id)&&text(x.title),'Invalid record '+x.id);
  unique(all.map(x=>x.id),'record ID');
  const features=new Set(s.features.map(f=>f.id)), cases=new Set(s.cases.map(c=>c.id));
  for (const f of s.features) {
    ok(strings(f.entries)&&strings(f.sources,1)&&strings(f.related)&&
       f.related.every(r=>features.has(r)&&r!==f.id),'Invalid feature '+f.id);
    unique(f.related,f.id+' relation');
  }
  unique(s.features.flatMap(f=>f.entries),'entry');
  for(const x of [...s.cases,...s.bugs]){
    ok(/^P[0-3]$/.test(x.priority)&&strings(x.steps,1)&&text(x.expect),'Missing priority, steps or oracle: '+x.id);
  }
  for(const c of s.cases) {
    ok(features.has(c.feature)&&text(c.driver)&&/^[a-z][a-z0-9-]*$/.test(c.driver),'Bad case link or driver: '+c.id);
    if(c.driver==='rust'||c.tests!==undefined) {
      ok(strings(c.tests,1),'Missing exact test: '+c.id);
      unique(c.tests,'test in '+c.id);
    }
  }
  for (const b of s.bugs) {
    ok(strings(b.cases,1)&&b.cases.every(x=>cases.has(x))&&text(b.source)&&text(b.observed)
       && ['product','driver','environment','fixture'].includes(b.origin)&&text(b.proof),'Bad bug record: '+b.id);
    unique(b.cases,b.id+' linked case');
  }
  return s;
}
const diff=(xs,ys)=>{const set=new Set(ys);return [...new Set(xs.filter(x=>!set.has(x)))].sort()};
export function inspect(s,observed,tests){
  validate(s);
  ok(strings(observed),'Missing observed entry inventory');
  unique(observed,'observed entry');
  const entries=s.features.flatMap(f=>f.entries);
  const registered=[...new Set(s.cases.flatMap(c=>c.tests??[]))];
  const problems={
    added:diff(observed,entries),missing:diff(entries,observed),
    noCase:diff(s.features.map(f=>f.id),s.cases.map(c=>c.feature)),
    withoutEntry:s.features.filter(f=>!f.entries.length).map(f=>f.id),
  };
  if(tests===undefined && registered.length) problems.missingTests=registered;
  if(tests!==undefined){
    ok(strings(tests),'Invalid observed tests');
    unique(tests,'observed test');
    problems.newTests=diff(tests,registered);
    problems.missingTests=diff(registered,tests);
  }
  return {project:s.project,features:s.features.length,entries:entries.length,cases:s.cases.length,
    bugs:s.bugs.length,testsChecked:tests!==undefined,problems,ok:Object.values(problems).every(a=>!a.length)};
}
function hasAutomation(s,plan){
  const ids=new Set(plan.ids);
  return s.cases.some(c=>ids.has(c.id)&&c.driver!=='manual');
}
export function select(s,mode='full',changed=[],{autoFallback=false}={}){
  const selected=selectOnce(s,mode,changed);
  // Only an unchanged auto run can widen an empty quick plan, before any driver runs.
  if(!autoFallback||mode!=='quick'||changed.length||hasAutomation(s,selected))return selected;
  const standard=selectOnce(s,'standard',changed);
  const next=hasAutomation(s,standard)?standard:selectOnce(s,'full',changed);
  return {...next,mode,fallback:next.effective==='full'?['quick','standard']:['quick']};
}
function selectOnce(s,mode,changed){
  validate(s);
  ok(['quick','standard','full'].includes(mode)&&strings(changed),'Invalid selection');
  const direct=new Set(),unknown=[];
  for(const arg of changed){
    const found=s.features.filter(f=>f.id===arg||f.sources.includes(arg.replaceAll('\\','/'))||f.entries.includes(arg));
    if(!found.length) unknown.push(arg);
    for(const f of found)direct.add(f.id);
  }
  const impact=new Set(direct);
  if(mode==='standard')for(const f of s.features){
    if(direct.has(f.id)) for(const id of f.related)impact.add(id);
    if(f.related.some(x=>direct.has(x)))impact.add(f.id);
  }
  const history=new Set(s.bugs.flatMap(b=>b.cases));
  const full=mode==='full'||unknown.length>0;
  const selected=s.cases.filter(c=>full||c.priority==='P0'||impact.has(c.feature)||
    mode==='standard'&&(history.has(c.id)||(!changed.length&&c.priority==='P1')));
  return augment(s,{mode,effective:full?'full':mode,changed,unknown,impact:[...impact],ids:selected.map(c=>c.id)});
}
export function coverage(s,rows) {
  const counts={pass:0,fail:0,blocked:0,untested:0,flaky:0,pending:0};
  const byId=new Map(rows.map(r=>[r.id,r]));
  ok(byId.size===rows.length&&rows.every(r=>s.cases.some(c=>c.id===r.id)&&Object.hasOwn(counts,r.status)),'Invalid result ID or status');
  const groups=s.features.map(f=>{
    const cases=s.cases.filter(c=>c.feature===f.id);
    const states=cases.map(c=>byId.get(c.id)?.status??'untested');
    for(const status of states)counts[status]++;
    return {id:f.id,total:cases.length,pass:states.filter(x=>x==='pass').length,
      executed:states.filter(x=>['pass','fail','flaky'].includes(x)).length};
  });
  const executed=counts.pass+counts.fail+counts.flaky;
  const percent=(n,d)=>d?Math.round(1000*n/d)/10:null;
  return {total:s.cases.length,counts,executed,executionPct:percent(executed,s.cases.length),
    passPctOfAll:percent(counts.pass,s.cases.length),passPctOfExecuted:percent(counts.pass,executed),groups};
}
