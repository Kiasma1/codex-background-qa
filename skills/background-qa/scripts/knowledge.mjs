import {validSourceRecord} from './source-record.mjs';
// Local data only. Never load commands, modules or file names from suite metadata.
import {adoptionStats,stability,validSkipped} from './adoption.mjs';
import {createHash, randomUUID} from 'node:crypto';
import {existsSync, readFileSync, readdirSync, lstatSync, writeFileSync, linkSync, unlinkSync} from 'node:fs';
import {homedir} from 'node:os';
import {isAbsolute, join, resolve, basename,relative,sep} from 'node:path';
import {bindRepository,reconcile,saveState,retryGitHub} from './knowledge-backup.mjs';

export const digest = value => createHash('sha256').update(value).digest('hex');
export const assert = (ok, reason) => { if (!ok) throw Error(reason); };
export const plain = (p, directory = false) => {
  const stat = lstatSync(p);
  assert(!stat.isSymbolicLink() && (directory ? stat.isDirectory() : stat.isFile() && stat.size <= 32*1024*1024), 'Unexpected path or size');
  return p;
};
export const json = p => JSON.parse(readFileSync(plain(p),'utf8').replace(/^\uFEFF/,''));
export const files = dir => readdirSync(plain(dir,true)).filter(x=>x.endsWith('.json')).sort().map(x=>join(dir,x));
const hash = x => typeof x==='string' && /^[a-f0-9]{64}$/.test(x);
const cid = x => typeof x==='string' && /^C-[a-f0-9]{24}$/.test(x);
const priority = x => typeof x==='string' && /^P[0-3]$/.test(x);
const text = x => typeof x==='string' && !!x.trim() && x.length<=350 &&
  !/(?:https?:|[a-z]:[\\/]|\\\\|[\/](?:users|home|tmp)[\/]|bearer\s|[\w.-]+@[\w.-]+\.|(?:cookie|token|secret|password|key)\s*[:=]|[\r\n<>])/i.test(x);
const label = x => typeof x==='string' && /^[A-Z][A-Z0-9-]{0,94}$/.test(x);
const unique = a => Array.isArray(a) && a.length===new Set(a).size;
const rootConfig = join(homedir(),'.background-qa','knowledge.json');
export function configured() {
  if(!existsSync(rootConfig)) return null;
  const {schema,root}=json(rootConfig);
  assert(schema===1 && typeof root==='string' && isAbsolute(root) && !/^[\\/]{2}/.test(root),'Local knowledge directory required');
  return plain(root,true);
}
// A hard link publishes a complete immutable JSON file with exclusive-create semantics.
export function publish(p,obj) {
  const tmp=p+'.'+randomUUID()+'.tmp';
  writeFileSync(tmp,JSON.stringify(obj,null,2)+'\n',{flag:'wx',mode:0o600});
  try { linkSync(tmp,p); return true; }
  catch(e) { if(e.code==='EEXIST') return false; throw e; }
  finally { unlinkSync(tmp); }
}
export const folders=['schemas','patterns','candidates','evidence','usage','fixtures'];
function snapshot(root){
  const content=[];
  for(const sub of folders)for(const file of files(join(root,sub)))content.push([relative(root,file).split(sep).join('/'),json(file)]);
  const receipt=digest(JSON.stringify(content)), path=join(plain(join(root,'archive'),true),receipt+'.json');
  return {receipt,content,path};
}
export function backup(root,data=snapshot(root)){
  const {receipt,content,path}=data;
  const created=publish(path,{receipt,content});
  const verify=json(path);
  assert(verify.receipt===receipt && digest(JSON.stringify(verify.content))===receipt,'Damaged snapshot');
  return {created,path,receipt};
}

