import {validSourceRecord} from './source-record.mjs';
// The caller supplies a validated immutable snapshot. Project paths and commands
// never choose the destination, executable or files included in a commit.
import {validSkipped} from './adoption.mjs';
import child from 'node:child_process';
import {homedir} from 'node:os';
import {createHash, randomUUID} from 'node:crypto';
import fs,{writeFileSync,existsSync} from 'node:fs';
import {join,isAbsolute,delimiter,resolve} from 'node:path';

const query='query($owner:String!,$name:String!){repository(owner:$owner,name:$name){id nameWithOwner isPrivate visibility isArchived isEmpty viewerPermission defaultBranchRef{id name target{... on Commit{oid tree{entries{name type oid object{... on Tree{entries{name oid type}}}}}}}} object(expression:"HEAD:LATEST"){... on Blob{text}}}}';
const mutation='mutation($input:CreateCommitOnBranchInput!){createCommitOnBranch(input:$input){commit{oid}}}';
const sha=/^[0-9a-f]{64}$/;
const commit=/^[0-9a-f]{40}$/;
const archival=/^archive\/[0-9a-f]{64}\.json$/;
const allowed=/^(?:schemas\/(?:taxonomy|pattern\.schema|profiles)|patterns\/(?:history|C-[a-f0-9]{24}|E-[a-f0-9]{64})|candidates\/C-[a-f0-9]{24}|usage\/[a-f0-9]{64}|evidence\/history|fixtures\/scenarios)\.json$/;
const format=data=>JSON.stringify(data,null,2)+'\n';
const blob=body=>createHash('sha1').update('blob '+Buffer.byteLength(body)+'\0').update(body).digest('hex');
const requireSafe=(ok,code='unsafe-data')=>{if(!ok)throw Error(code);};

function fields(record,names){
  const keys=names.split(' ');
  requireSafe(record && !Array.isArray(record) && typeof record==='object' && Object.keys(record).every(k=>keys.includes(k)));
}
function validate(name,data){
  requireSafe(allowed.test(name));
  const body=JSON.stringify(data).replace('https://json-schema.org/draft/2020-12/schema','');
  requireSafe(!/(?:https?:\/\/|[a-z]:[\\/]|\\\\\\\\|\/(?:users|home|tmp)\/|[\w.+-]+@[\w.-]+\.|bearer\s+\S|(?:password|cookie|token|secret|authorization|api[_-]?key)[" ]*\s*[:=]\s*["a-z0-9]|github_pat_|gh[pours]_[\w-]{20,}|-----BEGIN [A-Z ]*PRIVATE KEY)/i.test(body));
  if(name.startsWith('usage/')){
    fields(data,'schema key project build stable stale hits attempted foreignAttempted candidates receipt skipped');
    requireSafe(validSkipped(data.skipped,data.hits,data.attempted));
    requireSafe(data.schema===1 && typeof data.stable==='boolean' && [true,false,undefined].includes(data.stale));
    for(const c of data.candidates){
      fields(c,'id signal related');
      requireSafe(['unverified','flaky','review-recurrence','triage','independent'].includes(c.signal) &&
        Array.isArray(c.related) && c.related.every(id=>/^K-[A-Z0-9-]{3,60}$/.test(id)));
    }
  } else if(name.startsWith('candidates/')){
    fields(data,data.assets?'id project level signal priority ref assets title':'id project ref oracle level priority');
    if(data.assets)requireSafe(['visual-review','environment-review'].includes(data.signal));
  } else if(name.startsWith('patterns/E-')){
    requireSafe(validSourceRecord(name.slice('patterns/'.length),data));
  } else if(name.startsWith('patterns/C-')){
    fields(data,'candidate action target key pattern evidence');
    if(data.pattern)fields(data.pattern,'id category tags origin priority level title test expect scope sources');
    if(data.evidence)fields(data.evidence,'project ref cases verifiedCases assets level');
  } else if(name==='patterns/history.json'){
    for(const pattern of data)fields(pattern,'id category tags origin priority level title test expect scope sources');
  } else if(name==='evidence/history.json'){
    for(const entry of Object.values(data))fields(entry,'project ref cases verifiedCases assets level');
  } else if(name==='schemas/profiles.json'){
    for(const profile of Object.values(data)){
      fields(profile,'tags exclude adapt');
      for(const record of Object.values(profile.adapt??{})){
        fields(record,'feature test expect binding');
        if(record.binding)fields(record.binding,'caseId testName');
      }
    }
  } else if(name==='fixtures/scenarios.json'){
    fields(data,'schema samples');
    for(const sample of data.samples)fields(sample,'tags expected input counts disk order shown');
  } else if(name==='schemas/taxonomy.json')fields(data,'schema categories signals');
  else if(name==='schemas/pattern.schema.json')fields(data,'$schema type required additionalProperties properties');
}

