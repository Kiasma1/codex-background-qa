// No GUI, downloads, API keys, network access or persistent user data.
import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { mkdtemp, readdir, rm, readFile, writeFile } from 'node:fs/promises';
import { writeFileSync } from 'node:fs';
import { checkUrl, host, parsePlan, explore, privateEnv } from './web.mjs';
import { tmpdir } from 'node:os';
import { checkPlan, pickDocument } from './typex.mjs';
import { drive, validate } from './windows.mjs';
import { inWorkspace, openWorkspaceClient } from './workspace.mjs';
import { runVision } from './vision.mjs';

const exe='D:\\qa\\App.exe';
const app=()=>({exe,sha256:'a'.repeat(64),args:[],steps:[]});
const flags=['--isolated-app'];
const id='qa-fixture', desktop='agentws-'+id;
const signal=new AbortController().signal;
const win={pid:500,window_id:100,width:1,height:1,visible:true,minimized:false};
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/a98AAAAASUVORK5CYII=','base64');

test('Windows: restricted stdio handshake, PNG delivery and forbidden tool', {skip:process.platform!=='win32'}, async()=>{
  const out=await mkdtemp(join(tmpdir(),'bgqa-test-'));
  const permissions=join(out,'test-permissions.json');
  const old=process.env.BGQA_TEST_MARKER;
  let client;
  try {
    await writeFile(permissions,'{}');
    // Simulate just the MCP wire protocol, never start a desktop or application.
    await writeFile(join(out,'mcp'),[
      "const rl=require('node:readline').createInterface({input:process.stdin});",
      "if (process.argv[2]!=='--permissions'||!require('node:fs').existsSync(process.argv[3])||process.env.BGQA_TEST_MARKER)process.exit(1);",
      "let ready=false;",
      "rl.on('line',line=>{const {id,method,params}=JSON.parse(line);",
      "if(method==='notifications/initialized'){ready=true;return;}",
      "if(method==='initialize')return console.log(JSON.stringify({id,result:{capabilities:{tools:{}}}}));",
      "if(!ready||method!=='tools/call'||params.name!=='workspace_screenshot_window')process.exit(2);",
      "const content=[{type:'text',text:JSON.stringify({width:1,height:1})},{type:'image',mimeType:'image/png',data:'"+png.toString('base64')+"'}];",
      "console.log(JSON.stringify({jsonrpc:'2.0',id,result:{content}}));});"
    ].join('\n'));
    process.env.BGQA_TEST_MARKER='not-for-child';
    client=openWorkspaceClient(process.execPath,permissions,out);
    await client.init();
    await assert.rejects(client.call('workspace_open_viewer'),/Tool blocked/);
    await assert.rejects(client.call('workspace_run_app'),/Tool blocked/);
    const frame=await client.call('workspace_screenshot_window',{id});
    assert.equal(frame.width,1);assert.deepEqual(frame.png,png);
  } finally {
    if(old===undefined)delete process.env.BGQA_TEST_MARKER;
    else process.env.BGQA_TEST_MARKER=old;
    client?.close();
    await rm(out,{recursive:true,force:true,maxRetries:8,retryDelay:100});
  }
});

function mock(opts) {
  const calls=[];
  let launched=false, closed=false;
  const client={
    init:async()=>{},
    close:()=>{closed=true;},
    async call(tool,args={}) {
      calls.push(tool);
      if (tool.startsWith('workspace_') && tool!=='workspace_doctor') assert.equal(args.id,id);
      switch(tool) {
        case 'mcp_permissions':return {restricted:!opts.unrestricted,configured:true,apps:[exe.toLowerCase()]};
        case 'mcp_control_state':return {mode:opts.paused?'paused':'active'};
        case 'workspace_doctor':return {user_desktop:'Default',ready:true,interactive_session:true,version:'0.3.0'};
        case 'workspace_start':
          assert.equal(args.open_viewer,false);
          return {id,desktop,daemon:'running',viewer:null,reused:!!opts.reused};
        case 'workspace_status':return {id,desktop,live:true,user_desktop:opts.foreground?desktop:'Default',
          apps:launched?[{pid:500,running:true}]:[],windows:launched?[{...win,pid:opts.wrongPid?6:500}]:[]};
        case 'workspace_launch_app':
          assert.equal(args.software_render,false);assert.equal(args.command,exe);
          launched=true;return {app:{pid:500},window:win};
        case 'workspace_screenshot_window':
          assert.equal(args.window_id,win.window_id); assert.equal(args.pid,win.pid);
          return {scale:1,notes:opts.blank?['blank']:[],png,width:1,height:1};
        case 'workspace_click_window':case 'workspace_key_window':case 'workspace_type_window':
          assert.equal(args.window_id,win.window_id); assert.equal(args.pid,win.pid);return {};
        case 'workspace_stop':
          if(args.dry_run)return {would_stop:{apps_running:launched?[{pid:500}]:[],job_processes:opts.unowned?[]:[500]}};
          return {stopped:true};
        default: throw Error('Unexpected tool '+tool);
      }
    }
  };
  return { client, calls, closed:()=>closed };
}

