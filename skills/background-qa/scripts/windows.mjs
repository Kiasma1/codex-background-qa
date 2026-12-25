import { randomUUID } from 'node:crypto';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join } from 'node:path';
import { realpathSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, realpath, stat, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { childEnvironment, digest, inWorkspace, openWorkspaceClient, requireState as ok, serverSHA } from './workspace.mjs';

const keys = new Set('enter tab escape up down left right backspace space home end'.split(' '));
const shortcuts = new Set(['ctrl+a','ctrl+z','ctrl+y','ctrl+f','ctrl+l','ctrl+b','ctrl+i','ctrl+s']);
const int = x => Number.isInteger(x) && x>=0;
const string = (s,n) => typeof s==='string' && s.length>0 && s.length<=n && !/[\u0000-\u001f]/.test(s);

export function validate(plan, flags) {
  ok(flags.every(f=>['--isolated-app','--allow-model'].includes(f)) && flags.includes('--isolated-app'),
    'Need --isolated-app after checking test instance isolation');
  ok(plan && Object.keys(plan).every(k=>['exe','sha256','args','steps','vision'].includes(k)), 'Unknown plan fields');
  ok(string(plan.exe,512) && /^[a-z]:\\[^:"*?<>|]+\.exe$/i.test(plan.exe) &&
    !/\\WindowsApps\\|\\Windows\\System32\\|\\Windows\\SysWOW64\\/i.test(plan.exe) &&
    !/^(cmd|pwsh|powershell|mshta|explorer|rundll32|node|python[\d.]*|wscript|cscript|reg|regedit|conhost|wt|bash|wsl|chrome|msedge|firefox|agent-workspace-windows)\.exe$/i.test(plan.exe.split('\\').pop()),
    'Use an absolute path to the trusted, classic test EXE');
  ok(typeof plan.sha256==='string' && /^[0-9a-f]{64}$/i.test(plan.sha256),'Missing test build SHA-256');
  plan.args ??= [];
  plan.steps ??= [];
  ok(Array.isArray(plan.args) && plan.args.length<=12 && plan.args.every(s=>string(s,512) && !/["%]|:\/\/|^\\\\/.test(s)), 'Unsafe app arguments');
  ok(Array.isArray(plan.steps) && plan.steps.length<=24,'Up to 24 steps per run');
  for (const step of plan.steps) {
    ok(Array.isArray(step),'Expected step array');
    const [op,a,b]=step;
    const valid = (op==='tap' && step.length===3 && int(a) && int(b)) ||
      (op==='key' && step.length===2 && (keys.has(a)||shortcuts.has(a))) ||
      (op==='type' && step.length===2 && string(a,500)) ||
      (op==='wait' && step.length===2 && int(a) && a<=3000);
    ok(valid,'Unsupported operation, input or shortcut');
  }
  ok(flags.includes('--allow-model')===Boolean(plan.vision),'Vision needs both a goal/check and explicit --allow-model');
  if (plan.vision) {
    ok(string(plan.vision.goal,1200) && string(plan.vision.check,800),'Specify a goal and an independent visual assertion');
    ok(['BASE_URL','NAME','FAMILY','API_KEY'].every(k=>process.env['MIDSCENE_MODEL_'+k]?.trim()),'Explicit model configuration missing');
  }
  return plan;
}

export async function drive({guard,target,invoke}, plan, evidenceDir, signal, events) {
  let count=0, last, actions=0;
  const image=async()=>{
    ok(count<48,'Image budget exhausted');
    const w=await guard();
    const s=await invoke('workspace_screenshot_window',target);
    ok(s.scale===1 && Array.isArray(s.notes) && s.notes.length===0 &&
      s.width===w.width && s.height===w.height && Buffer.isBuffer(s.png) && s.png.length>32 &&
      s.png.subarray(0,8).toString('hex')==='89504e470d0a1a0a' &&
      s.png.readUInt32BE(16)===s.width && s.png.readUInt32BE(20)===s.height,'Blank, resized or invalid capture');
    const file=String(++count).padStart(3,'0')+'.png';
    await writeFile(join(evidenceDir,file),s.png,{flag:'wx'});
    events.push({capture:file,width:s.width,height:s.height});
    last=s;
    return {png:s.png,width:s.width,height:s.height};
  };
  const action=async(op,a,b,vision=false)=>{
    ok(++actions<=36,'Total action budget exhausted');
    const w=await guard();
    ok(last && w.width===last.width && w.height===last.height,'Window resized; capture again');
    if(op==='tap') {
      ok(int(a)&&int(b)&&a<w.width&&b<w.height,'Tap outside window');
      await invoke('workspace_click_window',{...target,x:a,y:b,button:1,count:1});
    } else if(op==='key') {
      ok(keys.has(a)||(!vision&&shortcuts.has(a)),'Unsupported key');
      await invoke('workspace_key_window',{...target,key:a});
    } else if(!vision && op==='type') {
      await invoke('workspace_type_window',{...target,text:a});
    } else if(!vision && op==='wait') {
      await sleep(a,undefined,{signal});
    } else throw Error('Unsupported action');
    events.push({op, ...(op==='type'?{chars:a.length}:{value:a,y:b})});
    await sleep(180,undefined,{signal});
  };
  await image();
  for (const [op,a,b] of plan.steps) { await action(op,a,b); await image(); }
  if (plan.vision) {
    const {runVision}=await import('./vision.mjs');
    const result=await runVision({...plan.vision,capture:image,tap:(x,y)=>action('tap',x,y,true),
      key:k=>action('key',k,undefined,true),signal,evidenceDir});
    await image();
    ok(result.passed===true,'Vision result not confirmed');
    return {status:'visual-assertion-passed',actions:result.actions};
  }
  return {status:'evidence-only',captures:count};
}

export async function verifiedServer() {
  const root=process.env.BGQA_RUNTIME || join(homedir(),'.background-qa');
  const exe=process.env.BGQA_WORKSPACE_EXE || join(root,'agent-workspace-windows.exe');
  ok(process.platform==='win32' && isAbsolute(exe) && !exe.startsWith('\\\\'),'Requires a local Windows runtime');
  ok((await stat(exe)).size===7724032 && await digest(exe)===serverSHA,'Workspace binary does not match v0.3.0');
  return exe;
}

export async function verifiedBuild(plan,exe) {
  const resolved=await realpath(plan.exe);
  ok(resolved.toLowerCase()===plan.exe.toLowerCase() && (await digest(resolved))===plan.sha256.toLowerCase(),
    'Test path or build hash changed');
  const env=childEnvironment();
  const ps=join(env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
  const busy=execFileSync(ps,['-NoLogo','-NoProfile','-NonInteractive','-Command',
    '[Diagnostics.Process]::GetProcessesByName($env:BGQA_TARGET_NAME).Length'],{
    env:{...env,BGQA_TARGET_NAME:basename(resolved,'.exe').replace(/\.exe$/i,'')},cwd:dirname(exe),
    timeout:25000,windowsHide:true,encoding:'utf8'}).trim();
  ok(busy==='0','Existing process or unable to confirm a fresh app instance');
  return resolved;
}

async function main([file,...flags]) {
  if (file==='doctor') { await verifiedServer(); console.log('Verified workspace v0.3.0 digest only'); return; }
  ok(file && (await stat(file)).size<65536,'Use windows.mjs plan.json --isolated-app [--allow-model]');
  const plan=validate(JSON.parse((await readFile(file,'utf8')).replace(/^\uFEFF/,'')),flags);
  const exe=await verifiedServer();
  const resolved=await verifiedBuild(plan,exe);
  const id='qa-'+randomUUID().replaceAll('-','');
  const out=await mkdtemp(join(tmpdir(),'bgqa-win-')), workdir=join(out,'fixture');
  await mkdir(workdir);
  const permissions=join(out,'permissions.json');
  await writeFile(permissions,JSON.stringify({apps:[resolved]}),{flag:'wx'});
  const log={id,sha256:plan.sha256,events:[],status:'incomplete'};
  console.log(JSON.stringify({id,evidenceDir:out}));
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),180000);
  for(const sig of ['SIGINT','SIGTERM']) process.once(sig,()=>controller.abort());
  process.chdir(out);
  try {
    const client=openWorkspaceClient(exe,permissions,out);
    const result=await inWorkspace(client,id,plan,workdir,
      ctx=>drive(ctx,plan,out,controller.signal,log.events),controller.signal);
    Object.assign(log,result);
    console.log(JSON.stringify(result));
  } finally {
    clearTimeout(timer);
    await writeFile(join(out,'run.json'),JSON.stringify(log,null,2),{flag:'wx'});
  }
}
if (import.meta.main ?? (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)))) {
  main(process.argv.slice(2)).catch(e=>{ console.error('BLOCKED:',e.message);process.exitCode=1; });
}
