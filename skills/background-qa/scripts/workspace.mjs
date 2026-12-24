// Small MCP stdio client dedicated to the pinned hidden-workspace server.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

export const serverSHA = 'b440aa2344081d768ac0576df506e882475ba33566496c35ce8ba18a35de246e';
export async function digest(path) {
  const hash = createHash('sha256');
  for await (const b of createReadStream(path)) hash.update(b);
  return hash.digest('hex');
}

export function requireState(condition, reason) {
  if (!condition) throw Error(reason);
}

const tools = new Set(['workspace_doctor','mcp_permissions','mcp_control_state',
  'workspace_start','workspace_status','workspace_launch_app','workspace_screenshot_window',
  'workspace_click_window','workspace_type_window','workspace_key_window','workspace_stop']);

export function childEnvironment() {
  const env = Object.create(null);
  for (const k of ['SystemRoot','WINDIR','SystemDrive','LOCALAPPDATA','APPDATA','TEMP','TMP',
    'USERPROFILE','ProgramFiles','ProgramFiles(x86)','ProgramData','USERNAME','USERDOMAIN']) {
    if (process.env[k]) env[k] = process.env[k];
  }
  requireState(env.SystemRoot && env.LOCALAPPDATA, 'Windows session not available');
  env.PATH = [join(env.SystemRoot,'System32'),env.SystemRoot].join(';');
  return env;
}

export function openWorkspaceClient(exe, permissions, cwd) {
  const child = spawn(exe, ['mcp','--permissions',permissions], {
    cwd, windowsHide:true, shell:false, env:childEnvironment(), stdio:['pipe','pipe','ignore']
  });
  const pending = new Map();
  let seq = 0, closed = false;
  const send = msg => child.stdin.write(JSON.stringify({jsonrpc:'2.0',...msg})+'\n');
  function end() {
    closed = true;
    for (const {reject} of [...pending.values()]) reject(Error('Workspace transport closed'));
  }
  child.once('error',end);
  child.once('exit',end);
  child.stdin.on('error',end);
  child.stdout.on('error',end);
  const lines = createInterface({input:child.stdout,crlfDelay:Infinity});
  lines.on('line', line => {
    let x;
    try { x = JSON.parse(line); } catch { end(); return; }
    if (x?.method === 'ping' && x.id !== undefined) return send({id:x.id,result:{}});
    if (!x || x.method) return;
    const waiter = pending.get(x.id);
    if (!waiter) return;
    if (x.error || x.result?.isError) waiter.reject(Error('MCP rejected '+waiter.name));
    else waiter.resolve(x.result);
  });
  function request(method,params,ms=12000) {
    requireState(!closed,'Workspace transport unavailable');
    const id=++seq, name=params.name || method;
    return new Promise((resolve,reject)=>{
      const done = fn => value => { clearTimeout(timer); pending.delete(id); fn(value); };
      const timer = setTimeout(()=>done(reject)(Error('MCP timeout: '+name)),ms);
      pending.set(id,{resolve:done(resolve),reject:done(reject),name});
      send({id,method,params});
    });
  }
  return {
    async init() {
      const info=await request('initialize',{protocolVersion:'2025-06-18',capabilities:{},
        clientInfo:{name:'background-qa',version:'1.0.0'}});
      requireState(info?.capabilities?.tools,'No MCP tools');
      send({method:'notifications/initialized'});
    },
    async call(name,args={}) {
      requireState(tools.has(name),'Tool blocked');
      const r=await request('tools/call',{name,arguments:args},name==='workspace_launch_app'?30000:12000);
      const value=JSON.parse(r.content.find(v=>v.type==='text').text);
      const image=r.content.find(v=>v.type==='image' && v.mimeType==='image/png');
      if(image) value.png=Buffer.from(image.data,'base64');
      return value;
    },
    close() {
      lines.close();
      child.stdin.end();
      if(child.exitCode==null) setTimeout(()=>{ if(child.exitCode==null) child.kill(); },1500).unref();
      end();
    }
  };
}