test('reject unscoped or untrusted plans before launching',()=>{
  for (const change of [{args:['http://example.invalid']},{exe:'calc.exe'},{exe:'D:\\cmd.exe'},
    {exe:'C:\\Program Files\\WindowsApps\\foo.exe'},{sha256:''},{software_render:true},
    {steps:[['key','ctrl+v']]},{steps:[['key','alt+tab']]},{steps:[['wait',5000]]},
    {steps:[['type','\n']]},{steps:[['tap',-1,1]]},{steps:[['eval','noop']]},{vision:{goal:'test',check:'test'}}])
    assert.throws(()=>validate({...app(),...change},flags));
  assert.throws(()=>validate(app(),[]));
  assert.throws(()=>validate(app(),[...flags,'--allow-model']));
});
test('Web: reject external URLs, credentials, unsafe host globs and local files',()=>{
  for(const s of ['https://example.invalid','file:///safe','http://user@test.invalid','https://127.0.0.1.example.invalid'])
    assert.throws(()=>checkUrl(s,['test.invalid']));
  for(const s of ['*.test.invalid','https://a.com','a.test:1','../bad']) assert.throws(()=>host(s));
  assert.equal(checkUrl('https://test.invalid/',['test.invalid']).origin,'https://test.invalid');
  assert.equal(checkUrl('http://127.0.0.1:5050',[]).hostname,'127.0.0.1');
});
test('Web: reject privilege changes, arbitrary JS, clipboard and excessive plans',async()=>{
  const out=await mkdtemp(join(tmpdir(),'bgqa-test-'));
  try {
    const path=join(out,'steps.json');
    for(const steps of [[['eval','alert(1)']],[['press','Control+v']],[['click','--headed']],
      [['reload','external']],[['close']],[['connect',9222]],Array(31).fill(['shot'])]){
      await writeFile(path,JSON.stringify(steps));
      assert.throws(()=>parsePlan(path));
    }
    await writeFile(path,JSON.stringify([['fill','#name','-QA'],['reload'],['expect','saved']]));
    assert.deepEqual(parsePlan(path),[['fill','#name','--','-QA'],['reload'],['wait','--text','saved']]);
    const env=privateEnv(out,out);
    assert.equal(env.USERPROFILE,out);
    assert.equal(env.HOME,out);
    assert.equal(env.AGENT_BROWSER_NO_WEBMCP,'1');
    assert.equal(env.AGENT_BROWSER_AUTO_CONNECT,undefined);
    assert.equal(env.MIDSCENE_MODEL_API_KEY,undefined);
  } finally {await rm(out,{recursive:true,force:true});}
});
for(const branch of ['happy','redirect','dialog','closeFailure']) {
  test('Web: '+branch,async()=>{
    const out=await mkdtemp(join(tmpdir(),'bgqa-test-'));
    const origin='http://localhost:5173', calls=[], before=process.exitCode;
    const client=argv=>{
      assert.equal(argv[0],'--session');assert.match(argv[1],/^bgqa-[a-f0-9]+$/);assert.equal(argv[2],'--json');
      const [cmd,arg]=argv.slice(3);
      calls.push({session:argv[1],cmd});
      let data={};
      switch(cmd){
        case 'open': if(branch==='dialog') data.dialogOpened=true; break;
        case 'get': data.url=branch==='redirect'?'https://other.invalid/':origin; break;
        case 'screenshot':writeFileSync(arg,png);break;
        case 'snapshot':data.snapshot='Example page';break;
        case 'errors':data.errors=[];break;
        case 'close':if(branch==='closeFailure') throw Error('Not closed');break;
        case 'click':case 'reload':break;
        default:throw Error('Unrecognized operation');
      }
      return JSON.stringify({success:true,data});
    };
    const print=console.log;
    try {
      console.log=()=>{};
      const closed=explore(client,new URL(origin),['localhost'],[['click','#test'],['reload']],out);
      const report=JSON.parse(await readFile(join(out,'report.json'),'utf8'));
      assert.equal(closed,branch!=='closeFailure');assert.equal(report.closed,closed);
      assert.equal(report.passed,['happy','closeFailure'].includes(branch));
      assert.equal(calls.at(-1).cmd,'close');
      assert.equal(new Set(calls.map(c=>c.session)).size,1);
      assert.equal(calls.some(c=>c.cmd==='click'),report.passed);
      if(branch==='redirect')assert(!calls.some(c=>c.cmd==='screenshot'));
      if(branch==='happy')assert.deepEqual(report.evidence,['start','end']);
      else assert.equal(process.exitCode,1);
    } finally {
      console.log=print;
      process.exitCode=before;
      await rm(out,{recursive:true,force:true});
    }
  });
}
test('cancel before opening a model session',async()=>{
  await assert.rejects(runVision({signal:AbortSignal.abort()}),{name:'AbortError'});
});
for(const name of ['unrestricted','paused','reused','foreground','wrongPid','blank','unowned','bounds','valid']) {
  test('workspace: '+name,async()=>{
    const fixture=await mkdtemp(join(tmpdir(),'bgqa-test-'));
    const m=mock({[name]:true});
    const plan=validate({...app(),steps:[['tap',name==='bounds'?2:0,0],['key','tab'],['type','QA']]},flags);
    try {
      const task=inWorkspace(m.client,id,plan,fixture,ctx=>drive(ctx,plan,fixture,signal,[]),signal);
      if(name==='valid') {
        assert.equal((await task).status,'evidence-only');
        assert.equal((await readdir(fixture)).length,4);
      } else await assert.rejects(task);
      assert(m.closed());
      assert.equal(m.calls.filter(t=>t==='workspace_stop').length,
        ['unrestricted','paused','reused'].includes(name)?0:name==='unowned'?1:2);
      assert.equal(m.calls.includes('workspace_click_window'),['valid','unowned'].includes(name));
      if(['unrestricted','paused','reused','foreground'].includes(name))assert(!m.calls.includes('workspace_launch_app'));
    } finally {await rm(fixture,{recursive:true,force:true});}
  });
}

