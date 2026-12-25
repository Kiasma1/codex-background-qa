// Single, synthetic TypeX text round-trip. No attachment to existing processes or documents.
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, realpath, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { validate, verifiedBuild, verifiedServer } from './windows.mjs';
import { childEnvironment, inWorkspace, openWorkspaceClient, requireState as ok } from './workspace.mjs';

const scripts=dirname(fileURLToPath(import.meta.url));
const nonce=()=>randomUUID().replaceAll('-','');
const seed='QA-051';
export function checkPlan(p, flags) {
  const plan=validate(p,flags);
  const [[op,text]=[]]=plan.steps;
  ok(/\\TypeX\.exe$/i.test(plan.exe) && !plan.args.length && !plan.vision &&
     plan.steps.length===1 && op==='type' && text.isWellFormed() &&
     !/[\p{Cc}\p{Co}\u2028\u2029]/u.test(text),'Use a single printable TypeX type step, no args or vision');
  return plan;
}

export function pickDocument(windows,pid,name) {
  let doc;
  for(const w of windows) {
    if(!w.visible) continue;
    if(w.pid!==pid || w.minimized) throw Error('Foreign or minimized window');
    if(w.class==='Winit Thread Event Target' && !w.title && w.width<=64 && w.height<=64) continue;
    if(['UAC_InputIndicatorOverlayWnd','UAC Input Indicator'].includes(w.class) &&
       w.width<=96 && w.height<=96) continue;
    ok(!doc && w.class==='Window Class' && w.width>=380 && w.height>=300 &&
       w.width*w.height<=16000000,'Unexpected window or dialog');
    // An untitled window may appear before TypeX opens its command-line argument.
    doc=w;
  }
  if(doc && (doc.title===name+' - TypeX' || doc.title===name+' • - TypeX')) {
    return doc;
  }
}

async function optionalJson(path) {
  try { return JSON.parse(await readFile(path,'utf8')); }
  catch(e) { if(e.code!=='ENOENT') throw e; }
}

export async function observeSave(readState, pause, log) {
  log.saveChecks=[];
  for(let i=0;i<24;i++) {
    await pause();
    const state=await readState();
    log.saveChecks.push(state);
    log.history=state.history;
    log.saved=state.bytes&&state.draftCleared&&state.cleanTitle;
    if(log.saved&&log.history)return;
  }
  const final=log.saveChecks.at(-1);
  if(final.cleanTitle||final.bytes||final.history) log.failedAssertion='saved bytes, history, draft or title diverged';
  throw Error('Save, history or draft cleanup mismatch');
}

