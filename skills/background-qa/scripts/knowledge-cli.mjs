import {addSource,verifySources} from './sources.mjs';
import {homedir} from 'node:os';
import {join,resolve,relative,sep} from 'node:path';
import {parseArgs} from 'node:util';
import {existsSync,readFileSync,renameSync,realpathSync,mkdirSync} from 'node:fs';
import {createRequire} from 'node:module';
import {randomUUID} from 'node:crypto';
import {projection,lifecycle} from './qa-session.mjs';
import {folders,backup,syncKnowledge,configureBackup,catalog,configured,projectKey,digest,ingest,inspectStore,json,plain,review,assert,publish} from './knowledge.mjs';
const help='knowledge-cli.mjs init <NEW local folder> | backup-enable OWNER/REPO | backup-disable | begin <folder> --build <revision> [--tags ime,search] | finish <session> <checks.json or -> | pending | audit <session or run.json> | retry <session> | check | stats | queue | locate <run.json> | index | search <term> | plan <folder> [--tags ime,search] [--exclude network] [--mode quick|standard|full] [--changed name] [--drivers] | ingest <run.json> | add-evidence <decision.json> <project> [--apply <preview>] | review <decision.json> | verify <project> | backup | sync | sync-status | restore <snapshot.json> <NEW folder> [--root absolute-dir]';
function index(root,db,q){
  const {DatabaseSync}=createRequire(import.meta.url)('node:sqlite');
  const dir=plain(join(root,'index'),true);
  const path=join(dir,'patterns.sqlite');
  if(q===undefined){
    const temp=join(dir,randomUUID()+'.tmp');
    const cache=new DatabaseSync(temp);
    try{
      cache.exec("CREATE TABLE meta(version TEXT); CREATE VIRTUAL TABLE docs USING fts5(id UNINDEXED,content,tokenize='trigram'); BEGIN");
      cache.prepare('INSERT INTO meta VALUES (?)').run(db.version);
      const add=cache.prepare('INSERT INTO docs VALUES (?,?)');
      for(const p of db.patterns)add.run(p.id,[p.id,p.category,p.title,...p.tags,p.test,p.expect,p.scope].join(' '));
      cache.exec('COMMIT');
      assert(cache.prepare('PRAGMA integrity_check').get().integrity_check==='ok','SQLite integrity');
      assert(cache.prepare('SELECT count(*) n FROM docs').get().n===db.patterns.length,'Row count mismatch');
    } finally {cache.close();}
    renameSync(temp,path);
    return {indexed:db.patterns.length,version:db.version};
  }
  assert(q.trim() && q.length<=120,'A short query is required');
  const cache=new DatabaseSync(plain(path),{readOnly:true});
  try{
    assert(cache.prepare('SELECT version FROM meta').get().version===db.version,'Index stale. Run index.');
    const hits=[...q].length<3 ? cache.prepare('SELECT id FROM docs WHERE instr(lower(content),lower(?))>0 ORDER BY id').all(q):
      cache.prepare('SELECT id FROM docs WHERE docs MATCH ? ORDER BY rank').all('"'+q.replaceAll('"','""')+'"');
    return hits.map(h=>db.patterns.find(p=>p.id===h.id)).map(({id,title,test,expect,scope,level})=>({id,title,test,expect,scope,level}));
  } finally {cache.close();}
}

