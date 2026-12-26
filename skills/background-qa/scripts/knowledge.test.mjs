// Synthetic store and user profile. No browser, downloads or production QA writes.
import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {join,resolve} from 'node:path';
import {homedir,tmpdir} from 'node:os';
import {mkdirSync,mkdtempSync,writeFileSync,readFileSync,readdirSync,rmSync} from 'node:fs';
import {execFileSync,spawnSync} from 'node:child_process';
const tmp=mkdtempSync(join(tmpdir(),'qa-k-test-')), root=join(tmp,'db'),qa=join(tmp,'qa');
const env={USERPROFILE:process.env.USERPROFILE,HOME:process.env.HOME};
process.env.USERPROFILE=process.env.HOME=tmp;
assert.equal(resolve(homedir()),resolve(tmp));
after(()=>{
  for(const [k,v] of Object.entries(env))if(v===undefined)delete process.env[k];else process.env[k]=v;
  rmSync(tmp,{recursive:true,force:true});
});
const {catalog,digest,ingest,review,inspectStore,json,recommend,configured}=await import('./knowledge.mjs');
const {loadSuite,select}=await import('./coverage.mjs');
const {runSuite}=await import('./regression.mjs');
const {finish}=await import('./workflow.mjs');
const put=(file,data)=>writeFileSync(file,JSON.stringify(data));
const cfg=join(tmp,'.background-qa','knowledge.json');
for(const p of ['schemas','usage','patterns','evidence','candidates','archive','fixtures','index'])mkdirSync(join(root,p),{recursive:true});
for(const p of ['bugs','cases'])mkdirSync(join(qa,p),{recursive:true});
mkdirSync(join(tmp,'.background-qa'));put(cfg,{schema:1,root});
assert.equal(configured(),root);
const taxonomy={schema:1,categories:Array.from({length:16},(_,i)=>'Group '+i),signals:{input:'input',file:'file',network:'network',driver:'driver'}};
const e=digest('source'), e2=digest('source2'), project='Synthetic private';
const source={project:digest('Other'),ref:digest('issue'),cases:[],verifiedCases:[],assets:[digest('report')],level:'L1'};
const base={id:'K-TEST',tags:['input'],title:'Input example',category:'Group 1',priority:'P1',level:'L1',origin:'product',test:'Send text',expect:'Read it back',scope:'sample',sources:[e]};
const patterns=[base,{...base,id:'K-FILE',priority:'P0',test:'Save file',tags:['file']},
  {...base,id:'K-NET',test:'Fetch input',tags:['input','network']},{...base,id:'K-TOOL',test:'Inspect driver',origin:'driver'},
  {...base,id:'K-KNOWN',priority:'P0',test:'Repeat save',sources:[e2]}];
