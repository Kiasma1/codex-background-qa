#!/usr/bin/env node
// Node 22+. Invoke the pinned native client directly, never an npm shim or shell.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';

const VERSION = '0.45.1';
const HELP = 'node web.mjs doctor | install | run URL [--plan steps.json] [--out DIR] [--allow-host HOST]';
const runtime = process.env.BGQA_RUNTIME || join(homedir(), '.background-qa');
const win = process.platform === 'win32';
const fail = reason => { throw new Error(reason); };
const dir = path => { mkdirSync(path, { recursive: true, mode: 0o700 }); return path; };
const save = (path, data) => writeFileSync(path, JSON.stringify(data, null, 2) + '\n', { mode: 0o600 });

function localAbsolute(path) {
  if (!isAbsolute(path) || (win && !/^[a-z]:[\\/]/i.test(path))) fail('需要本机绝对路径');
  return path;
}
function binary(candidates, label) {
  for (const path of candidates) {
    localAbsolute(path);
    const stat = statSync(path, { throwIfNoEntry: false });
    if (!stat?.isFile() || !stat.size) continue;
    const file = localAbsolute(realpathSync(path));
    if (win && !/\.exe$/i.test(file)) fail('仅支持原生 EXE');
    return file;
  }
  fail(label);
}
function clientPath() {
  const nm = join(runtime, 'node_modules');
  const target = win ? 'win32-x64-msvc' : process.platform + '-' + process.arch +
    (process.platform === 'linux' ? '-gnu' : '');
  const name = win ? 'agent-browser.exe' : 'agent-browser';
  const fallback = win ? 'agent-browser-win32-x64.exe' : 'agent-browser-' + process.platform + '-' + process.arch;
  const pkg = '@agent-browser/cli-' + target;
  return binary(process.env.BGQA_BROWSER_EXE ? [process.env.BGQA_BROWSER_EXE] : [
    join(nm, pkg, 'bin', name), join(nm, 'agent-browser', 'node_modules', pkg, 'bin', name),
    join(nm, 'agent-browser', 'bin', fallback)
  ], '未找到 agent-browser@' + VERSION + ' 原生客户端，请检查 BGQA_RUNTIME 或 BGQA_BROWSER_EXE');
}
function chromePath() {
  const root = join(runtime, '.agent-browser', 'browsers');
  const candidates = [];
  if (process.env.BGQA_CHROME_EXE) candidates.push(process.env.BGQA_CHROME_EXE);
  else if (statSync(root, { throwIfNoEntry: false })?.isDirectory()) {
    const names = readdirSync(root).filter(x => /^chrome-\d+(\.\d+){3}$/.test(x));
    const mac = 'Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing';
    const files = win ? ['chrome.exe', 'chrome-win64/chrome.exe'] : process.platform === 'darwin'
      ? [mac, 'chrome-mac-' + process.arch + '/' + mac] : ['chrome', 'chrome-linux64/chrome'];
    for (const v of names.sort((a,b) => b.localeCompare(a,'en',{ numeric: true }))) {
      for (const file of files) candidates.push(join(root, v, file));
    }
  }
  return binary(candidates, '未找到专用 Chrome for Testing。请先执行 web.mjs install 或设置 BGQA_CHROME_EXE');
}

