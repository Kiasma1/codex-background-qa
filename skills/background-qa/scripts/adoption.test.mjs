// Every CLI invocation runs in an isolated, synthetic user profile without backups.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {existsSync,mkdtempSync,readFileSync,readdirSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {adoptionStats,validSkipped} from './adoption.mjs';
import {reconcile} from './knowledge-backup.mjs';

const digest=x=>createHash('sha256').update(x).digest('hex');
const read=path=>JSON.parse(readFileSync(path,'utf8'));
const write=(path,value)=>writeFileSync(path,JSON.stringify(value));
const executed={id:'save',pattern:'K-SAVE',status:'pass',expect:'persisted',evidence:'private observation'};
const omitted={pattern:'K-OTHER',reason:'no-binding'};
function store(t) {
  const home=mkdtempSync(join(tmpdir(),'qa-adoption-')),root=join(home,'db');
  t.after(()=>rmSync(home,{recursive:true,force:true}));
  const cli=(...args)=>JSON.parse(execFileSync(process.execPath,[join(import.meta.dirname,'knowledge-cli.mjs'),...args],
    {env:{...process.env,HOME:home,USERPROFILE:home},windowsHide:true,stdio:['ignore','pipe','pipe'],encoding:'utf8'}));
  cli('init',root);
  const category=read(join(root,'schemas','taxonomy.json')).categories[0];
  const evidence={},patterns=[];
  for(const [id,level] of [['K-SAVE','L1'],['K-OTHER','L2']]){
    const key=digest(id);
    evidence[key]={project:digest('other'),ref:key,cases:[],verifiedCases:[],assets:[key],level};
    patterns.push({id,tags:['save'],title:id,category,priority:'P1',level,origin:'product',
      test:'save '+id,expect:'retained',scope:'example',sources:[key]});
  }
  write(join(root,'patterns','history.json'),patterns);
  write(join(root,'evidence','history.json'),evidence);
  const input=join(home,'checks.json');
  const begin=()=>cli('begin',home,'--build','v1','--tags','save');
  const finish=(session,skipped,checks=[executed])=>{
    write(input,{build:'v1',reviewed:true,checks,skipped});
    return cli('finish',session,input);
  };
  return {home,root,cli,begin,finish};
}

test('adoption excludes stale, unstable or missing flags from stable totals and preserves unknown reasons',()=>{
  const patterns=[{id:'K-AAA',level:'L1'},{id:'K-BBB',level:'L3'}];
  const row={hits:['K-AAA','K-BBB'],attempted:['K-AAA'],foreignAttempted:['K-AAA']};
  const usage=[{...row,stable:true,stale:false,skipped:[{pattern:'K-BBB',reason:'equivalent-test'}]},
    {...row,stable:true,stale:true},{...row,stable:false,stale:false},
    {...row,stable:true,foreignAttempted:undefined,legacyField:1},{...row,stale:false}];
  const {adoption:a,stats}=adoptionStats(patterns,usage);
  assert.deepEqual([a.stableRuns,a.staleRuns,a.unstableRuns,a.unknownRuns],[1,1,1,2]);
  assert.deepEqual([a.hits,a.attempted,a.stableAttempted,a.staleAttempted,a.unstableAttempted,a.unknownAttempted],
    [10,5,1,1,1,2]);
  assert.deepEqual([a.foreignAttempted,a.unknownForeignRuns],[4,1]);
  assert.deepEqual([a.skipped['equivalent-test'],a.skipped.unknown],[1,4]);
  assert.equal(a.byLevel.L1.stableAttempted,stats['K-AAA'].stableAttempted);
  assert.deepEqual(a.byLevel.L3.skipped,stats['K-BBB'].skipped);
  assert.equal(a.byLevel.L4.patterns,0);
});

