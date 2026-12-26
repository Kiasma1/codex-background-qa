// Attachments are local files. The trusted adapter supplies the root, never the receipt.
import {createHash} from 'node:crypto';
import {closeSync, fstatSync, lstatSync, openSync, readFileSync, realpathSync} from 'node:fs';
import {extname, isAbsolute, join} from 'node:path';
import {crc32} from 'node:zlib';

const text = value => typeof value === 'string' && !!value.trim();
const sha = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
function ensure(ok, message) {
  if (!ok) throw Error(message);
}

export function readLocal(root, path) {
  ensure(text(root) && isAbsolute(root) && lstatSync(root).isDirectory(), '证据根目录无效');
  ensure(text(path) && !/[\\:\x00-\x1f]/.test(path), '证据路径无效');
  const parts = path.split('/');
  ensure(parts.every(p => p && !/[. ]$/.test(p) && !/^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(p)),
    '证据路径应为根目录下的相对路径');
  let file = realpathSync(root);
  for (const dir of parts.slice(0,-1)) {
    file = join(file, dir);
    ensure(lstatSync(file).isDirectory(), '证据目录不能包含链接');
  }
  file = join(file, parts.at(-1));
  const stat = lstatSync(file);
  ensure(stat.isFile() && stat.nlink === 1 && realpathSync(file) === file, '证据必须是独立的普通文件');
  const fd = openSync(file, 'r');
  try {
    const opened = fstatSync(fd);
    ensure(opened.isFile() && opened.dev === stat.dev && opened.ino === stat.ino, '证据文件已更换');
    ensure(opened.size > 0 && opened.size <= 16 * 1024 * 1024, '证据文件为空或超过 16 MiB');
    return readFileSync(fd);
  } finally {
    closeSync(fd);
  }
}

// Check container integrity only. A screenshot cannot establish a business verdict.
function checkPng(bytes) {
  ensure(bytes.subarray(0,8).toString('hex') === '89504e470d0a1a0a', 'PNG 文件头无效');
  let data = false;
  for (let pos = 8; pos + 12 <= bytes.length;) {
    const length = bytes.readUInt32BE(pos);
    const type = bytes.toString('latin1', pos+4, pos+8);
    const end = pos + 8 + length;
    ensure(end+4 <= bytes.length && crc32(bytes.subarray(pos+4,end)) === bytes.readUInt32BE(end), 'PNG 数据块损坏');
    if (pos === 8) ensure(type === 'IHDR' && length === 13 && bytes.readUInt32BE(pos+8) && bytes.readUInt32BE(pos+12), 'PNG 尺寸无效');
    if (type === 'IDAT' && length) data = true;
    pos = end + 4;
    if (type === 'IEND' && !length && data && pos === bytes.length) return bytes;
  }
  throw Error('PNG 缺少图像或结束数据');
}

export function checkEvidence(root, ref, expected = {}) {
  ensure(text(ref?.path) && sha(ref.sha256), '缺少证据路径或 SHA-256');
  const ext = extname(ref.path).toLowerCase();
  const formats = {json:['.json'], text:['.txt','.log'], png:['.png']};
  ensure(typeof ref.type === 'string' && Object.hasOwn(formats,ref.type) && formats[ref.type].includes(ext), '证据类型与扩展名不符');
  let bytes;
  try { bytes = readLocal(root, ref.path); }
  catch (e) { throw e.code ? Error('证据文件缺失或不可读') : e; }
  ensure(createHash('sha256').update(bytes).digest('hex') === ref.sha256, '证据摘要发生变化');
  if (ref.type !== 'json') ensure(!Object.keys(expected).length, '需提供结构化 JSON 观察');
  if (ref.type === 'png') return checkPng(bytes);
  const value = new TextDecoder('utf-8', {fatal:true}).decode(bytes);
  ensure(text(value) && !value.includes('\0'), '缺少有效文本');
  if (ref.type === 'text') return value;
  let observation;
  try { observation = JSON.parse(value); } catch { throw Error('无法解析 JSON 观察'); }
  ensure(text(observation?.actual), '缺少实际观察 actual');
  for (const [key, wanted] of Object.entries(expected)) {
    ensure(Object.hasOwn(observation,key) && observation[key] === wanted, '观察与验收记录不符 · '+key);
  }
  return observation;
}