const runtime=join(homedir(),'.background-qa');
const settings=join(runtime,'knowledge-backup.json');
const ack=join(runtime,'knowledge-backup-state.json');
export function configureBackup(repository){
  if(repository===false){
    if(existsSync(settings))saveState(settings,{schema:1,enabled:false});
    return {status:'disabled'};
  }
  const root=configured();
  assert(root,'Initialize a local knowledge store first');
  assert(typeof repository==='string'&&repository,'Specify OWNER/REPO');
  const old=existsSync(settings)?json(settings):null;
  if(old?.enabled)assert(old.root===root && old.repository.toLowerCase()===repository.toLowerCase(),
    'Disable the current backup before changing its destination');
  inspectStore(root);
  const config={schema:1,root,enabled:true,...bindRepository(repository,old?.enabled?old:null)};
  const result=syncKnowledge(root,'enable',config);
  if(['synced','unchanged'].includes(result.status))saveState(settings,config);
  return {...result,repository:config.repository};
}
export function syncKnowledge(root,mode='auto',binding){
  if(!binding&&!existsSync(settings))return {status:'disabled'};
  let receipt;
  try{
    const config=binding??json(settings);
    if(config.enabled===false)return {status:'disabled'};
    if(root!==configured())return {status:'out-of-scope'};
    assert(root===config.root,'invalid-configuration');
    assert(config.schema===1 && config.enabled===true && /^[\w.-]+\/[\w.-]+$/.test(config.repository)
      && /^[\w-]+$/.test(config.repositoryId),'invalid-configuration');
    const data=snapshot(root);
    receipt=data.receipt;
    const key=digest(JSON.stringify([root,config.repository,config.repositoryId,receipt]));
    if(['auto','status'].includes(mode)&&existsSync(ack)){
      const last=json(ack);
      if(last.key===key && /^[0-9a-f]{40}$/.test(last.commit))
        return {status:'unchanged',receipt,commit:last.commit};
    }
    if(mode==='status')return {status:'pending',receipt};
    inspectStore(root);
    assert(snapshot(root).receipt===receipt,'store-changed');
    backup(root,data);
    const previous=id=>{
      const path=join(root,'archive',id+'.json');
      assert(existsSync(path),'remote-conflict');
      const prev=json(path);
      assert(prev.receipt===id && digest(JSON.stringify(prev.content))===id,'remote-conflict');
      return {receipt:id,content:prev.content};
    };
    const result=retryGitHub(retries=>{
      if(retries){
        assert(root===configured() && (binding||JSON.stringify(json(settings))===JSON.stringify(config)),'invalid-configuration');
        assert(snapshot(root).receipt===receipt,'store-changed');
      }
      return reconcile(config,{receipt,content:data.content},previous,undefined,mode==='enable');
    });
    saveState(ack,{schema:1,key,receipt,commit:result.commit});
    return {...result,receipt};
  }catch(e){
    const reason=['repository-blocked','remote-conflict','unsafe-data','verify-failed','github-unavailable',
      'invalid-configuration','store-changed'].includes(e.message)?e.message:'local-check-failed';
    console.error('Private QA backup pending ('+reason+'). '+(mode==='enable'?'Check the destination and retry backup-enable.':'Run knowledge-cli.mjs sync to retry.'));
    return {status:'pending',reason,receipt,retries:e.retries??0};
  }
}