// Restart from the remote read, never by replaying a write on its own.
const temporary=()=>Object.assign(Error('github-unavailable'),{transient:true});
function responseBody(result){
  if(result.status!==0){
    const msg=String(result.stderr??'');
    const http=msg.match(/\bHTTP(?:\/[\d.]+)?\s+(\d{3})\b/i)?.[1];
    const code=result.error?.code;
    const interrupted=/\b(?:ETIMEDOUT|ECONNRESET|ECONNREFUSED|EAI_AGAIN|ENOTFOUND|ENETUNREACH|EHOSTUNREACH|EPIPE|EOF|timed? out|timeout|connection (?:reset|refused|aborted)|network is unreachable|no such host|context deadline exceeded|forcibly closed by the remote host|connection attempt failed|temporary failure in name resolution|error connecting to api\.github\.com)\b/i;
    const retryable=http ? ['408','500','502','503','504'].includes(http)
      : interrupted.test(code??'') || interrupted.test(msg);
    if(retryable && !/authentication|bad credentials|not logged in|permission denied|certificate|rate limit/i.test(msg))throw temporary();
    throw Error('github-unavailable');
  }
  let body;
  try { body=JSON.parse(result.stdout); }
  catch {
    if(!result.stdout?.trim()||!/[}\]]$/.test(result.stdout.trim()))throw temporary();
    throw Error('github-unavailable');
  }
  if(body?.errors?.length && body.errors.every(e=>['INTERNAL','SERVICE_UNAVAILABLE','TIMEOUT'].includes(e.type)))throw temporary();
  return body;
}
export function retryGitHub(operation){
  for(let retries=0;;retries++){
    try{
      const result=operation(retries);
      return retries?{...result,retries}:result;
    }catch(error){
      if(!error.transient||retries===3)throw Object.assign(error,{retries});
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,1000*2**retries);
    }
  }
}

function github(args,payload){
  // Only use absolute paths. Never execute a project-local CLI.
  const win=process.platform==='win32';
  const locations=win?[join(process.env.ProgramFiles||'C:\\Program Files','GitHub CLI'),
    ...(process.env.PATH||'').split(delimiter)]:['/usr/bin','/usr/local/bin','/opt/homebrew/bin'];
  const candidates=locations.filter(p=>isAbsolute(p)&&resolve(p).toLowerCase()!==process.cwd().toLowerCase())
    .map(dir=>join(dir,win?'gh.exe':'gh'));
  requireSafe(candidates.length,'github-unavailable');
  const exe=candidates.find(f=>existsSync(f))||candidates[0];
  const r=child.spawnSync(exe,['api','--hostname','github.com',...args,'--input','-'],{
    cwd:homedir(),encoding:'utf8',windowsHide:true,timeout:20000,maxBuffer:16*1024*1024,
    env:{...process.env,GH_PROMPT_DISABLED:'1',GH_NO_UPDATE_NOTIFIER:'1',GH_DEBUG:''},
    input:JSON.stringify(payload)
  });
  // Never echo CLI diagnostics, credentials or the request into a project report.
  return responseBody(r);
}
function graphql(query,variables){
  const response=github(['graphql'],{query,variables});
  requireSafe(!response.errors && response.data,'github-unavailable');
  return response.data;
}
function lookup(repository,call){
  requireSafe(/^[a-z0-9][a-z0-9-]*\/[a-z0-9_.-]+$/i.test(repository) &&
    !['.','..'].includes(repository.split('/')[1]),'invalid-repository');
  const [owner,name]=repository.split('/');
  const {repository:r}=call(query,{owner,name});
  requireSafe(r?.id && r.nameWithOwner.toLowerCase()===repository.toLowerCase() &&
    r.isPrivate===true && r.visibility==='PRIVATE' && r.isArchived===false &&
    ['WRITE','MAINTAIN','ADMIN'].includes(r.viewerPermission),'repository-blocked');
  return r;
}