function update(){put(join(root,'patterns/history.json'),patterns);}
put(join(root,'schemas/taxonomy.json'),taxonomy);put(join(root,'schemas/profiles.json'),{});
put(join(root,'schemas/pattern.schema.json'),{required:Object.keys(base),additionalProperties:false});
put(join(root,'evidence/history.json'),{[e]:source,[e2]:{...source,project:digest(project),cases:['KNOWN']}});
update();
put(join(qa,'features.json'),{schema:1,project,features:[{id:'INPUT',title:'file input',entries:['type'],sources:['in.js'],related:[]}]});
put(join(qa,'cases/all.json'),['NEW','KNOWN'].map(id=>({id,feature:'INPUT',priority:'P1',driver:'fake',title:'Private source',steps:['type'],expect:'file saved'})));
const suite=loadSuite(qa);
const cli=(...args)=>JSON.parse(execFileSync(process.execPath,[join(import.meta.dirname,'knowledge-cli.mjs'),...args],{windowsHide:true,encoding:'utf8',stdio:['ignore','pipe','pipe']}));
async function simulate(status='fail',drift=false){
  const run=await runSuite(suite,{entries:['type'],tests:[],build:'A',drivers:{fake:cases=>new Map(cases.map(c=>[c.id,{status,reason:'raw-secret',evidence:'private.log'}]))}});
  run.artifacts={ok:true,after:[],subject:'synthetic'};
  const out=mkdtempSync(join(tmp,'run-'));
  const code=finish({suite,run,out,action:'auto',inputs:{},after:drift?{touch:'yes'}:{}});
  return {code,run:json(join(out,'run.json'))};
}
test('selection adds reviewed cases only, no driver or irrelevant network',()=>{
  const plan=select(suite,'quick',[]);
  assert.deepEqual(plan.ids,['KNOWN']);
  assert.deepEqual(plan.knowledge.items.map(x=>x.id).sort(),['K-FILE','K-KNOWN']);
  assert.deepEqual(select(suite,'full').knowledge.items.map(x=>x.id).sort(),['K-FILE','K-KNOWN','K-TEST']);
  assert.equal(recommend(catalog(root),{project:'untouched',features:[],cases:[]},{ids:[],effective:'full'}).items.length,0);
});
test('write after save, no raw input, repeat-resistant, original exit code',async()=>{
  const {run,code}=await simulate();
  assert.equal(code,1);
  assert.equal(inspectStore(root).pending,2);
  assert.equal(ingest(root,run).duplicate,true);
  assert.throws(()=>ingest(root,{...run,build:'changed'}),/collision/);
  await simulate();
  assert.equal(inspectStore(root).pending,2);
  const info=inspectStore(root);
  assert.equal(info.runs,2);
  assert.equal(info.stats['K-KNOWN'].attempted,2);
  assert.equal(info.stats['K-KNOWN'].confirmed,0);
  for(const sub of ['usage','candidates'])for(const f of readdirSync(join(root,sub))){
    assert.doesNotMatch(readFileSync(join(root,sub,f),'utf8'),/raw-secret|private.log|Synthetic private|Private source/);
  }
});
test('flaky, blocked, green and unstable receipts cannot promote on their own',async()=>{
  const {run}=await simulate('pass');
  assert.equal(ingest(root,run).candidates,0);
  await simulate('blocked');
  const copy={...run,id:'flaky',rows:[{id:'OTHER',status:'flaky'}]};
  assert.equal(ingest(root,copy).added,1);
  const c=inspectStore(root).queue.find(x=>x.ref===digest('OTHER'));
  assert.throws(()=>review(root,{candidate:c.id,action:'promote',reviewed:true}),/Stable/);
  await simulate('fail',true);
  assert.equal(inspectStore(root).pending,3);
  assert.equal(catalog(root).patterns.length,5);
});
test('manual review enforces safety, explicit status, no double decisions',()=>{
  const [c,d,z]=inspectStore(root).queue.sort((a,b)=>Number(a.ref===digest('OTHER'))-Number(b.ref===digest('OTHER')));
  const proposal={...base,action:'promote',candidate:c.id,title:'Approved',test:'Round trip with a second object'};
  assert.throws(()=>review(root,proposal),/confirmation/);
  assert.throws(()=>review(root,{...proposal,reviewed:true,title:'token=private'}),/Unsafe/);
  assert.equal(review(root,{...proposal,reviewed:true}).pattern.level,'L1');
  review(root,{candidate:d.id,action:'link',target:'K-KNOWN',reviewed:true});
  review(root,{candidate:z.id,action:'dismiss',reviewed:true});
  assert.throws(()=>review(root,{candidate:z.id,action:'dismiss',reviewed:true}),/pending/);
  const state=inspectStore(root);
  assert.equal(state.pending,0);assert.equal(state.dismissed,1);assert.equal(state.patterns,6);
});
test('independent findings only on matching build, no raw notes',()=>{
  const run={schema:1,id:'manual',project,build:'B',rows:[],review:{build:'A',findings:[{id:'I',title:'raw-secret'}]}};
  assert.equal(ingest(root,run).added,0);
  run.id='manual2';run.review.build='B';
  assert.equal(ingest(root,run).added,1);
});
test('index, restore and protected destination',()=>{
  assert.equal(cli('index').indexed,6);
  assert.equal(cli('search','Send text')[0].id,base.id);
  const snapshot=cli('backup').path;
  assert.equal(cli('restore',snapshot,join(tmp,'new-copy')).indexed,6);
  assert.throws(()=>cli('restore',snapshot,root));
  const forged=json(snapshot);forged.content.push(['../bad.json',{}]);
  const p=join(tmp,'forged.json');put(p,forged);
  assert.throws(()=>cli('restore',p,join(tmp,'forged')));
});
test('corrupt or missing knowledge does not change QA failure or remove ordinary cases',async()=>{
  const before=inspectStore(root).runs;
  patterns.push(base);update();
  assert.throws(()=>catalog(root),/Duplicate/);
  assert.equal(select(suite).knowledge.unavailable,true);
  assert.equal((await simulate()).code,1);
  patterns.pop();update();
  put(cfg,{schema:1,root:join(tmp,'missing')});
  assert.deepEqual(select(suite).ids,['NEW','KNOWN']);
  assert.equal((await simulate('pass')).code,0);
  assert.equal(inspectStore(root).runs,before);
  put(cfg,{schema:1,root});
});