function host(value) {
  if (value.length > 253 || !value.split('.').every(x => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(x)))
    fail('--allow-host 仅接受完整主机名，不接受通配符、端口或 URL');
  return value.toLowerCase();
}
function checkUrl(value, allowed) {
  const u = new URL(value);
  if (!['https:', 'http:'].includes(u.protocol) || u.username || u.password ||
      (!['localhost','127.0.0.1'].includes(u.hostname) && !allowed.includes(u.hostname)))
    fail('仅允许本地开发地址或显式许可的 HTTP(S) 主机，不接受账号密码');
  host(u.hostname);
  return u;
}
function parsePlan(path) {
  if (!path) return [];
  const st = statSync(path);
  if (!st.isFile() || st.size > 65536) fail('计划必须是 ≤64 KiB 的 JSON 文件');
  const steps = JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
  if (!Array.isArray(steps) || steps.length > 30) fail('计划应为不超过 30 步的数组');
  return steps.map((step, i) => {
    const bad = () => fail('计划第 ' + (i + 1) + ' 步的操作或参数不受支持');
    if (!Array.isArray(step)) bad();
    const [op, ...a] = step;
    const literal = x => typeof x === 'string' && x.length <= 1024 && !/[\x00-\x1f]/.test(x);
    const operand = x => literal(x) && x.trim() && !x.trimStart().startsWith('-');
    if (['click','hover','waitFor'].includes(op) && a.length === 1 && operand(a[0]))
      return [op === 'waitFor' ? 'wait' : op, a[0]];
    if (op === 'fill' && a.length === 2 && operand(a[0]) && literal(a[1])) return ['fill',a[0],'--',a[1]];
    if (op === 'press' && a.length === 1 && ['Tab','Enter','Escape','Space','ArrowDown','ArrowUp','ArrowLeft','ArrowRight','Shift+Tab'].includes(a[0])) return step;
    if (op === 'expect' && a.length === 1 && operand(a[0])) return ['wait','--text',a[0]];
    if (op === 'wait' && a.length === 1 && Number.isInteger(a[0]) && a[0] > 0 && a[0] <= 3000) return ['wait',String(a[0])];
    if (op === 'viewport' && a.length === 2 && a.every(n => Number.isInteger(n) && n >= 240 && n <= 3000))
      return ['set','viewport',...a.map(String)];
    if (['shot', 'reload'].includes(op) && !a.length) return [op];
    bad();
  });
}

function privateEnv(work, home) {
  // No project, browser, plugin, cloud credentials or proxy variables inherited.
  const env = {};
  for (const k of ['SystemRoot','WINDIR','SystemDrive','ComSpec','ProgramFiles','ProgramFiles(x86)','LANG'])
    if (process.env[k]) env[k] = process.env[k];
  return Object.assign(env, {
    PATH: win ? join(process.env.SystemRoot, 'System32') : '/usr/bin:/bin',
    HOME: home, USERPROFILE: home, APPDATA: dir(join(work,'roaming')), LOCALAPPDATA: dir(join(work,'local')),
    TMP: work, TEMP: work, TMPDIR: work, NO_COLOR: '1', AGENT_BROWSER_NO_VERSION_CHECK: '1',
    AGENT_BROWSER_SOCKET_DIR: dir(join(work,'ipc')), AGENT_BROWSER_IDLE_TIMEOUT_MS: '60000',
    AGENT_BROWSER_DEFAULT_TIMEOUT: '9000', AGENT_BROWSER_NO_WEBMCP: '1'
  });
}
function makeClient(exe, work, env, cfg) {
  return (args, timeout = 30000) => {
    const res = spawnSync(exe, ['--config', cfg, ...args], {
      cwd: work, env, windowsHide: true, shell: false, timeout, maxBuffer: 2 ** 20,
      encoding: 'utf8', stdio: ['ignore','pipe','pipe']
    });
    if (res.error) fail(args[0] + ' ' + (res.error.code || '启动失败'));
    if (res.status !== 0) {
      let reason;
      try { reason = JSON.parse(res.stdout).error; } catch {}
      fail(String(reason || res.stderr || 'agent-browser 返回 ' + res.status).trim().slice(0, 700));
    }
    return res.stdout.trim();
  };
}
function explore(client, url, hosts, steps, output) {
  const session = 'bgqa-' + randomBytes(8).toString('hex');
  const report = { version: VERSION, session, origin: url.origin, hosts, passed: false, closed: false, steps: [], evidence: [] };
  const start = Date.now();
  function call(...args) {
    if (args[0] !== 'close' && Date.now() - start > 180000) fail('已达到 180 秒运行预算');
    const r = JSON.parse(client(['--session', session, '--json', ...args]));
    if (r.success !== true || r.data?.dialogOpened) fail(String(r.error || '命令未成功或出现页面对话框').slice(0,700));
    return r.data;
  }
  function verifyOrigin() {
    const current = new URL(call('get','url').url);
    if (current.origin !== url.origin || current.username || current.password) fail('顶层页面已离开目标源，停止操作');
  }
  function capture(label) {
    verifyOrigin();
    const png = join(output, label + '.png');
    call('screenshot', png);
    if (readFileSync(png).readUInt32BE(0) !== 0x89504e47) fail('无有效 PNG 截图');
    const snapshot = call('snapshot');
    if (typeof snapshot?.snapshot !== 'string') fail('未获得可访问性树');
    save(join(output, label + '.json'), { untrustedPageContent: snapshot.snapshot, errors: call('errors')?.errors });
    report.evidence.push(label);
  }
  try {
    call('open',url.href);
    capture('start');
    for (const [idx, step] of steps.entries()) {
      const item = { index: idx + 1, command: step[0], ok: false };
      report.steps.push(item);
      if (step[0] === 'shot') capture('step-' + item.index);
      else {
        verifyOrigin();
        call(...step);
      }
      item.ok = true;
    }
    if (steps.length) capture('end');
    report.passed = true;
  } catch (e) {
    report.error = e.message;
    try { capture('failure'); } catch (captureError) { report.captureError = captureError.message; }
  } finally {
    try { call('close'); report.closed = true; } catch (e) { report.closeError = e.message; }
    save(join(output, 'report.json'), report);
  }
  console.log(JSON.stringify({ output, ...report }));
  if (!report.passed || !report.closed) process.exitCode = 1;
  return report.closed;
}