async function round({plan,exe,out,doc,python,legacy,signal},reopen,log) {
  const id='qa-'+nonce(), dir=join(out,reopen?'reopen':'input'), name=basename(doc);
  const work=join(dir,'fixture'), profile=join(work,'profile'), perm=join(dir,'permissions.json');
  const expected=seed+plan.steps[0][1];
  await mkdir(dir);await mkdir(work);await mkdir(profile);
  await writeFile(join(profile,'settings.json'),'{"history":true}',{flag:'wx'});
  await writeFile(perm,JSON.stringify({apps:[plan.exe]}),{flag:'wx'});
  await verifiedBuild(plan,exe);
  const raw=openWorkspaceClient(exe,perm,dir);
  const preview=async()=> (await raw.call('workspace_stop',{id,dry_run:true})).would_stop;
  log.id=id;
  const client={...raw,async call(tool,args) {
    if(tool==='workspace_launch_app') {
      const p=await preview();
      ok(!p.apps_running.length && p.job_processes.length===1,'Unexpected job before launch');
      log.daemon=p.job_processes;
    }
    const r=await raw.call(tool,args);
    if(tool==='workspace_launch_app') {
      log.pid=r.app.pid;
      log.firstClass=r.window?.class;
    }
    if(tool==='workspace_stop' && !args.dry_run) {
      for(let i=0;i<15;i++) {
        await sleep(100);
        const p=await preview(), s=await raw.call('workspace_status',{id});
        if(!s.live && !p.job_processes.length && !p.apps_running.length) { log.closed=true;break; }
      }
      ok(log.closed,'Could not confirm cleanup of '+id);
    }
    return r;
  }};
  await inWorkspace(client,id,{...plan,args:[doc]},work,async({guard,target,invoke})=>{
    const first=await guard();
    log.window={...target,width:first.width,height:first.height,title:first.title};
    const verify=async()=>{
      const p=await preview();
      ok(p.job_processes.includes(target.pid) && p.apps_running.length===1 &&
         p.apps_running[0].pid===target.pid,'Job ownership changed');
      const w=await guard();
      ok(w.width===first.width && w.height===first.height,'Editor resized');
      return w;
    };
    const draft=join(profile,'draft-0.json');
    const initial=reopen?expected:seed;
    const diskIs=async s=>(await readFile(doc)).equals(Buffer.from(s));
    await sleep(550);
    const settings=await optionalJson(join(profile,'settings.json'));
    ok((await verify()).title===name+' - TypeX' && settings?.recent?.includes(doc) &&
       await realpath(join(profile,'session-0.lock')) && await diskIs(initial) &&
       !(await optionalJson(draft)),'Isolated document not ready');
    const key=async key=>{
      await verify();
      await invoke('workspace_key_window',{...target,key});
      await sleep(250,undefined,{signal});
    };
    // End stops at the first soft wrap. From a fresh profile Home identifies offset zero.
    await key(reopen?'home':'end');
    // A new profile prepending a sentinel proves the entire buffer was reopened from disk.
    const text=reopen?'!':plan.steps[0][1], w=await verify();
    ok(w.title===name+' - TypeX','Dirty before input');
    if(legacy) await invoke('workspace_type_window',{...target,text});
    else execFileSync(python,['-I','-S','-B','-X','utf8',join(scripts,'typex_input.py')],{
      input:JSON.stringify({...target,desktop:'agentws-'+id,exe:plan.exe,title:w.title,text}),
      windowsHide:true,timeout:4500,cwd:scripts,env:childEnvironment(),stdio:['pipe','pipe','pipe']
    });
    const want=reopen?'!'+expected:expected;
    for(let i=0;i<24;i++) {
      await sleep(220,undefined,{signal});
      const v=await optionalJson(draft);
      if(v) {
        log.draft=v.text;
        break;
      }
    }
    log.beforeSaveIntact=await diskIs(initial);
    if(!log.beforeSaveIntact) log.failedAssertion='disk changed before save';
    ok(log.beforeSaveIntact && log.draft===want && (await verify()).title===name+' • - TypeX',
       'Draft mismatch or premature save; never retry in place');
    if(!reopen) {
      await key('ctrl+s');
      // The file can be durable before Winit refreshes the dirty indicator.
      // Poll the complete observation. Never send a second save.
      await observeSave(async()=>{
        const history=await optionalJson(join(profile,'local-versions.json'));
        return {bytes:await diskIs(expected),draftCleared:!(await optionalJson(draft)),
          cleanTitle:(await verify()).title===name+' - TypeX',
          history:[seed,expected].every(s=>history?.some(v=>v.path===doc && v.doc.text===s))};
      },()=>sleep(180,undefined,{signal}),log);
    }
    log.matched=true;
  },signal,{pick:(windows,pid)=>pickDocument(windows,pid,name)});
}

async function main([file,...flags]) {
  const usage='node scripts/typex.mjs plan.json --isolated-app [--legacy]';
  if(file==='--help') {
    console.log(usage+'\nOne synthetic ["type","中文"] step. No args or user documents. See references/windows.md.');
    return;
  }
  ok(file && (await stat(file)).size<65536,usage);
  const legacy=flags.includes('--legacy');
  const plan=checkPlan(JSON.parse((await readFile(file,'utf8')).replace(/^\uFEFF/,'')),
    flags.filter(f=>f!=='--legacy'));
  const exe=await verifiedServer();
  const python=process.env.BGQA_PYTHON || join(process.env.LOCALAPPDATA,'Programs','Python','Python312','python.exe');
  if(!legacy) ok(/^[a-z]:\\/i.test(python) && basename(python).toLowerCase()==='python.exe' &&
    (await realpath(python)).toLowerCase()===python.toLowerCase(),'Need a trusted local Python 3 executable');
  const out=await mkdtemp(join(tmpdir(),'bgqa-typex-')), doc=join(out,'QA-'+nonce()+'.md');
  ok(/^[a-z]:\\/i.test(doc) && (await realpath(out)).toLowerCase()===out.toLowerCase(),'Need a local test directory');
  await writeFile(doc,seed,{flag:'wx'});
  const controller=new AbortController(), timer=setTimeout(()=>controller.abort(),90000);
  for(const sig of ['SIGINT','SIGTERM']) process.once(sig,()=>controller.abort());
  const log={sha256:plan.sha256,doc,method:legacy?'legacy':'winit',input:{},reopen:{},passed:false};
  console.log(JSON.stringify({evidenceDir:out}));
  try {
    const args={plan,exe,out,doc,python,legacy,signal:controller.signal};
    await round(args,false,log.input);
    await round(args,true,log.reopen);
    const intact=(await readFile(doc)).equals(Buffer.from(seed+plan.steps[0][1]));
    if(!intact) log.reopen.failedAssertion='reopen changed saved file';
    ok(intact,'Reopen changed saved file');
    log.passed=true;
    console.log('Verified draft, saved UTF-8, history and reopen');
  } catch(e) {
    log.error=e.message;
    throw e;
  } finally {
    clearTimeout(timer);
    await writeFile(join(out,'run.json'),JSON.stringify(log,null,2),{flag:'wx'});
  }
}
if (import.meta.main ?? (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)))) {
  main(process.argv.slice(2)).catch(e=>{console.error('BLOCKED:',e.message);process.exitCode=1;});
}
