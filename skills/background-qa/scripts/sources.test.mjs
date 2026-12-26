// Fresh home, local-only projects and synthetic observations. No Git or credential access.
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdirSync,mkdtempSync,readFileSync,readdirSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {runSuite,saveRun} from './regression.mjs';
import {catalog,digest,ingest,json,review,inspectStore} from './knowledge.mjs';
import {inspectProofs} from './export.mjs';

function fixture(t) {
  const home=mkdtempSync(join(tmpdir(),'qa-source-'));
  t.after(()=>rmSync(home,{recursive:true,force:true}));
  const root=join(home,'db');
  const cli=(...args)=>JSON.parse(execFileSync(process.execPath,[join(import.meta.dirname,'knowledge-cli.mjs'),...args],
    {env:{...process.env,USERPROFILE:home,HOME:home},cwd:home,encoding:'utf8',stdio:'pipe',windowsHide:true}));
  cli('init',root);
  const item={id:'SAVE',driver:'local',title:'Reopen',priority:'P1',feature:'DOC',steps:['edit','save'],expect:'updated'};
  const run=async(project,build,status,contract)=>{
    const dir=join(home,project),out=join(dir,build);
    mkdirSync(out,{recursive:true});
    mkdirSync(join(dir,'qa'),{recursive:true});
    writeFileSync(join(dir,'qa','features.json'),JSON.stringify({project}));
    const suite={schema:1,project,cases:[item],bugs:[],features:[{id:'DOC',title:'file',entries:['save'],sources:['doc.js'],related:[]}]};
    const r=await runSuite(suite,{build,contract,entries:['save'],tests:[],drivers:{local:([c],{id})=>{
      saveRun(join(out,'proof.json'),{project,build,runId:id,suiteHash:digest(JSON.stringify(suite)),status,
        oracle:digest(JSON.stringify([c,contract?.(c)])),caseId:'SAVE',attemptIndex:0,expected:c.expect,
        actual:status==='pass'?'updated':'old'});
      return new Map([['SAVE',{status,reason:'reopened',evidence:'proof.json'}]]);
    }}});
    const db=catalog(root);
    r.plan.knowledge={version:db.version,items:db.patterns.map(x=>({id:x.id,cases:[]}))};
    r.artifacts={ok:true,after:[]};r.drift=[];
    r.proofs=inspectProofs(out,suite,r,{contract});
    saveRun(join(out,'run.json'),r);
    ingest(root,r);
    return dir;
  };
  return {root,home,cli,run};
}

test('source preview, stable red-green pair, replay, independent L4, index and snapshot round-trip',async t=>{
  const {root,home,cli,run}=fixture(t);
  await run('Seed','base','fail');
  const candidate=inspectStore(root).queue[0].id;
  const rec=review(root,{candidate,reviewed:true,action:'promote',category:catalog(root).tax.categories[0],
    priority:'P1',origin:'product',tags:['file'],title:'Lost save',test:'Save and reopen',expect:'updated',scope:'editor'});
  const target=rec.pattern.id, initial=cli('backup'), decision=join(home,'decision.json');
  const submit=(project,extra={},...args)=>{
    writeFileSync(decision,JSON.stringify({target,project,caseId:'SAVE',before:'red/run.json',after:'green/run.json',
      reviewed:true,reviewer:'local reviewer',samePattern:true,level:'L3',...extra}));
    return cli('add-evidence',decision,join(home,project),...args);
  };
  const apply=(project,extra={})=>submit(project,extra,'--apply',submit(project,extra).preview);
  await run('Seed','red','fail');
  await run('Seed','green','pass');
  assert.throws(()=>submit('Seed'),/Missing project link/);
  await run('Reversed','green','pass');
  await new Promise(resolve=>setTimeout(resolve,15));
  await run('Reversed','red','fail');
  assert.throws(()=>submit('Reversed'),/chronological/);
  const a=await run('First','red','fail');
  await run('First','green','pass');
  const preview=submit('First');
  assert.equal(preview.level,'L3');
  assert.deepEqual(readdirSync(join(a,'qa')),['features.json']);
  assert.equal(catalog(root).additions.length,0);
  assert.throws(()=>submit('First',{},'--apply','stale'),/preview/);
  for(const patch of [{reviewer:''},{reviewed:false},{samePattern:false},{caseId:'BAD'},
    {before:'../Seed/base/run.json'},{after:'red/run.json'},{level:'L4'}])assert.throws(()=>submit('First',patch));
  await run('First','changed','pass',()=>({revision:2}));
  assert.throws(()=>submit('First',{after:'changed/run.json'}),/oracle/);
  const proof=join(a,'green','proof.json'),bytes=readFileSync(proof);
  writeFileSync(proof,'{}');
  assert.throws(()=>submit('First',{},'--apply',preview.preview),/摘要/);
  writeFileSync(proof,bytes);
  const added=apply('First');
  assert.equal(added.level,'L3');
  assert.equal(apply('First').duplicate,true);
  assert.equal(catalog(root).patterns[0].sources.length,2);
  assert.equal(cli('verify',a).links,1);
  const b=await run('Second','red','fail');
  await run('Second','green','pass');
  assert.equal(apply('Second',{after:undefined,level:'L2'}).level,'L3');
  const links=join(b,'qa','knowledge-evidence');
  const previous=join(links,readdirSync(links)[0]), content=readFileSync(previous);
  const expected=submit('Second');
  writeFileSync(previous,JSON.stringify({...json(previous),before:'missing/run.json'}));
  const baseline=catalog(root).version;
  assert.throws(()=>submit('Second',{},'--apply',expected.preview));
  assert.equal(catalog(root).version,baseline);
  assert.equal(cli('search',target)[0].level,'L3');
  writeFileSync(previous,content);
  assert.equal(apply('Second').level,'L4');
  assert.equal(cli('verify',b).links,2);
  assert.equal(cli('search',target)[0].level,'L4');
  const current=cli('backup'), copy=join(home,'restore');
  assert.equal(cli('restore',current.path,copy).indexed,1);
  assert.equal(json(join(copy,'archive',current.receipt+'.json')).receipt,current.receipt);
  assert.equal(cli('search',target,'--root',copy)[0].level,'L4');
  assert.equal(catalog(copy).reviews.size,1);
  assert.equal(catalog(copy).additions.length,3);
  assert.equal(catalog(copy).version,catalog(root).version);
  assert.doesNotMatch(readFileSync(current.path,'utf8'),/local reviewer|red\/run|green\/run|First|Second/);
  const historical=join(home,'old-copy');
  cli('restore',initial.path,historical);
  assert.equal(catalog(historical).patterns[0].level,'L1');
  const missing=json(current.path);
  missing.content=missing.content.filter(([path,obj])=>!path.startsWith('usage/')||obj.project!==digest('Second'));
  missing.receipt=digest(JSON.stringify(missing.content));
  const damaged=join(home,'missing-usage.json');
  saveRun(damaged,missing);
  assert.throws(()=>cli('restore',damaged,join(home,'incomplete')),/source receipts/);
  const file=join(copy,'patterns','E-'+added.key+'.json');
  writeFileSync(file,JSON.stringify({...json(file),comment:'private'}));
  assert.throws(()=>catalog(copy),/Invalid evidence/);
  writeFileSync(proof,'{}');
  assert.throws(()=>cli('verify',a));
});