// Keep the user's live pause state intact. The server is never asked to resume.
export async function inWorkspace(client, id, app, workdir, use, signal, typex) {
  const desktop='agentws-'+id, invoke=(name,p={})=>client.call(name,{id,...p});
  let owned=false, pid;
  async function active() {
    signal.throwIfAborted();
    requireState((await client.call('mcp_control_state')).mode==='active','Workspace paused or read-only');
  }
  try {
    await client.init();
    const permissions=await client.call('mcp_permissions');
    requireState(permissions.configured && permissions.restricted && permissions.apps?.length===1 &&
      permissions.apps[0]===app.exe.toLowerCase(),'App allowlist not enforced');
    const doctor=await client.call('workspace_doctor');
    requireState(doctor.version==='0.3.0' && doctor.ready && doctor.interactive_session &&
      /^default$/i.test(doctor.user_desktop),'Unsupported server, session or desktop');
    await active();
    const ws=await invoke('workspace_start',{acknowledge_hidden_workspace:true,open_viewer:false,purpose:'Disposable QA'});
    requireState(ws.id===id && ws.reused===false && ws.desktop===desktop,'New desktop not confirmed');
    owned=true;
    requireState(ws.viewer===null && ws.daemon==='running','Unexpected viewer or missing daemon');
    function verifyDesktop(status) {
      requireState(status.live && status.id===id && status.desktop===desktop &&
        status.user_desktop===doctor.user_desktop,'Desktop changed or inactive');
    }
    const initial=await invoke('workspace_status');
    verifyDesktop(initial);
    requireState(initial.apps.length===0 && initial.windows.length===0,'Workspace not empty');
    await active();
    const env=['HOME','USERPROFILE','APPDATA','LOCALAPPDATA','TMP','TEMP'].map(name=>({name,value:workdir}));
    if (typex) {
      requireState(/\\TypeX\.exe$/i.test(app.exe), 'Expected an isolated TypeX test');
      env.push({name:'TYPEX_DATA_DIR',value:join(workdir,'profile')});
    }
    const launch=await invoke('workspace_launch_app',{command:app.exe,args:app.args,
      cwd:workdir,software_render:false,wait_window_ms:10000,env});
    pid=launch.app.pid;
    requireState(Number.isInteger(pid) && pid>0 && launch.window?.pid===pid,
      'No first-party window; cannot control a redirected instance');
    let window_id=launch.window.window_id;
    if (typex) {
      // The first Winit window can be a 16x16 event target. Await the unique named document.
      window_id=undefined;
      let last;
      for(let i=0;i<40;i++) {
        await active();
        const s=await invoke('workspace_status');
        verifyDesktop(s);
        requireState(s.apps.length===1 && s.apps[0].pid===pid && s.apps[0].running,'Lost test app');
        const w=typex.pick(s.windows,pid);
        if(w && w.window_id===last?.window_id && w.width===last.width && w.height===last.height) {
          window_id=w.window_id; break;
        }
        last=w;
        await new Promise(resolve=>setTimeout(resolve,200));
      }
    }
    requireState(Number.isSafeInteger(window_id) && window_id>0,'No stable application window');
    const target={window_id,pid};
    async function guard() {
      await active();
      const status=await invoke('workspace_status');
      verifyDesktop(status);
      const w=typex ? typex.pick(status.windows,pid) : status.windows[0];
      requireState(status.apps.length===1 && status.apps[0].pid===pid && status.apps[0].running &&
        w?.pid===pid && w.window_id===window_id && w.visible && !w.minimized &&
        w.width>0 && w.height>0 && w.width*w.height<=16000000,'Window changed, hidden, oversized or not owned');
      signal.throwIfAborted();
      return w;
    }
    return await use({guard, target, invoke});
  } finally {
    try {
      if (owned) {
        const plan=(await invoke('workspace_stop',{dry_run:true})).would_stop;
        requireState(Array.isArray(plan?.job_processes) && plan.apps_running.every(a=>
          (pid===undefined || a.pid===pid) && plan.job_processes.includes(a.pid)),
          'Stop refused: ownership unclear for '+id);
        requireState((await invoke('workspace_stop',{dry_run:false})).stopped===true,'Stop not confirmed for '+id);
      }
    } catch (e) {
      throw Error('Verify cleanup of '+id+' manually: '+e.message);
    } finally { client.close(); }
  }
}