export function bindRepository(repository,previous){
  let r=lookup(repository,graphql);
  if(previous)requireSafe(previous.repositoryId===r.id,'repository-blocked');
  if(r.isEmpty){
    // An empty repository has no ref to commit against. Seed only a fixed,
    // non-sensitive README, then recheck identity and visibility before sending data.
    const id=r.id;
    github(['--method','PUT','repos/'+r.nameWithOwner+'/contents/README.md'],{
      message:'Initialize private QA backup',
      content:Buffer.from('# Private QA backup\n\nUse LATEST to find the current snapshot in archive/.\n').toString('base64')
    });
    r=lookup(repository,graphql);
    requireSafe(r.id===id,'repository-blocked');
  }
  const branchId=r.defaultBranchRef?.id;
  requireSafe(branchId && (!previous?.branchId||branchId===previous.branchId),'repository-blocked');
  return {repository:r.nameWithOwner,repositoryId:r.id,branchId};
}
function remote(config,call,initial=false){
  const r=lookup(config.repository,call);
  const ref=r.defaultBranchRef;
  requireSafe(r.id===config.repositoryId && ref?.id && (config.branchId?ref.id===config.branchId:ref.name==='main'),'repository-blocked');
  const head=ref.target, latest=r.object?.text?.trim();
  requireSafe(commit.test(head?.oid),'remote-conflict');
  if(initial && r.object===null){
    const safe=new Set(['README.md','LICENSE','.gitignore','.gitattributes']);
    requireSafe(head.tree.entries.every(e=>e.type==='blob'&&safe.has(e.name)),'remote-conflict');
    return {head:head.oid,ref:ref.id,latest:null,files:new Map()};
  }
  requireSafe(sha.test(latest),'remote-conflict');
  const files=new Map();
  for(const item of head.tree.entries){
    if(item.type==='blob')files.set(item.name,item.oid);
    if(item.type==='tree')for(const f of item.object.entries){
      requireSafe(f.type==='blob','remote-conflict');
      files.set(item.name+'/'+f.name,f.oid);
    }
  }
  requireSafe(files.get('LATEST')===blob(latest+'\n'),'remote-conflict');
  return {head:head.oid,ref:ref.id,latest,files};
}
function dataFiles(snapshot){
  const files=new Map();
  for(const [name,data] of snapshot.content){
    validate(name,data);
    files.set(name,format(data));
  }
  files.set('archive/'+snapshot.receipt+'.json',format(snapshot));
  files.set('LATEST',snapshot.receipt+'\n');
  return files;
}
function matches(remote,files){
  return [...files].every(([name,body])=>remote.files.get(name)===blob(body));
}

// Compare against the exact previous snapshot before writing. Never replace a
// divergent remote event, delete a remote file or force a branch update.
export function reconcile(config,snapshot,previous,call=graphql,initial=false){
  const files=dataFiles(snapshot);
  let state=remote(config,call,initial);
  if(state.latest===snapshot.receipt){
    requireSafe(matches(state,files),'remote-conflict');
    return {status:'unchanged',commit:state.head};
  }
  if(state.latest){
    const prior=previous(state.latest);
    requireSafe(prior?.receipt===state.latest,'remote-conflict');
    const before=dataFiles(prior);
    requireSafe(matches(state,before),'remote-conflict');
    for(const [path,oid] of state.files){
      if(archival.test(path)||!path.includes('/'))continue;
      requireSafe(before.has(path) && files.has(path),'remote-conflict');
      if(/^(usage|candidates)\/|^patterns\/[CE]-/.test(path))requireSafe(blob(files.get(path))===oid,'remote-conflict');
    }
  }
  const additions=[];
  for(const [path,body] of files)if(state.files.get(path)!==blob(body)){
    requireSafe(!archival.test(path)||!state.files.has(path),'remote-conflict');
    additions.push({path,contents:Buffer.from(body).toString('base64')});
  }
  const input={branch:{id:state.ref},expectedHeadOid:state.head,
    message:{headline:'Back up QA knowledge '+snapshot.receipt.slice(0,12)},fileChanges:{additions}};
  const id=call(mutation,{input}).createCommitOnBranch?.commit?.oid;
  requireSafe(commit.test(id),'github-unavailable');
  state=remote(config,call);
  requireSafe(state.head===id && matches(state,files),'verify-failed');
  return {status:'synced',commit:id,files:additions.length};
}

export function saveState(path,data){
  const tmp=join(homedir(),'.background-qa',randomUUID()+'.tmp');
  writeFileSync(tmp,format(data),{flag:'wx',mode:0o600});
  // Windows readers can briefly deny replacement. Retry only the atomic rename,
  // leaving the last complete settings file in place on a persistent error.
  for(let attempt=0;;attempt++){
    try {fs.renameSync(tmp,path);return;}
    catch(error){
      if(attempt===5||!['EPERM','EBUSY','EACCES'].includes(error.code)){
        try{fs.unlinkSync(tmp);}catch{/* retain the original error */}
        throw error;
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,25*2**attempt);
    }
  }
}