function observed(session,change={}){
  const f=join(tmp,'checks-'+session+'.json');
  put(f,{build:'candidate',reviewed:true,checks:[{id:'private-title',pattern:'K-TEST',status:'fail',
      evidence:'private-evidence@example.invalid',expect:'private-expectation',priority:'P1'}],...change});
  return f;
}
const app=join(tmp,'fresh-app');
test('a project with no QA manifest goes through retrieval, collection and receipt audit',()=>{
  mkdirSync(app);mkdirSync(join(app,'src'));writeFileSync(join(app,'src','Input.ts'),'throw Error("never execute")');
  const b=cli('begin',app,'--build','candidate');
  assert(b.knowledge.items.some(h=>h.id==='K-TEST'&&!h.why.local));
  assert.throws(()=>cli('audit',b.session));
  assert.throws(()=>cli('pending'));
  const f=observed(b.session);
  const done=cli('finish',b.session,f);
  assert.equal(done.foreignAttempted,1);assert.equal(done.submitted,1);assert.equal(done.added,1);
  assert(cli('audit',b.session).ok);
  assert(cli('finish',b.session,f).duplicate);
  assert.equal(cli('pending').sessions.length,0);
  const raw=readFileSync(join(tmp,'.background-qa','qa-'+b.session+'.receipt'),'utf8');
  assert.doesNotMatch(raw,/private-title|private-evidence|private-expectation|fresh-app/);
});
test('reject build drift, invented adoption, empty checks and missing evidence',()=>{
  const {session}=cli('begin',app,'--build','candidate');
  for(const data of [{build:'wrong'},{checks:[]},{checks:[{id:'Z',status:'pass',pattern:'K-NET',expect:'a',evidence:'b'}]},
      {checks:[{id:'Z',status:'pass',pattern:'K-TEST',expect:'a'}]}])
    assert.throws(()=>cli('finish',session,observed(session,data)));
  const completed=cli('finish',session,observed(session,{checks:[{id:'A',status:'blocked',pattern:'K-TEST',expect:'a',evidence:'offline'}]}));
  assert.equal(completed.attempted,0);assert.equal(completed.signals,0);
  assert.throws(()=>cli('finish',session,observed(session)));
});
test('offline collection retains a sanitized receipt and retry publishes it once',()=>{
  const {session}=cli('begin',app,'--build','candidate');
  put(cfg,{schema:1,root:join(tmp,'missing')});
  assert.throws(()=>cli('finish',session,observed(session)));
  assert.throws(()=>cli('pending'));
  put(cfg,{schema:1,root});
  assert(cli('retry',session).ok);assert(cli('retry',session).duplicate);
  assert(cli('audit',session).ok);
});
test('import without retrieval is visible and cannot be certified by a later import',()=>{
  const run={project:'no-plan',schema:1,id:'bad',build:'a',rows:[]};
  const file=join(tmp,'no-plan.json');put(file,run);
  assert.throws(()=>cli('audit',file));
  cli('ingest',file);
  assert.throws(()=>cli('audit',file));
});
test('missing config at selection is visibly different from a valid empty match',()=>{
  const empty=join(tmp,'blank');mkdirSync(empty);
  assert.equal(cli('plan',empty).items.length,0);
  put(cfg,{schema:1,root:join(tmp,'missing')});
  assert.throws(()=>cli('begin',app,'--build','candidate'));
  put(cfg,{schema:1,root});
  assert.throws(()=>cli('pending'));
});
test('stale matches do not supply trusted evidence',()=>{
  const {session}=cli('begin',app,'--build','candidate');
  const profiles=join(root,'schemas/profiles.json');put(profiles,{[digest('v2')]:{tags:['file']}});
  assert.throws(()=>cli('finish',session,observed(session)));
  assert.throws(()=>cli('audit',session));
  put(profiles,{});
});
test('registered and exploratory reports expose missing capture separately from product status',async()=>{
  const run=await runSuite(suite,{entries:['type'],tests:[],build:'good',drivers:{
    fake:cs=>new Map(cs.map(x=>[x.id,{status:'pass',reason:'ok',evidence:'s.log'}]))}});
  run.artifacts={ok:true,after:[],subject:'test'};
  const out=mkdtempSync(join(tmp,'native-'));
  assert.equal(finish({suite,run,out,action:'auto',inputs:{},after:{}}),0);
  const page=readFileSync(join(out,'index.html'),'utf8');
  assert.match(page,/跨项目 QA 知识库/);
  assert.equal(json(join(out,'knowledge-summary.json')).ok,true);
  assert.equal(cli('audit',join(out,'run.json')).ok,true);
  const bad=structuredClone(run);
  bad.id='other-run';delete bad.plan.knowledge;
  const dir=mkdtempSync(join(tmp,'missing-'));
  assert.equal(finish({suite,run:bad,out:dir,action:'auto',inputs:{},after:{}}),0);
  assert.equal(json(join(dir,'knowledge-summary.json')).retrieval,'missing');
  assert.throws(()=>cli('audit',join(dir,'run.json')));
});