function validatePattern(p,evidence,tax,schema) {
  assert(schema.required.length===Object.keys(p).length && schema.required.every(k=>Object.hasOwn(p,k)),'Pattern fields');
  assert(/^K-[A-Z0-9-]{3,60}$/.test(p.id) && priority(p.priority) && tax.categories.includes(p.category),'Pattern classification');
  assert(['product','engineering','driver'].includes(p.origin) && ['L1','L2','L3','L4'].includes(p.level),'Pattern grade');
  assert([p.title,p.test,p.expect,p.scope].every(text),'Unsafe or empty pattern text');
  assert(unique(p.tags) && p.tags.length && p.tags.every(x=>Object.hasOwn(tax.signals,x)),'Unknown tag');
  assert(unique(p.sources) && p.sources.length && p.sources.every(key=>hash(key)&&Object.hasOwn(evidence,key)),'Missing evidence');
  const sources=p.sources.map(key=>evidence[key]);
  for(const s of sources) {
    assert(hash(s.project)&&hash(s.ref)&&unique(s.assets)&&s.assets.length&&s.assets.every(hash),'Evidence digest');
    assert(unique(s.cases)&&s.cases.every(label)&&unique(s.verifiedCases)&&s.verifiedCases.every(v=>s.cases.includes(v)),'Local case reference');
    assert(['L1','L2','L3'].includes(s.level),'Invalid source grade');
  }
  const independent=new Set(sources.filter(s=>s.level==='L3').map(s=>s.project));
  assert(p.level==='L4'?independent.size>=2:sources.some(s=>s.level===p.level),'Insufficient proof for grade');
}
export function catalog(root) {
  const tax=json(join(root,'schemas','taxonomy.json'));
  const schema=json(join(root,'schemas','pattern.schema.json'));
  assert(tax.schema===1 && unique(tax.categories) && tax.categories.length===16 && schema.additionalProperties===false,'Invalid taxonomy or schema');
  const evidence=json(join(root,'evidence','history.json'));
  const patterns=json(join(root,'patterns','history.json'));
  const reviews=new Map(),additions=[];
  for(const file of files(join(root,'patterns'))) {
    if(basename(file)==='history.json') continue;
    const r=json(file);
    if(basename(file).startsWith('E-')){
      assert(validSourceRecord(basename(file),r),'Invalid evidence addition');
      additions.push(r);
      continue;
    }
    assert(cid(r.candidate)&&basename(file)===r.candidate+'.json' && ['dismiss','link','promote'].includes(r.action),'Invalid review');
    assert(existsSync(join(root,'candidates',r.candidate+'.json')),'Review missing candidate');
    reviews.set(r.candidate,r);
    if(r.action==='promote'){
      assert(hash(r.key)&&!Object.hasOwn(evidence,r.key),'Duplicate evidence');
      evidence[r.key]=r.evidence;
      patterns.push(r.pattern);
    }
  }
  assert(Array.isArray(patterns) && (patterns.length || !Object.keys(evidence).length) && unique(patterns.map(p=>p.id)),'Duplicate or missing pattern');
  for(const p of patterns) validatePattern(p,evidence,tax,schema);
  // Validate the original grades before applying any additional reviewed evidence.
  const receipts=new Map();
  if(additions.length)for(const file of files(join(root,'usage'))){
    const u=json(file);
    assert(!receipts.has(u.receipt),'Duplicate source receipt');
    receipts.set(u.receipt,u);
  }
  for(const {target,key,evidence:source} of additions){
    const runs=source.assets.map(k=>receipts.get(k));
    assert(runs.every(u=>u?.project===source.project && u.stable===true && u.stale===false && hash(u.build)) &&
      runs[0].hits.includes(target) && new Set(runs.map(u=>u.build)).size===runs.length,
      'Missing or invalid source receipts');
    const p=patterns.find(x=>x.id===target);
    assert(p && !Object.hasOwn(evidence,key),'Unknown pattern or duplicate evidence');
    assert(!p.sources.some(k=>evidence[k].project===source.project && evidence[k].level===source.level),
      'Duplicate project grade');
    evidence[key]=source;
    p.sources.push(key);
    const projects=new Set(p.sources.filter(k=>evidence[k].level==='L3').map(k=>evidence[k].project));
    if(projects.size>=2)p.level='L4';
    else if(p.level<source.level)p.level=source.level;
    validatePattern(p,evidence,tax,schema);
  }
  assert(unique(patterns.map(p=>digest(p.test+'|'+p.expect))),'Duplicate scenario');
  for(const r of reviews.values()) if(r.action==='link')assert(patterns.some(p=>p.id===r.target),'Invalid review target');
  const profiles=json(join(root,'schemas','profiles.json'));
  for(const [key,profile] of Object.entries(profiles)){
    assert(hash(key),'Invalid project digest');
    for(const [id,a] of Object.entries(profile.adapt??{})){
      assert(patterns.some(p=>p.id===id)&&label(a.feature)&&[a.test,a.expect].every(text),'Invalid adaptation');
      if(a.binding)assert(label(a.binding.caseId)&&text(a.binding.testName),'Invalid project binding');
    }
  }
  return {patterns,evidence,tax,profiles,reviews,additions,version:digest(JSON.stringify([patterns,evidence,tax,profiles]))};
}
const fold = s => s.toLowerCase().replace(/[_-]/g,' ');
function tagsFor(signals,data) {
  const body=fold(data);
  return Object.keys(signals).filter(t=>signals[t].split('|').some(k=>{
    const key=fold(k);
    return /^[a-z0-9 ]+$/.test(key) ? (' '+body.replace(/[^a-z0-9 ]/g,' ')+' ').includes(' '+key+' ') : body.includes(key);
  }));
}
export function recommend(db,s,plan,{tags=[],exclude=[],drivers=false}={}) {
  const {patterns,evidence,tax,version,profiles}=db;
  const profile=profiles[digest(s.project)]??{};
  tags=[...new Set([...tags,...(profile.tags??[])])];
  exclude=[...new Set([...exclude,...(profile.exclude??[])])];
  assert([...tags,...exclude].every(t=>Object.hasOwn(tax.signals,t)),'Unknown feature tag');
  const all=new Set(tags), changed=new Set(), byFeature=new Map();
  for(const f of s.features){
    const found=tagsFor(tax.signals,[f.id,f.title,...(f.entries??[])].join(' '));
    byFeature.set(f.id,found);
    const direct=plan.impact?.includes(f.id)||plan.changed?.includes(f.id);
    for(const t of found){all.add(t);if(direct)changed.add(t);}
  }
  for(const t of tagsFor(tax.signals,(plan.changed??[]).join(' '))){changed.add(t);all.add(t);}
  for(const t of exclude){all.delete(t);changed.delete(t);}
  const project=digest(s.project), ids=new Set(s.cases.map(c=>c.id)), selected=new Set(plan.ids);
  const hits=[];
  for(const p of patterns) {
    const sources=p.sources.map(x=>evidence[x]), local=sources.filter(x=>x.project===project);
    const cases=[...new Set(local.flatMap(x=>x.cases).filter(x=>ids.has(x)))];
    const same=local.length>0;
    const matched=p.tags.filter(t=>all.has(t));
    if(!same && p.tags.some(t=>exclude.includes(t)))continue;
    if(p.origin==='driver' && !(drivers||same||all.has('driver')))continue;
    if(p.origin==='engineering' && !same && !all.has('build') && !all.has('pack') && !all.has('jobs'))continue;
    if(!same && matched.length!==p.tags.length)continue;
    const adaptation=profile.adapt?.[p.id];
    const binding=adaptation?.binding;
    if(binding && !cases.includes(binding.caseId) && byFeature.has(adaptation.feature) &&
      s.cases.some(c=>c.feature===adaptation.feature && c.id===binding.caseId && c.tests?.includes(binding.testName)))
      cases.push(binding.caseId);
    const affected=(adaptation?plan.impact?.includes(adaptation.feature):p.tags.some(t=>changed.has(t))) ||
      s.cases.some(c=>cases.includes(c.id)&&plan.impact?.includes(c.feature));
    const mandatory=p.priority==='P0';
    if(!mandatory && plan.effective==='quick' && !affected && !cases.some(x=>selected.has(x)))continue;
    const components=[same?35:Math.round(35*matched.length/p.tags.length),[25,18,10,4][+p.priority[1]],affected?20:0,[0,3,6,9,10][+p.level[1]],same?0:10];
    const score=components.reduce((a,b)=>a+b,0);
    const hit={id:p.id,priority:p.priority,origin:p.origin,level:p.level,title:p.title,score,components,
      why:{local:same,tags:matched,affected},cases,mandatory,
      selected:cases.filter(x=>selected.has(x)),status:cases.length?'linked':'suggested'};
    if(!cases.length || !same || !s.bugs?.some(b=>b.cases.some(c=>cases.includes(c)))){
      hit.feature=[...byFeature].map(([id,ts])=>[id,matched.filter(t=>ts.includes(t)).length]).filter(x=>x[1]).sort((a,b)=>b[1]-a[1])[0]?.[0]??null;
      hit.test=p.test;hit.expect=p.expect;
      if(adaptation&&byFeature.has(adaptation.feature)){
        hit.feature=adaptation.feature;hit.test=adaptation.test;hit.expect=adaptation.expect;
      }
    }
    hits.push(hit);
  }
  hits.sort((a,b)=>Number(b.mandatory)-Number(a.mandatory)||b.score-a.score||a.id.localeCompare(b.id));
  let left=({quick:3,standard:10,full:Infinity})[plan.effective]??10;
  const items=hits.filter(h=>h.mandatory||h.cases.length||left-- > 0);
  return {schema:1,version,total:patterns.length,eligible:hits.length,deferred:hits.length-items.length,items};
}
const registered=new Map();
export function registerSuite(s) {
  registered.set(s.project,new Set(s.cases.map(c=>c.id)));
  return s;
}
export function augment(s,plan) {
  const ids=registered.get(s.project);
  if(!ids||!s.cases.some(c=>ids.has(c.id)))return plan;
  try{
    const root=configured();
    assert(root,'Missing QA knowledge configuration');
    const kb=recommend(catalog(root),s,plan);
    // Add only reviewed, already registered local case IDs. Manual checks stay manual.
    const include=new Set(plan.ids);
    for(const h of kb.items)if(h.mandatory||h.why.affected||plan.effective==='full')
      for(const id of h.cases)include.add(id);
    for(const h of kb.items) h.selected=h.cases.filter(id=>include.has(id));
    return {...plan,ids:[...include],knowledge:kb};
  }catch(e){
    console.error('QA knowledge unavailable. Original selection retained.',e.code??'Invalid catalog');
    return {...plan,knowledge:{unavailable:true}};
  }
}
export function projectKey(name){
  return /^private:[a-f0-9]{64}$/.test(name)?name.slice(8):digest(name);
}
function clean(run){
  if(run.scope==='exploration')return run.rows.length>0&&run.rows.every(r=>hash(r.evidenceHash)&&hash(r.oracle))&&run.reviewed===true;
  return run.audit?.ok===true && run.artifacts?.ok===true && Array.isArray(run.artifacts.after) &&
    !run.artifacts.after.length && Array.isArray(run.drift) && !run.drift.length;
}
export function ingest(root,run,db=catalog(root)) {
  assert(run.schema===1 && typeof run.project==='string' && run.project.trim() && typeof run.id==='string' && run.id.trim() &&
    typeof run.build==='string' && run.build.trim() && Array.isArray(run.rows) && unique(run.rows.map(r=>r.id)),'Invalid QA run');
  const project=projectKey(run.project), key=digest(project+'|'+run.id), file=join(root,'usage',key+'.json');
  const plan=run.plan?.knowledge;
  const receipt=digest(JSON.stringify(run));
  // A retry replays the original receipt even after bindings or evidence have changed.
  if(existsSync(file)){
    const prior=json(file);
    assert(prior.receipt===receipt,'Run ID collision');
    return {duplicate:true,key,added:0,candidates:prior.candidates.length,backup:syncKnowledge(root)};
  }
  const stale=!!plan && (plan.version!==db.version || !Array.isArray(plan.items));
  const stable=clean(run)&&!stale, known=new Set(db.patterns.map(p=>p.id));
  const rows=new Map(run.rows.map(r=>[r.id,r]));
  const items=run.plan?.knowledge?.items??[];
  const hits=[...new Set(items.map(h=>h.id).filter(id=>known.has(id)))].sort();
  const executed=row=>['pass','fail','flaky'].includes(row?.status);
  function bound(id){
    const caseId=db.profiles[project]?.adapt?.[id]?.binding?.caseId;
    if(caseId&&items.some(x=>x.id===id&&x.cases?.includes(caseId)))return caseId;
  }
  const attempted=hits.filter(id=>executed(rows.get(bound(id)))||db.patterns.find(p=>p.id===id).sources.some(k=>{
    const e=db.evidence[k];
    return e.project===project && e.cases.some(c=>executed(rows.get(c)));
  })||run.rows.some(r=>r.pattern===id&&hash(r.evidenceHash)&&executed(r)));
  const foreignAttempted=attempted.filter(id=>db.patterns.find(p=>p.id===id).sources.every(k=>db.evidence[k].project!==project));
  // An offline exploration may resume after a catalog change. Only retain skipped
  // reasons for IDs still in the catalog, without accepting invented IDs.
  const retrieved=stale&&run.scope==='exploration'?items.map(x=>x.id):hits;
  assert(validSkipped(run.skipped,retrieved,attempted),'Invalid skipped pattern, reason or adoption');
  const entries=new Map(),candidates=[];
  function add(ref,oracle,signal,pri,related) {
    assert(typeof ref==='string' && ref.trim(),'Missing finding ID');
    const id='C-'+digest([project,ref,oracle].join('|')).slice(0,24);
    entries.set(id,{id,project,ref:digest(ref),oracle,level:'L0',priority:priority(pri)?pri:'P2'});
    candidates.push({id,signal,related});
  }
  for(const r of run.rows) {
    if(!['fail','flaky'].includes(r.status))continue;
    const f=run.findings?.find(x=>x.caseId===r.id);
    const related=db.patterns.filter(p=>p.sources.some(k=>{
      const e=db.evidence[k];return e.project===project&&e.cases.includes(r.id);
    })).map(p=>p.id);
    if(hits.includes(r.pattern)&&!related.includes(r.pattern))related.push(r.pattern);
    for(const hit of hits)if(bound(hit)===r.id&&!related.includes(hit))related.push(hit);
    const kind=!stable?'unverified':r.status==='flaky'?'flaky':related.length?'review-recurrence':'triage';
    add(r.id,hash(r.oracle)?r.oracle:digest(JSON.stringify([f?.steps,f?.expect])),kind,f?.priority,related);
  }
  if(run.review?.build===run.build)for(const f of run.review.findings??[]){
    if(typeof f.id==='string'&&f.id.trim())add(f.id,digest('independent'),'independent',f.priority,[]);
  }
  const event={schema:1,key,project,build:digest(run.build),stable,stale,hits,attempted,foreignAttempted,candidates,
    receipt};
  if(run.skipped!==undefined)event.skipped=run.skipped.filter(x=>known.has(x.pattern));
  let added=0;
  for(const c of entries.values())if(publish(join(root,'candidates',c.id+'.json'),c))added++;
  const fresh=publish(file,event);
  if(!fresh)assert(json(file).receipt===event.receipt,'Conflicting event');
  return {duplicate:!fresh,key,added,candidates:candidates.length,backup:syncKnowledge(root)};
}
// A receipt is separate from the immutable product result. A missing plan
// cannot be repaired by silently pretending to have retrieved it after QA.
export function usageAudit(root,run) {
  const plan=run.plan?.knowledge;
  const result={schema:1,retrieval:'missing',collection:'missing',ok:false};
  if(plan?.unavailable)result.retrieval='unavailable';
  if(hash(plan?.version)&&Array.isArray(plan.items)){
    result.retrieval='ok';
    result.version=plan.version;
    result.total=plan.total??null;
    result.matches=plan.items.length;
    result.linked=plan.items.filter(x=>x.linked||x.cases?.length).length;
    result.suggested=result.matches-result.linked;
    result.foreign=plan.items.filter(x=>x.why?.local===false).length;
    result.deferred=plan.deferred??0;
  }
  if(!root)return result;
  const project=projectKey(run.project),key=digest(project+'|'+run.id);
  const path=join(plain(join(root,'usage'),true),key+'.json');
  if(!existsSync(path))return result;
  const event=json(path);
  assert(event.key===key && event.project===project && event.receipt===digest(JSON.stringify(run)),'Run receipt mismatch');
  for(const x of event.candidates) {
    assert(cid(x.id),'Invalid candidate ID');
    const c=json(join(plain(join(root,'candidates'),true),x.id+'.json'));
    assert(c.id===x.id && c.project===project,'Candidate receipt mismatch');
  }
  if(result.retrieval==='ok' && (event.stale || plan.items.length!==event.hits.length ||
      !plan.items.every(x=>event.hits.includes(x.id))))result.retrieval='stale';
  assert(validSkipped(event.skipped,event.hits,event.attempted),'Invalid skipped usage');
  const state=stability(event);
  const attempted=event.attempted.length;
  return {...result,key,collection:'recorded',ok:result.retrieval==='ok',stable:event.stable??null,stale:event.stale??null,
    attempted,foreignAttempted:event.foreignAttempted?.length??null,
    stableAttempted:state==='unknown'?null:state==='stable'?attempted:0,
    skipped:event.skipped??null,unknownSkipped:event.hits.length-attempted-(event.skipped?.length??0),
    signals:event.candidates.length,submitted:new Set(event.candidates.map(x=>x.id)).size};
}
export function collectAfterSave(run){
  let root;
  try{
    const plan=run.plan?.knowledge;
    if(!plan||plan.unavailable)return usageAudit(null,run);
    root=configured();
    assert(root,'Missing configuration');
    const res=ingest(root,run);
    const report={...usageAudit(root,run),added:res.added,backup:res.backup};
    console.error('QA knowledge: '+report.retrieval+' / '+report.collection+', '+res.added+' new candidates.');
    return report;
  }catch(e){
    console.error('QA knowledge collection incomplete. Replay saved run.json with knowledge-cli.mjs ingest.',e.code??'Check catalog');
    return {...usageAudit(null,run),collection:'failed'};
  }
}
export function inspectStore(root,db=catalog(root)) {
  const candidates=new Map(),usage=[],known=new Set(db.patterns.map(p=>p.id));
  for(const file of files(join(root,'candidates'))){
    const c=json(file);
    assert(cid(c.id)&&basename(file)===c.id+'.json'&&hash(c.project)&&hash(c.ref)&&priority(c.priority)&&c.level==='L0','Candidate data');
    assert(c.assets ? c.assets.every(hash)&&text(c.title) : hash(c.oracle),'Candidate receipt');
    candidates.set(c.id,c);
  }
  for(const file of files(join(root,'usage'))){
    const u=json(file);
    assert(hash(u.key)&&basename(file)===u.key+'.json'&&hash(u.project)&&hash(u.build)&&hash(u.receipt)&&unique(u.hits)&&unique(u.attempted),'Invalid usage');
    for(const x of u.candidates)assert(candidates.get(x.id)?.project===u.project,'Missing candidate');
    for(const x of u.hits)assert(known.has(x),'Unknown pattern');
    for(const x of u.attempted)assert(u.hits.includes(x),'Unknown attempt');
    assert(unique(u.foreignAttempted??[]) && (u.foreignAttempted??[]).every(x=>u.attempted.includes(x)),'Unknown transfer attempt');
    assert(validSkipped(u.skipped,u.hits,u.attempted),'Invalid skipped usage');
    usage.push(u);
  }
  const {adoption,stats}=adoptionStats(db.patterns,usage);
  for(const r of db.reviews.values())if(r.action==='link')stats[r.target].confirmed++;
  const pending=[...candidates.values()].filter(c=>!db.reviews.has(c.id)).map(c=>{
    const events=usage.filter(u=>u.candidates.some(x=>x.id===c.id));
    return {...c,observations:events.length,receipts:events.map(u=>u.key),
      signals:[...new Set(events.flatMap(u=>u.candidates.filter(x=>x.id===c.id).map(x=>x.signal)))]};
  });
  return {patterns:db.patterns.length,version:db.version,pending:pending.length,reviewed:db.reviews.size,
    dismissed:[...db.reviews.values()].filter(r=>r.action==='dismiss').length,runs:usage.length,adoption,stats,queue:pending};
}
export function review(root,decision){
  const db=catalog(root);
  const {candidate,action}=decision;
  assert(cid(candidate)&&!db.reviews.has(candidate),'No pending candidate');
  const c=json(join(root,'candidates',candidate+'.json'));
  assert(c.id===candidate && decision.reviewed===true,'Review confirmation required');
  const record={candidate,action};
  if(action==='link') {
    assert(db.patterns.some(p=>p.id===decision.target),'Unknown target');
    record.target=decision.target;
  } else if(action==='promote'){
    const {category,priority,origin,tags,title,test,expect,scope}=decision;
    const key=digest(candidate), id='K-'+key.slice(0,12).toUpperCase();
    const assets=c.assets??files(join(root,'usage')).map(json).filter(u=>u.stable && u.candidates.some(x=>x.id===candidate&&['triage','review-recurrence','independent'].includes(x.signal))).map(x=>x.receipt);
    assert(assets.length>0,'Stable evidence required');
    record.key=key;
    record.evidence={project:c.project,ref:c.ref,cases:[],verifiedCases:[],assets,level:'L1'};
    record.pattern={id,category,priority,origin,tags,title,test,expect,scope,level:'L1',sources:[key]};
    validatePattern(record.pattern,{[key]:record.evidence},db.tax,json(join(root,'schemas','pattern.schema.json')));
    assert(!db.patterns.some(p=>p.id===id||p.test===test&&p.expect===expect),'Use link for duplicate');
  }else assert(action==='dismiss','Unknown decision');
  assert(publish(join(root,'patterns',candidate+'.json'),record),'Review already exists');
  return record;
}
