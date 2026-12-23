// Explicit integration check. Only an ephemeral 127.0.0.1 fixture; no user pages or model.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const app = createServer((req,res) => {
  res.writeHead(200, {'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});
  res.end('<!doctype html><title>Background QA</title><label>Note <input id="note"></label>' +
    '<button id="save">Save</button><p id="result"></p><script>' +
    'const result=document.querySelector("#result");result.textContent=localStorage.getItem("note")||"Empty";' +
    'document.querySelector("#save").onclick=()=>{const v=document.querySelector("#note").value;' +
    'localStorage.setItem("note",v);result.textContent=v}</script>');
});
app.listen(0,'127.0.0.1');
await once(app,'listening');
try {
  const root = await mkdtemp(join(tmpdir(),'bgqa-smoke-'));
  const url = 'http://127.0.0.1:' + app.address().port + '/';
  const plan = join(root, 'plan.json');
  const web = fileURLToPath(new URL('../skills/background-qa/scripts/web.mjs', import.meta.url));
  await writeFile(plan, JSON.stringify([['expect','Empty'],['fill','#note','QA-42'],['click','#save'],
    ['expect','QA-42'],['shot'],['reload'],['expect','QA-42']]));
  const child = spawn(process.execPath,[web,'run',url,'--plan',plan,'--out',root],
    {stdio:'inherit',windowsHide:true,timeout:240000});
  const [code] = await once(child, 'exit');
  assert.equal(code,0,'Web runner failed. Check the reported local evidence directory.');
  const folder = join(root,(await readdir(root)).find(x=>x.startsWith('web-')));
  const read = async name => JSON.parse(await readFile(join(folder,name+'.json'),'utf8'));
  const report = await read('report');
  assert(report.closed && report.passed && report.steps.length===7);
  assert.match((await read('end')).untrustedPageContent,/QA-42/);
  console.log('PASS: saved and reloaded a synthetic note; closed the isolated session.');
} finally {
  app.close();
  app.closeAllConnections();
}