// Identity and isolation come from the coordinator. A review cannot set its own scope.
export function auditReview(suite, run, acceptance) {
  const receipt = run.review;
  const mode = acceptance?.independent === false ? 'self-test' : !receipt ? 'missing' :
    acceptance?.independent === true ? 'independent' : 'self-test';
  const items = [];
  const add = (id, level, reason, fix, ref) => items.push({id, level, reason, fix,
    evidenceId:sha(ref?.sha256) ? ref.sha256.slice(0,16) : undefined});
  if (mode !== 'independent') {
    add('QA','review',mode === 'missing' ? '缺独立回执' : '仅有自测','由协调者分配独立上下文并核对审阅者');
  }
  if (!receipt) return {mode,items};
  const {taskId, roundId, reviewer, scope, requiredCases, evidenceRoot} = acceptance ?? {};
  const trusted = mode === 'independent' && [taskId,roundId,reviewer,scope].every(text)
    && receipt.taskId === taskId && receipt.id === roundId && receipt.reviewer === reviewer
    && receipt.scope === scope && receipt.project === suite.project && receipt.build === run.build;
  if (mode === 'independent' && !trusted)
    add('QA', receipt.project !== suite.project || receipt.build !== run.build ? 'block' : 'review',
      '项目、构建、任务、范围、轮次或审阅者不符','按本次任务重新取得独立回执');
  if (receipt.status !== 'pass' || !text(receipt.summary) || !Array.isArray(receipt.findings))
    add('QA','review','独立验收未完成','补齐验收结论、摘要与发现清单');
  const required = new Set(Array.isArray(requiredCases) ? requiredCases : []);
  if (!required.size || required.size !== requiredCases.length)
    add('QA','review','缺少有效必验集合','在适配器约定非空且唯一的必验用例');
  const cases = new Map(suite.cases.map(c => [c.id,c]));
  const rows = new Map(run.rows.map(row => [row.id,row]));
  const checks = Array.isArray(receipt.checks) ? receipt.checks : [];
  const seen = new Set();
  const seenFindings = new Set();
  function verify(entry, finding) {
    const id = (finding ? entry?.id : entry?.caseId);
    const row = rows.get(entry?.caseId);
    const priority = finding ? entry?.priority : cases.get(id)?.priority;
    const serious = !/^P[23]$/.test(priority);
    const level = serious && (finding || ['fail','blocked','flaky'].includes(entry?.status)) ? 'block' : 'review';
    const ref = entry?.evidence;
    const group = finding ? seenFindings : seen;
    try {
      ensure(text(id) && !group.has(id), '编号缺失或重复');
      group.add(id);
      ensure(trusted, '独立回执身份或范围未核实');
      ensure(cases.has(entry.caseId) && row?.selected && sha(row.oracle) && entry.oracle === row.oracle, '未登记、未入选或断言版本不符');
      if (finding) {
        ensure(text(entry.title) && /^P[0-3]$/.test(priority) && entry.status === 'verified', '独立发现未复验通过');
      } else ensure(entry.status === 'pass', '独立实测未通过');
      const expected = {project:suite.project, build:run.build, taskId, roundId, reviewer, scope,
        caseId:entry.caseId, oracle:row.oracle, status:'pass'};
      if (finding) expected.findingId = id;
      const observed = checkEvidence(evidenceRoot, ref, expected);
      ensure(finding || !Object.hasOwn(observed,'findingId'), '复验附件不能替代用例验收');
      add(id,'pass',observed.actual,'',ref);
    } catch (e) {
      add(text(id) ? id : 'QA',level,e.message,finding ? '按原问题复验并提交对应证据' : '核对本轮断言并补交实测记录',ref);
    }
  }
  for (const entry of checks) verify(entry,false);
  for (const id of required) if (!seen.has(id))
    add(text(id) ? id : 'QA','review','缺必验用例','补测并提交本轮证据');
  if (Array.isArray(receipt.findings)) for (const finding of receipt.findings) verify(finding,true);
  return {mode,items,bound:trusted};
}