test('first run without an optional knowledge store needs no session or files',()=>{
  const empty=mkdtempSync(join(tmp,'fresh-home-'));
  const run=(...args)=>spawnSync(process.execPath,[join(import.meta.dirname,'knowledge-cli.mjs'),...args],
    {env:{...process.env,HOME:empty,USERPROFILE:empty},windowsHide:true,encoding:'utf8'});
  const trial=run('begin',empty,'--build','offline');
  assert.equal(trial.status,2,trial.stderr);
  const result=JSON.parse(trial.stdout);
  assert.equal(result.retrieval,'unavailable');
  assert.match(result.reason,/No local knowledge store configured/);
  assert.equal(result.session,undefined);
  assert.deepEqual(JSON.parse(run('pending').stdout),{sessions:[]});
  assert.deepEqual(readdirSync(empty),[]);
});

test('verify checks an explicitly declared run receipt without weakening byte and section checks',()=>{
  const project='receipt-demo', dir=mkdtempSync(join(tmp,'receipt-'));
  mkdirSync(join(dir,'qa'));
  const run={schema:1,id:'round-1',project,build:'build-1',rows:[{id:'SAVE',status:'fail'}]};
  const file=join(dir,'run.json'), map=join(dir,'qa','knowledge-links.json');
  const key=digest(JSON.stringify(run));
  const local={project,files:{[key]:'run.json'},links:[],pending:[]};
  const verify=()=>cli('verify',dir);
  writeFileSync(file,JSON.stringify(run,null,2)+'\n');
  put(map,local);
  assert.throws(verify,/Source drift/);
  local.digestModes={[key]:'run-json-v1'};
  put(map,local);
  assert.throws(verify,/receipt/i); // not ingested yet
  ingest(root,run);
  assert.equal(verify().files,1);
  writeFileSync(file,JSON.stringify(run,null,4)+'\r\n');
  assert.equal(verify().files,1);
  put(file,{...run,build:'different'});
  assert.throws(verify);
  put(file,run);
  put(map,{...local,project:'other'});
  assert.throws(verify);
  put(map,{...local,digestModes:{[key]:'guess'}});
  assert.throws(verify);
  put(map,{...local,sections:{[key]:'exported'}});
  assert.throws(verify);
  put(map,{...local,digestModes:{}});
  assert.equal(verify().files,1);
});