function verify(folder,db,root,proposal){
  const dir=realpathSync(plain(resolve(folder),true));
  const map=join(plain(join(dir,'qa'),true),'knowledge-links.json');
  const local=existsSync(map)?json(map):{project:json(join(dir,'qa','features.json')).project,
    files:{},links:[],pending:[]};
  const added=db.additions.filter(r=>r.evidence.project===digest(local.project));
  assert(existsSync(map)||added.length||proposal,'Missing project link');
  if(proposal)assert(local.project===proposal.local.project,'Wrong local project');
  verifySources(root,db,dir,local.project,proposal);
  const project=digest(local.project);
  const ids=local.links.map(x=>x.pattern+'|'+x.evidence);
  ids.push(...added.map(r=>r.target+'|'+r.key));
  const expected=db.patterns.flatMap(p=>p.sources.filter(k=>db.evidence[k].project===project).map(k=>p.id+'|'+k));
  assert(ids.length===new Set(ids).size&&expected.every(x=>ids.includes(x)),'Missing project link');
  // Logical receipts are opt-in. A mismatched file must never fall back to JSON.
  for(const [key,mode] of Object.entries(local.digestModes??{})) {
    assert(Object.hasOwn(local.files,key)&&['bytes','run-json-v1'].includes(mode)&&
      !Object.hasOwn(local.sections??{},key),'Unknown or conflicting digest mode');
  }
  for(const [key,rel] of Object.entries(local.files)){
    const path=realpathSync(plain(resolve(dir,rel)));
    assert(relative(dir,path).split(sep)[0]!=='..'&&path.startsWith(dir+sep),'Source outside project');
    let data=readFileSync(path);
    if(local.digestModes?.[key]==='run-json-v1'){
      const run=JSON.parse(data.toString('utf8'));
      assert(run.schema===1 && projectKey(run.project)===project && typeof run.id==='string' &&
        run.id.trim() && Array.isArray(run.rows),'Wrong project or invalid run receipt');
      const id=digest(project+'|'+run.id);
      const path=join(plain(join(root,'usage'),true),id+'.json');
      assert(existsSync(path),'Missing run receipt');
      const usage=json(path);
      assert(usage.key===id && usage.project===project && usage.receipt===key &&
        digest(run.build)===usage.build,'Unmatched run receipt');
      data=JSON.stringify(run);
    }else if(local.sections?.[key]){
      const section=local.sections[key];
      assert(/^[a-zA-Z][a-zA-Z0-9]{1,32}$/.test(section),'Invalid section');
      const block=data.toString('utf8').split('const '+section+' = [')[1]?.split('];')[0];
      assert(block,'Binding section missing');
      data=block.replaceAll('\r\n','\n');
    }
    assert(digest(data)===key,'Source drift: '+rel);
  }
  for(const link of local.links){
    const e=db.evidence[link.evidence];
    assert(db.patterns.some(p=>p.id===link.pattern&&p.sources.includes(link.evidence)) && e.project===project &&
      e.ref===digest(link.ref)&&e.assets.every(k=>Object.hasOwn(local.files,k))&&
      ['cases','verifiedCases'].every(a=>JSON.stringify(link[a])===JSON.stringify(e[a]))&&
      JSON.stringify(link.files)===JSON.stringify(e.assets),'Broken evidence link');
  }
  for(const x of local.pending){
    assert(/^C-[a-f0-9]{24}$/.test(x.id),'Invalid candidate link');
    const c=json(join(root,'candidates',x.id+'.json'));
    assert(c.project===project&&c.ref===digest(x.ref)&&c.assets.every(k=>Object.hasOwn(local.files,k)),'Missing candidate');
  }
  return {links:ids.length,pending:local.pending.length,files:Object.keys(local.files).length};
}
function init(folder){
  assert(folder,'Choose a new local folder for the knowledge store');
  const root=resolve(folder), runtime=join(homedir(),'.background-qa');
  const config=join(runtime,'knowledge.json');
  assert(!/^[\\/]{2}/.test(root) && !existsSync(root),'Choose a new local directory');
  assert(!existsSync(config),'A knowledge store is already configured');
  if(existsSync(runtime))plain(runtime,true);
  const {taxonomy,schema}=json(join(import.meta.dirname,'knowledge-defaults.json'));
  mkdirSync(root,{mode:0o700});
  for(const dir of [...folders,'index','archive'])mkdirSync(join(root,dir));
  const initial={
    'schemas/taxonomy.json':taxonomy, 'schemas/pattern.schema.json':schema,
    'schemas/profiles.json':{}, 'patterns/history.json':[], 'evidence/history.json':{}
  };
  for(const [name,data] of Object.entries(initial))assert(publish(join(root,name),data),'Unexpected existing file');
  const db=catalog(root);
  inspectStore(root,db);
  const result=index(root,db);
  mkdirSync(runtime,{recursive:true});
  plain(runtime,true);
  assert(publish(config,{schema:1,root}),'A knowledge store is already configured');
  return {root,...result};
}
function restore(file,target){
  const {receipt,content}=json(file);
  assert(receipt===digest(JSON.stringify(content)),'Snapshot checksum');
  for(const [name] of content){
    const [dir,base,...rest]=name.split('/');
    assert(folders.includes(dir)&&!rest.length&&/^[a-zA-Z0-9-]+(?:\.schema)?\.json$/.test(base),'Unsafe archive entry');
  }
  assert(!existsSync(target),'Restore into a new directory only');
  mkdirSync(target);
  for(const dir of [...folders,'index','archive'])mkdirSync(join(target,dir));
  for(const [name,data] of content)assert(publish(join(target,name),data),'Duplicate entry');
  const db=catalog(target);
  inspectStore(target,db);
  const result=index(target,db);
  assert(publish(join(target,'archive',receipt+'.json'),{receipt,content}),'Cannot retain restore point');
  return result;
}
function main(){
  const {positionals:[cmd,arg,dest],values:v}=parseArgs({allowPositionals:true,options:{
    apply:{type:'string'},build:{type:'string'},root:{type:'string'},help:{type:'boolean'},tags:{type:'string'},exclude:{type:'string'},mode:{type:'string'},changed:{type:'string',multiple:true},drivers:{type:'boolean'}
  }});
  if(!cmd||v.help)return help;
  assert(v.apply===undefined || cmd==='add-evidence','Unexpected --apply');
  if(cmd==='init')return init(arg);
  if(cmd==='backup-enable'||cmd==='backup-disable'){
    assert(!dest && !Object.keys(v).length && (cmd==='backup-enable'||!arg),'Use the configured user store only');
    const result=configureBackup(cmd==='backup-enable'?arg:false);
    if(result.status==='pending')process.exitCode=2;
    return result;
  }
  if(cmd==='sync-status'&&!existsSync(join(homedir(),'.background-qa','knowledge-backup.json')))return {status:'disabled'};
  if(cmd==='restore')return restore(arg,dest);
  const session=['begin','finish','retry','pending','audit'].includes(cmd);
  let root;
  try{root=v.root?plain(resolve(v.root),true):configured();}
  catch(e){if(!session)throw e;}
  if(session){
    const result=lifecycle(cmd,arg,dest,v,root);
    if(result.ok===false||result.retrieval==='unavailable'||result.sessions?.length)process.exitCode=2;
    return result;
  }
  assert(root,'No local knowledge store configured');
  const db=catalog(root);
  if(cmd==='sync'||cmd==='sync-status'){
    const status=syncKnowledge(root,cmd==='sync'?'verify':'status');
    if(!['synced','unchanged'].includes(status.status)&&!(cmd==='sync-status'&&status.status==='disabled'))process.exitCode=2;
    return status;
  }
  if(cmd==='plan')return projection(arg,db,v);
  if(cmd==='verify')return verify(arg,db,root);
  if(cmd==='index')return index(root,db);
  if(cmd==='search'){assert(arg,'Missing query');return index(root,db,arg);}
  if(cmd==='ingest')return ingest(root,json(arg),db);
  if(cmd==='locate'){
    const run=json(arg), key=digest(projectKey(run.project)+'|'+run.id);
    const event=json(join(root,'usage',key+'.json'));
    assert(digest(JSON.stringify(run))===event.receipt,'Receipt mismatch');
    const refs=[...run.rows,...(run.review?.findings??[])].map(x=>x.id).filter(x=>typeof x==='string');
    return event.candidates.map(x=>{
      assert(/^C-[a-f0-9]{24}$/.test(x.id),'Invalid candidate');
      const c=json(join(root,'candidates',x.id+'.json'));
      return {candidate:x.id,localId:refs.find(v=>digest(v)===c.ref),signal:x.signal,related:x.related};
    });
  }
  if(cmd==='add-evidence'){
    assert(arg && dest,'Specify a decision file and local project');
    const result=addSource(root,db,dest,json(arg),v.apply,verify);
    if(!result.applied)return result;
    const updated=catalog(root);
    index(root,updated);
    return {...result,backup:syncKnowledge(root)};
  }
  if(cmd==='review'){
    const input=json(arg);backup(root);
    const result=review(root,input);
    if(result.action==='promote')index(root,catalog(root));
    return {...result,backup:syncKnowledge(root)};
  }
  const {queue,stats,...summary}=inspectStore(root,db);
  if(cmd==='check')return summary;
  if(cmd==='queue')return queue;
  if(cmd==='stats')return {...summary,stats};
  if(cmd==='backup')return backup(root);
  throw Error(help);
}
try { console.log(JSON.stringify(main(),null,2)); }
catch(e) {console.error(e.message);process.exitCode=1;}