test('TypeX: single well-formed text only, explicit isolation, no user files',()=>{
  const base={...app(),exe:'D:\\qa\\TypeX.exe',steps:[['type','长段落𠮷']]};
  assert.equal(checkPlan(base,flags),base);
  assert.throws(()=>checkPlan(base,[]));
  for (const change of [{exe},{args:['D:\\test.md']},{steps:[]},{steps:[['key','end']]},
     {steps:[...base.steps,...base.steps]},...['','中文\n','\u007f','\udc00','\ue000','𠮷'.repeat(251)]
       .map(t=>({steps:[['type',t]]}))]) assert.throws(()=>checkPlan({...base,...change},flags));
  assert(checkPlan({...base,steps:[['type','𠮷'.repeat(250)]]},flags));
});

test('TypeX: reject ambiguous windows and ignore only known helpers',()=>{
  const name='QA-fixture.md';
  const main={...win,width:800,height:700,class:'Window Class',title:name+' - TypeX'};
  const helper={...win,class:'Winit Thread Event Target',title:'',window_id:3};
  const pick=list=>pickDocument(list,500,name);
  assert.equal(pick([helper]),undefined);
  assert.equal(pick([helper,main]),main);
  assert.equal(pick([{...main,title:'other.md - TypeX'}]),undefined);
  assert.equal(pick([{...main,title:name+' • - TypeX'}]).window_id,100);
  for(const extra of [{class:'#32770'}, {window_id:9}, {pid:99}, {minimized:true},
    {class:helper.class}, {width:18000}]) assert.throws(()=>pick([main,{...main,...extra}]));
});