test('reviewed bindings count local and foreign adoption only for a matching executed case',async()=>{
  const {registerSuite,usageAudit}=await import('./knowledge.mjs');
  const feature={id:'DOC',title:'File',entries:['edit'],sources:['a.js'],related:[]};
  const item={id:'NEW',title:'Reopen',priority:'P1',feature:'DOC',driver:'local',
    tests:['submit-new'],steps:['save','reload'],expect:'same document'};
  const run=async(project,...statuses)=>{
    const suite=registerSuite({schema:1,project,features:[feature],cases:[item],bugs:[]});
    const r=await runSuite(suite,{build:'build1',entries:['edit'],tests:item.tests,repeat:statuses.length,
      drivers:{local:(_,{index})=>new Map([['NEW',{status:statuses[index],reason:'reload',evidence:'demo.json'}]])}});
    r.artifacts={ok:true,after:[]};r.drift=[];
    ingest(root,r);
    return r;
  };
  await run('EditorA','fail');
  const candidate=inspectStore(root).queue.find(c=>c.project===digest('EditorA')).id;
  const {pattern:{id}}=review(root,{candidate,reviewed:true,action:'promote',origin:'product',
    category:'Group 1',priority:'P1',tags:['file'],title:'Stale file',test:'Save and reopen',expect:item.expect,scope:'editor'});
  const file=join(root,'schemas/profiles.json'), before=json(file);
  try {
    for(const [project,statuses,attempted,foreign,featureId='DOC',name='submit-new'] of [
      ['EditorA',['pass'],1,0],['EditorB',['pass'],1,1],['EditorB',['blocked'],0,0],
      ['EditorA',['pass','fail'],1,0],['EditorB',['fail'],1,1],
      ['EditorA',['pass'],0,0,'OTHER'],['EditorB',['pass'],0,0,'DOC','wrong-test']
    ]){
      put(file,{[digest(project)]:{adapt:{[id]:{feature:featureId,test:'Save',expect:item.expect,
        binding:{caseId:item.id,testName:name}}}}});
      const r=await run(project,...statuses);
      const hit=r.plan.knowledge.items.find(x=>x.id===id);
      assert.deepEqual(hit.cases,featureId==='DOC'&&name==='submit-new'?['NEW']:[]);
      const audit=usageAudit(root,r);
      assert.deepEqual([audit.ok,audit.attempted,audit.foreignAttempted],[true,attempted,foreign]);
      assert.equal(ingest(root,r).duplicate,true);
    }
    const db=catalog(root), p=db.patterns.find(p=>p.id===id);
    db.evidence[p.sources[0]].cases=['NEW'];
    db.profiles[digest('EditorA')]={adapt:{[id]:{feature:'DOC',binding:{caseId:'NEW',testName:'submit-new'}}}};
    const plan=recommend(db,{project:'EditorA',features:[feature],cases:[item]},{ids:['NEW'],effective:'full'});
    assert.deepEqual(plan.items.find(x=>x.id===id).cases,['NEW']);
  } finally {put(file,before);}
});
