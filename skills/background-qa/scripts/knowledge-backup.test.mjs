// All requests go to an in-memory Git tree. No credential or user store access.
import {test,after,mock} from 'node:test';
import assert from 'node:assert/strict';
import {homedir,tmpdir} from 'node:os';
import fs,{mkdtempSync,mkdirSync,writeFileSync,rmSync,readFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {createHash} from 'node:crypto';
import child from 'node:child_process';

const temp=mkdtempSync(join(tmpdir(),'qa-backup-test-'));
const home=join(temp,'.background-qa'), root=join(temp,'store'), settings=join(home,'knowledge-backup.json');
const prior={USERPROFILE:process.env.USERPROFILE,HOME:process.env.HOME};
process.env.USERPROFILE=process.env.HOME=temp;
assert.equal(resolve(homedir()),resolve(temp));
after(()=>{
  mock.restoreAll();
  for(const [key,value] of Object.entries(prior))if(value===undefined)delete process.env[key];else process.env[key]=value;
  rmSync(temp,{recursive:true,force:true});
});
const {folders,backup,configureBackup,collectAfterSave,inspectStore,ingest,syncKnowledge,digest,catalog}=await import('./knowledge.mjs');
const {lifecycle}=await import('./qa-session.mjs');
const {saveState,reconcile}=await import('./knowledge-backup.mjs');
const config={schema:1,enabled:true,root,repository:'example/private-db',repositoryId:'R_1'};
const format=value=>JSON.stringify(value,null,2)+'\n';
const write=(path,v)=>writeFileSync(path,format(v));
const hash=body=>createHash('sha1').update('blob '+Buffer.byteLength(body)+'\0').update(body).digest('hex');
const store=(p,v)=>write(join(root,p),v);
mkdirSync(home);
for(const name of [...folders,'index','archive'])mkdirSync(join(root,name),{recursive:true});
write(join(home,'knowledge.json'),{schema:1,root});
const source=digest('evidence');
const pattern={id:'K-SAMPLE',tags:['file'],title:'Sample',category:'Group 0',priority:'P1',level:'L1',
  origin:'product',test:'Save a file',expect:'Open it again',scope:'sample',sources:[source]};
store('schemas/pattern.schema.json',{required:Object.keys(pattern),additionalProperties:false});
store('schemas/taxonomy.json',{schema:1,categories:Array.from({length:16},(_,n)=>'Group '+n),signals:{file:'save'}});
store('schemas/profiles.json',{});
store('evidence/history.json',{[source]:{project:digest('fake'),ref:digest('issue'),cases:[],verifiedCases:[],assets:[digest('unit')],level:'L1'}});
store('patterns/history.json',[pattern]);
const base=backup(root);
const snap=JSON.parse(readFileSync(base.path));
const remote=new Map(snap.content.map(([p,v])=>[p,format(v)]));
remote.set('archive/'+base.receipt+'.json',format(snap));
remote.set('LATEST',base.receipt+'\n');
let branch='main',seeds=0;
let mode='normal',attempts=0,mutations=0,head='a'.repeat(40),observed,postRead=false;
function response(){
  const entries=[],dirs=new Map();
  for(const [path,data] of remote){
    const parts=path.split('/'),entry={name:parts.at(-1),type:'blob',oid:hash(data)};
    if(parts.length===1)entries.push(entry);
    else {
      if(!dirs.has(parts[0]))dirs.set(parts[0],[]);
      dirs.get(parts[0]).push(entry);
    }
  }
  for(const [name,files] of dirs)entries.push({name,type:'tree',object:{entries:files}});
  return {repository:{id:mode==='wrong-id'?'other':config.repositoryId,nameWithOwner:config.repository,
    isPrivate:mode!=='public',visibility:mode==='public'?'PUBLIC':'PRIVATE',isArchived:false,viewerPermission:mode==='read-only'?'READ':'ADMIN',
    isEmpty:!remote.size,
    defaultBranchRef:remote.size?{id:mode==='new-branch'?'REF_2':'REF_1',name:branch,target:{oid:head,tree:{entries}}}:null,
    object:remote.has('LATEST')?{text:remote.get('LATEST')}:null}};
}
const faults=[];
let nextFailure=null,writeCalls=0;
mock.method(child,'spawnSync',(exe,args,opts)=>{
  assert.equal(exe.endsWith(process.platform==='win32'?'\\gh.exe':'/gh'),true);
  attempts++;
  if(faults.length)return faults.shift();
  assert.equal(args[2],'github.com');
  if(args.includes('PUT')){
    assert.equal(remote.size,0);
    assert.equal(args.includes('repos/example/private-db/contents/README.md'),true);
    const body=Buffer.from(JSON.parse(opts.input).content,'base64').toString();
    assert.doesNotMatch(body,/Sample|test|usage|project|evidence/);
    remote.set('README.md',body);
    seeds++;
    return {status:0,stdout:'{}'};
  }
  const {query,variables}=JSON.parse(opts.input);
  if(mode==='offline'||(mode==='lost-ack'&&postRead))return {status:1,stderr:'do not echo this'};
  let data;
  if(query.startsWith('mutation')){
    writeCalls++;
    const input=variables.input;
    assert.equal(input.branch.id,'REF_1');
    assert.equal(input.expectedHeadOid,head);
    if(mode==='race')return {status:1};
    mutations++;
    observed=input.fileChanges.additions.map(f=>f.path);
    for(const f of input.fileChanges.additions)remote.set(f.path,Buffer.from(f.contents,'base64').toString());
    head=mutations.toString(16).padStart(40,'0');
    postRead=true;
    const fault=nextFailure;
    nextFailure=null;
    if(fault==='lost-write')return {status:1,stderr:'unexpected EOF'};
    if(fault==='lost-read')faults.push({status:1,stderr:'TLS handshake timeout'});
    data={createCommitOnBranch:{commit:{oid:head}}};
  }else data=response();
  return {status:0,stdout:JSON.stringify({data})};
});
const run=id=>({schema:1,project:'example app',id,build:'v1',rows:[],plan:{knowledge:{version:catalog(root).version,items:[]}}});
test('transient Windows file locks retry the rename without replaying a network operation',()=>{
  const dest=join(temp,'result.json'),before=attempts;
  write(dest,{version:1});
  let tries=0;
  const rename=fs.renameSync;
  const stub=mock.method(fs,'renameSync',(a,b)=>{
    if(++tries<3){
      assert.equal(JSON.parse(readFileSync(dest)).version,1);
      throw Object.assign(Error('sharing violation'),{code:'EPERM'});
    }
    return rename(a,b);
  });
  try{
    saveState(dest,{version:2});
    assert.equal(tries,3);
    assert.equal(JSON.parse(readFileSync(dest)).version,2);
    assert.equal(attempts,before);
    stub.mock.mockImplementation(()=>{throw Object.assign(Error('invalid path'),{code:'EINVAL'});});
    assert.throws(()=>saveState(dest,{version:3}),/invalid path/);
    assert.equal(JSON.parse(readFileSync(dest)).version,2);
  }finally{stub.mock.restore();}
});
test('no opt-in, alternate roots and read-only status make no requests',()=>{
  assert.equal(syncKnowledge(root).status,'disabled');
  write(settings,config);
  assert.equal(syncKnowledge(temp).status,'out-of-scope');
  assert.equal(syncKnowledge(root,'status').status,'pending');
  assert.equal(attempts,0);
  assert.equal(syncKnowledge(root,'verify').status,'unchanged');
  assert.equal(mutations,0);
});
test('registered QA with no new finding backs up a run once, skips identical input',()=>{
  const event=run('test1'),report=collectAfterSave(event);
  assert.equal(report.backup.status,'synced');
  assert.equal(mutations,1);
  assert.deepEqual(observed.map(x=>x.split('/')[0]),['usage','archive','LATEST']);
  const n=attempts;
  assert.equal(ingest(root,event).backup.status,'unchanged');
  assert.equal(attempts,n);
  assert.equal(syncKnowledge(root,'verify').status,'unchanged');
  assert.equal(mutations,1);
});
test('offline exploration keeps local evidence, retry uploads only digests',()=>{
  mode='offline';
  const {session}=lifecycle('begin',temp,null,{build:'test'},root);
  const file=join(temp,'observations.json');
  write(file,{build:'test',reviewed:true,checks:[{id:'A',status:'fail',expect:'Original text',evidence:'private@example.invalid'}]});
  const result=lifecycle('finish',session,file,{},root);
  assert.equal(result.ok,true);
  assert.equal(result.backup.status,'pending');
  assert.equal(result.backup.reason,'github-unavailable');
  assert.equal(inspectStore(root).runs,2);
  assert.equal(lifecycle('audit',session,null,{},root).ok,true);
  assert.equal(mutations,1);
  mode='normal';
  assert.equal(lifecycle('retry',session,null,{},root).backup.status,'synced');
  assert.equal(mutations,2);
  assert.doesNotMatch([...remote.values()].join(''),/Original text|private@example|observations\.json/);
});
test('public repo, recreated repo, divergent data and concurrent update block writes',()=>{
  const event=run('test3');
  for(const state of ['public','wrong-id','race']){
    mode=state;
    const result=ingest(root,event);
    assert.equal(result.backup.status,'pending');
    assert.equal(result.backup.reason,state==='race'?'github-unavailable':'repository-blocked');
    assert.equal(mutations,2);
  }
  mode='normal';
  const key='patterns/history.json',old=remote.get(key);
  remote.set(key,'[]');
  assert.equal(syncKnowledge(root).reason,'remote-conflict');
  remote.set(key,old);
  assert.equal(mutations,2);
  assert.equal(collectAfterSave(run('test4')).backup.status,'synced');
  assert.equal(mutations,3);
  assert.equal(observed.filter(p=>p.startsWith('usage/')).length,2);
});
test('lost verification recovers without a second commit',()=>{
  postRead=false;mode='lost-ack';
  assert.equal(ingest(root,run('test5')).backup.status,'pending');
  assert.equal(mutations,4);
  mode='normal';
  assert.equal(syncKnowledge(root).status,'unchanged');
  assert.equal(mutations,4);
});
test('unexpected files, raw fields and secret-like values are refused before networking',()=>{
  const n=attempts;
  for(const [name,value] of [['fixtures/extra.json',{}],['fixtures/scenarios.json',{schema:1,samples:[{notes:'raw input'}]}],
    ['fixtures/scenarios.json',{schema:1,samples:[{input:'token=private'}]}]]){
    store(name,value);
    assert.equal(syncKnowledge(root).reason,'unsafe-data');
    rmSync(join(root,name));
  }
  assert.equal(attempts,n);
});

test('temporary failures retry in this QA run with one immutable event and one commit',()=>{
  const waits=[], start=mutations, size=inspectStore(root).runs;
  const timer=mock.method(Atomics,'wait',(_a,_b,_c,ms)=>{waits.push(ms);return 'timed-out';});
  try{
    faults.push({status:1,stderr:'dial tcp: i/o timeout'},{status:1,stderr:'gh: Bad Gateway (HTTP 502)'},
      {status:null,error:{code:'ETIMEDOUT'}});
    const first=collectAfterSave(run('recover-now'));
    assert.equal(first.ok,true);
    assert.equal(first.backup.status,'synced');
    assert.equal(first.backup.retries,3);
    assert.deepEqual(waits,[1000,2000,4000]);
    assert.equal(mutations,start+1);
    assert.equal(inspectStore(root).runs,size+1);
    assert.equal(ingest(root,run('recover-now')).backup.status,'unchanged');
  }finally{timer.mock.restore();}
});
test('lost write response and failed read-back both recheck the committed snapshot first',()=>{
  const timer=mock.method(Atomics,'wait',()=> 'timed-out');
  try{
    for(const fault of ['lost-write','lost-read']){
      const start=mutations,n=writeCalls;
      nextFailure=fault;
      const event=ingest(root,run(fault));
      assert.equal(event.backup.retries,1);
      assert.equal(event.backup.commit,head);
      assert.equal(event.backup.receipt,remote.get('LATEST').trim());
      assert.equal(mutations,start+1);
      assert.equal(writeCalls,n+1);
    }
  }finally{timer.mock.restore();}
});
test('permanent failures do not retry, persistent outages stop after four attempts',()=>{
  const timer=mock.method(Atomics,'wait',()=> 'timed-out');
  const start=mutations,event=run('outage');
  try{
    for(const message of ['Bad credentials (HTTP 401)','Forbidden (HTTP 403)','Bad request (HTTP 400)',
      'conflict (HTTP 409)','certificate error: timeout','rate limit (HTTP 403)']){
      const n=attempts;
      faults.push({status:1,stderr:message});
      const report=ingest(root,event);
      assert.equal(report.backup.status,'pending');
      assert.equal(attempts,n+1);
      assert.equal(timer.mock.calls.length,0);
    }
    const n=attempts;
    faults.push(...Array(4).fill({status:1,stderr:'connection reset by peer'}));
    const fail=ingest(root,event);
    assert.equal(fail.backup.status,'pending');
    assert.equal(fail.backup.retries,3);
    assert.equal(attempts,n+4);
    assert.equal(mutations,start);
    assert.equal(inspectStore(root).runs>0,true);
    assert.equal(ingest(root,event).backup.status,'synced');
  }finally{timer.mock.restore();}
});
test('a retry revalidates the private target and respects local opt-out',()=>{
  const start=mutations;
  const event=run('recheck-target');
  let optOut=false;
  const timer=mock.method(Atomics,'wait',()=>{
    if(optOut)write(settings,{schema:1,enabled:false});
    else mode='public';
    return 'timed-out';
  });
  try{
    faults.push({status:1,stderr:'HTTP 503'});
    const blocked=ingest(root,event);
    assert.equal(blocked.backup.reason,'repository-blocked');
    assert.equal(blocked.backup.retries,1);
    mode='normal';optOut=true;
    const n=attempts;
    faults.push({status:1,stderr:'HTTP 504'});
    const paused=ingest(root,event);
    assert.equal(paused.backup.status,'pending');
    assert.equal(attempts,n+1);
    assert.equal(mutations,start);
  }finally{timer.mock.restore();write(settings,config);mode='normal';}
  assert.equal(ingest(root,event).backup.status,'synced');
});

test('enable requires a valid, writable private destination, without silently switching',()=>{
  configureBackup(false);
  const n=attempts;
  for(const invalid of ['../test','a/.','https://example.invalid/repo','owner/repo/other','--help']){
    assert.throws(()=>configureBackup(invalid),/invalid-repository/);
  }
  assert.equal(n,attempts);
  for(const state of ['read-only','public']){
    mode=state;
    assert.throws(()=>configureBackup(config.repository),/repository-blocked/);
    assert.equal(syncKnowledge(root).status,'disabled');
  }
  mode='normal';
  assert.equal(configureBackup(config.repository).status,'unchanged');
  assert.throws(()=>configureBackup('other/repo'),/Disable/);
  mode='new-branch';
  assert.equal(syncKnowledge(root,'verify').reason,'repository-blocked');
  mode='wrong-id';
  assert.throws(()=>configureBackup(config.repository),/repository-blocked/);
  mode='normal';
  assert.equal(configureBackup(false).status,'disabled');
  const before=attempts;
  assert.equal(ingest(root,run('local-only')).backup.status,'disabled');
  assert.equal(attempts,before);
});
test('an unrelated repository is left alone, including its README',()=>{
  remote.clear();
  remote.set('README.md','owned by user');
  remote.set('other.txt','not a backup');
  const count=mutations;
  assert.equal(configureBackup(config.repository).reason,'remote-conflict');
  assert.equal(syncKnowledge(root,'status').status,'disabled');
  assert.equal(mutations,count);
  remote.delete('other.txt');
  branch='trunk';
  assert.equal(configureBackup(config.repository).status,'synced');
  assert.equal(remote.get('README.md'),'owned by user');
  assert.equal(seeds,0);
  assert.equal(syncKnowledge(root,'verify').status,'unchanged');
});
test('bare private repository gets a generic first commit, verified snapshot and opt-out',()=>{
  configureBackup(false);
  remote.clear();
  const count=mutations;
  assert.equal(configureBackup(config.repository).status,'synced');
  assert.equal(seeds,1);
  assert.equal(mutations,count+1);
  const id=remote.get('LATEST').trim();
  const snap=JSON.parse(remote.get('archive/'+id+'.json'));
  assert.equal(digest(JSON.stringify(snap.content)),id);
  for(const [path,value] of snap.content)assert.equal(remote.get(path),format(value));
  assert.equal(configureBackup(config.repository).status,'unchanged');
  assert.equal(mutations,count+1);
  assert.equal(ingest(root,run('new-event')).backup.status,'synced');
  assert.equal(mutations,count+2);
  configureBackup(false);
  const n=attempts;
  assert.equal(syncKnowledge(root,'verify').status,'disabled');
  assert.equal(attempts,n);
});

const target='K-SAMPLE';
const evidence={project:digest('another-project'),ref:digest('CASE'),cases:['CASE'],verifiedCases:['CASE'],
  assets:[digest('run1'),digest('run2')],level:'L3'};
const key=digest(JSON.stringify(['source-v1',target,evidence.project,evidence.level]));
const addition={schema:1,action:'add-evidence',target,reviewer:digest('someone'),key,evidence};
const evidencePath='patterns/E-'+key+'.json';

test('an older backup accepts a new evidence record once and blocks conflicting changes',t=>{
  // Start from the original snapshot even when running only this test.
  const saved=new Map(remote);
  t.after(()=>{
    rmSync(join(root,evidencePath),{force:true});
    remote.clear();
    for(const [p,v] of saved)remote.set(p,v);
  });
  remote.clear();
  for(const [p,v] of snap.content)remote.set(p,format(v));
  remote.set('archive/'+snap.receipt+'.json',format(snap));
  remote.set('LATEST',snap.receipt+'\n');
  const sync=()=>syncKnowledge(root,'verify',{...config,branchId:'REF_1'});
  const start=writeCalls;
  for(const [i,receipt] of evidence.assets.entries()){
    const project=evidence.project, key=digest(project+'|run'+(i+1));
    const path='usage/'+key+'.json';
    store(path,{schema:1,key,project,build:digest('build'+(i+1)),stable:true,stale:false,
      hits:[target],attempted:[target],foreignAttempted:[target],candidates:[],receipt});
    t.after(()=>rmSync(join(root,path),{force:true}));
  }
  store(evidencePath,addition);

  // An out-of-band file on the old remote cannot be absorbed or overwritten.
  const changed={...addition,reviewer:digest('another-reviewer')};
  remote.set(evidencePath,format(changed));
  assert.equal(sync().reason,'remote-conflict');
  assert.equal(writeCalls,start);
  assert.equal(remote.get(evidencePath),format(changed));
  remote.delete(evidencePath);

  const result=sync();
  assert.equal(result.status,'synced');
  assert.equal(remote.get(evidencePath),format(addition));
  assert.equal(remote.get('LATEST'),result.receipt+'\n');
  const archive=JSON.parse(remote.get('archive/'+result.receipt+'.json'));
  assert.deepEqual(new Map(archive.content).get(evidencePath),addition);
  assert.equal(sync().status,'unchanged');
  assert.equal(writeCalls,start+1);

  // A different but well-formed local record under the same key is immutable.
  store(evidencePath,changed);
  assert.equal(sync().reason,'remote-conflict');
  assert.equal(writeCalls,start+1);
  assert.equal(remote.get(evidencePath),format(addition));
  assert.equal(remote.get('LATEST'),result.receipt+'\n');
});

test('extra private fields on evidence records are rejected before any transport call',()=>{
  // Exercise the transport validator independently of catalog validation.
  for(const record of [{...addition,notes:'private observation'},
    {...addition,evidence:{...evidence,notes:'private observation'}}]){
    const content=[...snap.content,[evidencePath,record]];
    const snapshot={content,receipt:digest(JSON.stringify(content))};
    assert.throws(()=>reconcile(config,snapshot,()=>snap,()=>assert.fail('unexpected request')),/unsafe-data/);
  }
});