test('invalid omissions never seal a session and corrected input can complete and replay',t=>{
  const {home,root,cli,begin,finish}=store(t),{session}=begin();
  const receipt=join(home,'.background-qa','qa-'+session+'.receipt');
  for(const skipped of [null,{},[null],[omitted,omitted],[{...omitted,pattern:'K-UNKNOWN'}],
    [{...omitted,reason:'private note'}],[{...omitted,raw:'private observation'}],[{...omitted,pattern:'K-SAVE'}]]){
    assert.throws(()=>finish(session,skipped),/Invalid skipped/);
    assert.equal(existsSync(receipt),false);
    assert.deepEqual(readdirSync(join(root,'usage')),[]);
  }
  const result=finish(session,[omitted]);
  assert.equal(result.stableAttempted,1);
  assert.deepEqual(result.skipped,[omitted]);
  assert.equal(result.unknownSkipped,0);
  assert.equal(cli('retry',session).duplicate,true);
  assert.deepEqual(cli('audit',session).skipped,[omitted]);
  assert.equal(cli('check').adoption.skipped['no-binding'],1);
  const stats=cli('stats');
  assert.equal(stats.stats['K-OTHER'].skipped['no-binding'],1);
  assert.equal(stats.stats['K-SAVE'].stableAttempted,1);
  assert.equal(stats.runs,1);
  const saved=join(root,'usage',result.key+'.json');
  assert.doesNotMatch(readFileSync(saved,'utf8'),/private observation/);
  const target=join(home,'restored');
  cli('restore',cli('backup').path,target);
  assert.deepEqual(cli('stats','--root',target).adoption,stats.adoption);
});

test('pre-upgrade usage stays immutable with unknown stability, foreign adoption and skipped reasons',t=>{
  const {root,cli,begin,finish}=store(t),{session}=begin();
  const {key}=finish(session,undefined);
  const file=join(root,'usage',key+'.json'),event=read(file);
  assert.equal(Object.hasOwn(event,'skipped'),false);
  delete event.foreignAttempted;
  delete event.stale;
  event.legacyField=1;
  write(file,event);
  const audit=cli('audit',session),stats=cli('stats');
  assert.deepEqual([audit.foreignAttempted,audit.stableAttempted,audit.skipped,audit.unknownSkipped],[null,null,null,1]);
  assert.equal(stats.adoption.unknownForeignRuns,1);
  assert.equal(stats.adoption.unknownRuns,1);
  assert.equal(stats.adoption.skipped.unknown,1);
  assert.deepEqual(read(file),event);
});

test('offline retry stores skipped reasons once and counts only actual executions',t=>{
  const {root,home,cli,begin,finish}=store(t),{session}=begin();
  const cfg=join(home,'.background-qa','knowledge.json');
  write(cfg,{schema:1,root:join(home,'unavailable')});
  assert.throws(()=>finish(session,[omitted],[{...executed,pattern:'K-OTHER',status:'blocked'}]),/Receipt retained/);
  write(cfg,{schema:1,root});
  const result=cli('retry',session);
  assert.equal(result.attempted,0);
  assert.deepEqual(result.skipped,[omitted]);
  assert.equal(result.unknownSkipped,1);
  assert.equal(cli('retry',session).duplicate,true);
});

test('direct ingest rejects skipped executions before publishing candidates or usage',t=>{
  const {root,home,cli}=store(t),file=join(home,'run.json');
  const plan=cli('plan',home,'--tags','save');
  const run={schema:1,id:'r1',build:'v1',project:'demo',plan:{knowledge:plan},skipped:[omitted],
    rows:[{id:'ID',status:'flaky',pattern:'K-OTHER',evidenceHash:digest('evidence')}]};
  write(file,run);
  assert.throws(()=>cli('ingest',file),/Invalid skipped/);
  for(const kind of ['candidates','usage'])assert.deepEqual(readdirSync(join(root,kind)),[]);
  write(file,{...run,skipped:[{pattern:'K-SAVE',reason:'out-of-scope'}]});
  const saved=cli('ingest',file);
  assert.equal(cli('stats').stats['K-OTHER'].attempted,1);
  const path=join(root,'usage',saved.key+'.json');
  write(path,{...read(path),skipped:[omitted]});
  assert.throws(()=>cli('check'),/Invalid skipped/);
});

test('backup validates the closed vocabulary and rejects raw fields before contacting a remote',()=>{
  const hits=['K-OTHER'];
  for(const reason of ['not-applicable','environment-blocked','equivalent-test','no-binding','out-of-scope']){
    assert.equal(validSkipped([{pattern:'K-OTHER',reason}],hits,[]),true);
  }
  const path='usage/'+digest('test')+'.json';
  const validate=skipped=>{
    const event={schema:1,hits,attempted:[],stable:true,stale:false,candidates:[],skipped};
    reconcile({repository:'synthetic/private'}, {content:[[path,event]],receipt:digest('snapshot')}, null, ()=>{throw Error('mock reached');});
  };
  assert.throws(()=>validate([omitted]),/mock reached/);
  assert.throws(()=>validate([{...omitted,description:'extra'}]),/unsafe-data/);
  assert.throws(()=>validate([{...omitted,reason:'free text'}]),/unsafe-data/);
});
