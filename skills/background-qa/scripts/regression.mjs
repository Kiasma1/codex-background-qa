import {coverage, inspect, select} from './coverage.mjs';
import {createHash, randomUUID} from 'node:crypto';
import {writeFileSync} from 'node:fs';

const states=new Set(['pass','fail','blocked','pending']);
const block=reason=>({status:'blocked',reason});
const validText=x=>typeof x==='string'&&!!x.trim();
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
function normalize(a) {
  if(!a||!states.has(a.status)||!validText(a.reason))return block('Missing verdict or reason');
  if(['pass','fail'].includes(a.status)&&!validText(a.evidence))return block('Missing business evidence');
  return {status:a.status,reason:a.reason,evidence:a.evidence};
}
export function combine(id,observations) {
  const attempts=observations.map(normalize);
  const values=new Set(attempts.map(a=>a.status));
  let status='untested';
  if(values.size===1)status=attempts[0].status;
  else if(values.has('pass')&&values.has('fail'))status='flaky';
  else if(values.has('fail'))status='fail';
  else if(values.size)status=values.has('blocked')?'blocked':'pending';
  return {id,status,attempts};
}
// Invocation always comes from a reviewed adapter. Suite data never supplies commands.
export async function runSuite(s,{build,entries,tests,drivers,mode='full',changed=[],repeat=1,contract,autoFallback,why}){
  if(!validText(build)||!Number.isInteger(repeat)||repeat<1||repeat>3)throw Error('Bad build or repeat count');
  const audit=inspect(s,entries,tests),plan=select(s,mode,changed,{autoFallback});
  if(validText(why))plan.why=why;
  const selected=new Set(plan.ids),start=new Date().toISOString();
  const groups=new Map(),samples=new Map(s.cases.map(c=>[c.id,[]]));
  const oracles=Object.fromEntries(s.cases.map(c=>[c.id,hash([c,contract?.(c)])]));
  for(const c of s.cases){
    if(!selected.has(c.id)||c.driver==='manual')continue;
    if(!groups.has(c.driver))groups.set(c.driver,[]);
    groups.get(c.driver).push(c);
  }
  const id=randomUUID();
  for(let index=0;index<repeat;index++)for(const [driver,cases] of groups){
    let results;
    try {
      if(!Object.hasOwn(drivers,driver)||typeof drivers[driver]!=='function')throw Error('Driver unavailable: '+driver);
      results=await drivers[driver](structuredClone(cases),{id,index,build});
      if(!(results instanceof Map)||[...results.keys()].some(key=>!cases.some(c=>c.id===key)))
        throw Error('Unrecognized driver output: '+driver);
    }catch(e){
      results=new Map(cases.map(c=>[c.id,block(String(e.message||e).slice(0,500))]));
    }
    for(const c of cases)samples.get(c.id).push(results.get(c.id)??block('Driver returned no observation'));
  }
  const rows=s.cases.map(c=>({...combine(c.id,samples.get(c.id)),oracle:oracles[c.id],selected:selected.has(c.id)}));
  const run={schema:1,id,project:s.project,build,suiteHash:hash(s),start,end:new Date().toISOString(),audit,plan,rows};
  return {...run,...summarize(s,run)};
}
// A validated manual observation contributes to the same totals, bugs and findings as a driver.
export function summarize(s,{rows,id,build,audit}){
  const byId=new Map(rows.map(r=>[r.id,r]));
  const bugs=s.bugs.map(b=>{
    const states=b.cases.map(c=>byId.get(c).status);
    return {id:b.id,origin:b.origin,proof:b.proof,cases:b.cases,
      status:['fail','flaky','blocked','pending','untested'].find(x=>states.includes(x))??'pass'};
  });
  const automated=s.cases.filter(c=>c.driver!=='manual'&&byId.get(c.id).selected);
  const summary=coverage(s,rows);
  const findings=s.cases.flatMap(c=>{
    const row=byId.get(c.id);
    if(!['fail','flaky'].includes(row.status))return [];
    const linked=s.bugs.filter(b=>b.cases.includes(c.id)).map(b=>b.id);
    return [{caseId:c.id,linked,action:row.status==='flaky'?'investigate':linked.length?'review-recurrence':'triage',
      title:c.title,priority:c.priority,steps:c.steps,expect:c.expect,observed:row.attempts,build,runId:id}];
  });
  return {summary,automated:automated.length,bugs,findings,
    automatedOK:audit.ok&&automated.length>0&&automated.every(c=>byId.get(c.id).status==='pass'),
    complete:audit.ok&&summary.counts.pass===s.cases.length};
}
export function saveRun(path,run){
  writeFileSync(path,JSON.stringify(run,null,2)+'\n',{flag:'wx',mode:0o600});
}
// Compare exact case contracts; a different expectation or a blocked run cannot prove a fix.
export function compare(oldRun,newRun){
  if(!oldRun?.id||!newRun?.id||!validText(oldRun.build)||!validText(newRun.build)||
     !validText(oldRun.project)||oldRun.id===newRun.id||oldRun.project!==newRun.project)
    throw Error('Expected distinct runs of the same project');
  const prior=new Map(oldRun.rows.map(r=>[r.id,r]));
  const now=new Set(newRun.rows.map(r=>r.id));
  const out={regressed:[],redGreen:[],unstable:[],changed:[],missing:[],incomplete:[]};
  const unverified=[oldRun,newRun].some(r=>r.audit?.ok===false||r.artifacts?.ok===false||
    r.artifacts?.after?.length||r.drift?.length);
  for(const row of newRun.rows){
    if(unverified){out.incomplete.push(row.id);continue}
    const a=prior.get(row.id);
    if(!a||!a.oracle||row.oracle!==a.oracle){out.changed.push(row.id);continue}
    const before=combine(a.id,a.attempts).status,after=combine(row.id,row.attempts).status;
    if(before==='flaky'||after==='flaky'||(before!==after&&oldRun.build===newRun.build&&
        [before,after].every(x=>['pass','fail'].includes(x))))out.unstable.push(row.id);
    else if(before==='pass'&&after==='fail')out.regressed.push(row.id);
    else if(before==='fail'&&after==='pass')out.redGreen.push(row.id);
    else if([before,after].some(x=>x!=='pass'&&x!=='fail'))out.incomplete.push(row.id);
  }
  for(const key of prior.keys())if(!now.has(key))out.missing.push(key);
  return out;
}
