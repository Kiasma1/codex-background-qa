import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,linkSync,rmSync,symlinkSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import {checkEvidence} from './evidence.mjs';

function fixture(t) {
  const dir=mkdtempSync(join(tmpdir(),'qa-proof-')),root=join(dir,'proof');
  mkdirSync(root);
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  function save(path,type,body) {
    writeFileSync(join(root,path),body);
    return {path,type,sha256:createHash('sha256').update(body).digest('hex')};
  }
  return {dir,root,save};
}
test('local evidence binds exact bytes and structured observations', t=>{
  const {root,save}=fixture(t);
  const entry={caseId:'SHOW',attemptIndex:0,actual:'恢复后显示示例文本'};
  const ref=save('check.json','json',JSON.stringify(entry));
  assert.deepEqual(checkEvidence(root,ref,entry),entry);
  assert.throws(()=>checkEvidence(root,ref,{attemptIndex:1}),/attemptIndex/);
  assert.throws(()=>checkEvidence(root,ref,{missing:true}),/missing/);
  assert.throws(()=>checkEvidence(root,{...ref,path:'missing.json'}),/缺失/);
  assert.throws(()=>checkEvidence(root,{...ref,type:'text'}),/类型/);
  save('check.json','json',JSON.stringify({...entry,actual:'修改'}));
  assert.throws(()=>checkEvidence(root,ref),/摘要/);
  for (const data of ['', '  ', '[]', 'null','{}','{"actual":" "}','{"actual":false}', 'not json',Buffer.from([255])])
    assert.throws(()=>checkEvidence(root,save('bad.json','json',data)));
});
test('attachments outside the designated root or reached through links are rejected',t=>{
  const {dir,root,save}=fixture(t);
  const ref=save('example.txt','text','read back the saved file');
  assert.equal(checkEvidence(root,ref),'read back the saved file');
  assert.throws(()=>checkEvidence(root,ref,{caseId:'SHOW'}));
  const outside=join(dir,'example.txt');
  writeFileSync(outside,'read back the saved file');
  mkdirSync(join(root,'nested'));
  symlinkSync(dir,join(root,'redirect'),'junction');
  linkSync(outside,join(root,'linked.txt'));
  for (const path of [outside,'../example.txt','..\\example.txt','nested/../example.txt',
    './example.txt','redirect/example.txt','linked.txt','C:/example.txt','//host/example.txt'])
    assert.throws(()=>checkEvidence(root,{...ref,path}),path);
  if(process.platform!=='win32'){
    symlinkSync(outside,join(root,'alias.txt'));
    assert.throws(()=>checkEvidence(root,{...ref,path:'alias.txt'}));
  }
});
test('PNG header or text renamed to PNG alone cannot establish evidence',t=>{
  const {root,save}=fixture(t);
  const image=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64');
  assert.deepEqual(checkEvidence(root,save('pixel.png','png',image)),image);
  for(const data of ['ok',image.subarray(0,8),image.subarray(0,-8)])
    assert.throws(()=>checkEvidence(root,save('bad.png','png',data)));
});