function main() {
  const args = process.argv.slice(2);
  if (!args.length || args[0] === '--help') return console.log(HELP);
  const [command, ...rest] = args;
  let url, hosts, steps, parent;
  if (command === 'run') {
    const { values, positionals } = parseArgs({ args: rest, allowPositionals: true,
      options: { plan: {type:'string'}, out: {type:'string'}, 'allow-host': {type:'string',multiple:true} } });
    if (positionals.length !== 1 || values.plan === '' || values.out === '') fail(HELP);
    const allowed = (values['allow-host'] || []).map(host);
    if (allowed.length > 10) fail('额外主机上限为 10');
    url = checkUrl(positionals[0], allowed);
    hosts = [...new Set([url.hostname, ...allowed])];
    steps = parsePlan(values.plan);
    parent = localAbsolute(resolve(values.out || join(tmpdir(), 'background-qa')));
  } else if (!['doctor','install'].includes(command) || rest.length) fail(HELP);

  localAbsolute(runtime);
  if (resolve(runtime) === resolve(homedir())) fail('BGQA_RUNTIME 必须是专用目录');
  const exe = clientPath();
  const temp = realpathSync(tmpdir());
  const work = mkdtempSync(join(temp, 'bgqa-web-'));
  let cleanup = true;
  try {
    const env = privateEnv(work, command === 'install' ? dir(runtime) : work);
    const cfg = join(work,'safe.json');
    save(cfg, {});
    const client = makeClient(exe, work, env, cfg);
    if (client(['--version']) !== 'agent-browser ' + VERSION) fail('请使用 agent-browser@' + VERSION);
    if (command === 'install') client(['install'], 300000);
    const chrome = chromePath();
    if (!url) return console.log(JSON.stringify({ version: VERSION, exe, chrome, ready: true }));
    save(cfg, { headed: false, autoConnect: false, executablePath: chrome, allowedDomains: hosts,
      noWebmcp: true, noAutoDialog: true, allowFileAccess: false, extensions: [], plugins: [],
      downloadPath: dir(join(work,'downloads')), maxOutput: 60000 });
    const output = mkdtempSync(join(dir(parent),'web-'));
    cleanup = false;
    cleanup = explore(client, url, hosts, steps, output);
  } finally {
    if (cleanup && dirname(realpathSync(work)) === temp && basename(work).startsWith('bgqa-web-'))
      rmSync(work, { recursive: true, force: true, maxRetries: 3, retryDelay: 150 });
    else console.error('保留临时目录，未确认正常关闭或路径不符。' + work);
  }
}
export { checkUrl, host, parsePlan, explore, privateEnv };
if (import.meta.main ?? (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)))) {
  try { main(); } catch (err) { console.error(JSON.stringify({ error: err.message })); process.exitCode = 1; }
}
