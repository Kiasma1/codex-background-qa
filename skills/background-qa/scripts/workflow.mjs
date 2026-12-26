import {inspectProofs} from './export.mjs';
// The adapter chooses trusted inputs. Neither the suite nor prior evidence can run a command.
import {createHash} from 'node:crypto';
import {existsSync,readFileSync,realpathSync,readdirSync,lstatSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {spawnSync} from 'node:child_process';
import {setTimeout as sleep} from 'node:timers/promises';
import {auditReview} from './evidence.mjs';
import {applyManual} from './manual.mjs';
import {compare,saveRun} from './regression.mjs';
import {dashboard} from './report.mjs';
import {collectAfterSave} from './knowledge.mjs';

export const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
export function scan(root,paths,fast=false){
  const result=new Map();
  function visit(name){
    const path=join(root,name);
    if(!existsSync(path)){result.set(name,'missing');return}
    const stat=lstatSync(path);
    if(stat.isSymbolicLink()||realpathSync(path).toLowerCase()!==resolve(path).toLowerCase())throw Error('Linked QA input: '+name);
    if(stat.isDirectory()){
      for(const leaf of readdirSync(path).sort())visit(name+'/'+leaf);
    }else if(stat.isFile()){
      result.set(name,fast?[stat.size,stat.mtimeMs,stat.ctimeMs]:digest(readFileSync(path)));
    }else throw Error('Unknown file type: '+name);
  }
  for(const path of paths)visit(path);
  return Object.fromEntries(result);
}
export const changes=(a,b)=>[...new Set([...Object.keys(a),...Object.keys(b)])].filter(k=>a[k]!==b[k]).sort();

export function lastRun(folder,project,subject){
  if(!existsSync(folder))return;
  if(realpathSync(folder).toLowerCase()!==resolve(folder).toLowerCase())throw Error('Linked report directory');
  const candidates=[];
  for(const dir of readdirSync(folder,{withFileTypes:true})){
    if(!dir.isDirectory()||!/^(run|auto|release)-[\w-]+$/.test(dir.name))continue;
    const file=join(folder,dir.name,'run.json');
    if(!existsSync(file)||!lstatSync(file).isFile()||lstatSync(file).size>16*1024*1024)continue;
    candidates.push([lstatSync(file).mtimeMs,file]);
  }
  for(const [,file] of candidates.sort((a,b)=>b[0]-a[0])){
    const run=JSON.parse(readFileSync(file,'utf8'));
    if(run.schema===1&&run.project===project&&run.artifacts?.subject===subject)return run;
  }
}
export function trigger(action,prior,inputs,options={}){
  const changed=[...new Set([...(options.changed??[]),...(prior?.inputs?changes(prior.inputs,inputs):[])])];
  if(action==='release')return {mode:'full',changed,why:'交付验收'};
  if(action!=='auto')return {mode:options.mode??'full',changed:options.changed??[],why:'指定范围'};
  if(!prior?.inputs||!prior.automatedOK||prior.gate?.level==='block'||prior.plan?.effective!=='full')
    return {mode:'full',changed,why:'建立或更新全量基线'};
  if(changed.some(f=>f.startsWith('qa/')||f.startsWith('@')||/^(?:.*\/)?tests?[\/.-]/.test(f)))
    return {mode:'full',changed,why:'清单、工具或测试变更'};
  return changed.length?{mode:'standard',changed,why:'按变更与依赖选例'}:
    {mode:'quick',changed,autoFallback:true,why:'输入一致，复查核心路径'};
}

// Session-scoped, no installed hooks. Serialize runs, wait for quiet edits, stop on adapter changes.
export async function watch(readInputs,trusted,{interval=1500,fire,signal}={}){
  const stamp=()=>JSON.stringify(readInputs(true));
  const guard=()=>JSON.stringify(trusted.map(p=>digest(readFileSync(p))));
  const baseline=guard();
  const launch=fire??(()=>{
    const child=spawnSync(process.execPath,[process.argv[1],...process.argv.slice(2).map(x=>x==='watch'?'auto':x)],
      {windowsHide:true,stdio:'inherit'});
    if(child.error||child.signal)throw child.error??Error('QA interrupted');
  });
  let last,seen=stamp();
  while(!signal?.aborted){
    await sleep(interval);
    const next=stamp();
    if(guard()!==baseline)throw Error('Runner or pins changed. Review before restarting watch.');
    if(next===seen&&next!==last){last=seen;await launch()}
    seen=next;
  }
}

export function gate(s,run,acceptance){
  const block=[],review=[],notes=[];
  if(run.project!==s.project||run.suiteHash!==digest(JSON.stringify(s)))block.push('项目或测试清单与执行时不符');
  if(!run.audit.ok||run.artifacts?.ok===false||run.artifacts?.after?.length||run.drift?.length)block.push('构建、入口、测试或运行前后指纹不一致');
  if(run.artifacts?.ok!==true||!Array.isArray(run.artifacts?.after))review.push('请补齐构建及执行后指纹核对记录');
  const cases=new Map(s.cases.map(c=>[c.id,c]));
  const critical=new Set(s.bugs.filter(b=>/^P[01]$/.test(b.priority)).flatMap(b=>b.cases));
  const core=id=>critical.has(id)||/^P[01]$/.test(cases.get(id)?.priority);
  const list=(target,label,ids)=>{if(ids.length)target.push(label+' '+ids.length+' 项（'+ids.slice(0,3).join('、')+(ids.length>3?' 等':'')+'）')};
  const ids=fn=>run.rows.filter(fn).map(r=>r.id);
  list(block,'高风险失败或不稳定',ids(r=>core(r.id)&&['fail','flaky'].includes(r.status)));
  list(block,'核心或关联变更受阻',ids(r=>(r.status==='blocked'||(r.status==='pending'&&!r.manual))&&
    (core(r.id)||run.plan.impact.includes(cases.get(r.id)?.feature))));
  list(review,'高风险未测',ids(r=>core(r.id)&&r.status==='untested'));
  list(block,'回归',run.difference?.regressed??[]);
  list(block,'用例移除待核',run.difference?.missing??[]);
  list(review,'两轮结果不稳定',run.difference?.unstable??[]);
  list(review,'自动化未全部通过',ids(r=>r.selected&&cases.get(r.id)?.driver!=='manual'&&r.status!=='pass'));
  if(run.plan.fallback)notes.push(run.plan.fallback.join('、')+' 未选中自动项，改用 '+run.plan.effective);
  if(!run.automated)review.push(run.plan.effective==='full'?'全清单没有可执行的自动项':'本轮未选中自动项');
  if(run.manualIssues?.length)review.push(...run.manualIssues);
  list(review,'人工证据待核',ids(r=>r.manual&&r.status==='pending'));
  if(!run.complete)review.push('尚有用例未通过或未执行');
  for(const gap of run.proofs?.gaps??[])review.push(gap.caseId+' 第 '+(gap.attemptIndex+1)+' 次 · '+gap.reason);
  const independent=auditReview(s,run,acceptance);
  for(const item of independent.items) {
    if(item.level!=='pass')(item.level==='block'?block:review).push(item.id+' · '+item.reason+'。'+item.fix);
  }
  if(run.plan.effective!=='full')review.push('本轮按范围选例，交付前需全量执行');
  if(run.difference?.changed.length)notes.push('新增或断言变化 '+run.difference.changed.length+' 项，单独复核');
  return {level:block.length?'block':review.length?'review':'pass',block,review,notes,independent};
}
export function finish({suite,run,out,prior,inputs,after,action,why,review,acceptance,manual,proofs}){
  if(manual!==undefined)applyManual(suite,run,manual);
  if(proofs)run.proofs=inspectProofs(out,suite,run,proofs);
  run.inputs=inputs;
  run.trigger={action,why:why??run.plan.why};
  run.drift=changes(inputs,after);
  if(run.drift.length)run.automatedOK=run.complete=false;
  if(prior){
    run.difference=compare(prior,run);
    run.previous={id:prior.id,build:prior.build,start:prior.start,counts:prior.summary.counts};
  }
  if(review!==undefined)run.review=review;
  run.gate=gate(suite,run,acceptance);
  // A different project/round must not seed this project's knowledge candidates.
  if(!run.gate.independent.bound)delete run.review;
  saveRun(join(out,'run.json'),run);
  const knowledge=collectAfterSave(run);
  if(!knowledge.ok)console.error('QA knowledge incomplete: '+knowledge.retrieval+' / '+knowledge.collection);
  try{saveRun(join(out,'knowledge-summary.json'),knowledge);}
  catch{console.error('QA knowledge summary unavailable. Audit the saved run.json.');}
  writeFileSync(join(out,'index.html'),dashboard([{suite,run,knowledge}]),{flag:'wx',mode:0o600});
  return exitCode(action,run);
}
export function exitCode(action,run){
  if(!run.automatedOK)return run.rows.some(r=>!r.manual&&['fail','flaky'].includes(r.status))?1:2;
  if(run.gate.level==='block'||(action==='release'&&run.gate.level!=='pass'))return 2;
  return 0;
}
