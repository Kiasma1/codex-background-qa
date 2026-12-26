// Only a trusted project adapter can designate local manual evidence for this run.
import {createHash} from 'node:crypto';
import {checkEvidence} from './evidence.mjs';
import {combine,summarize} from './regression.mjs';

const text = x => typeof x === 'string' && !!x.trim();
function validated(root, item, run, row) {
  const {project,build,runId,caseId,oracle,device,tester,actual,status,time,evidence} = item;
  if (project!==run.project || build!==run.build || runId!==run.id || oracle!==row.oracle)
    throw Error('项目、构建、轮次或断言版本不匹配');
  if (![device,tester,actual,time].every(text) || !['pass','fail','blocked','pending'].includes(status))
    throw Error('缺少设备、实测者、观察、时间或有效状态');
  if (!Number.isFinite(Date.parse(time)) || new Date(time).toISOString() !== time)
    throw Error('请使用带毫秒的 UTC 实测时间');
  const observation={project,build,runId,caseId,oracle,device,tester,actual,status,time};
  checkEvidence(root,evidence,observation);
  const {path,type,sha256}=evidence;
  return {...observation,evidence:{path,type,sha256}};
}

// Call once before sealing. A new test session is required to revise a published result.
export function applyManual(suite,run,manual) {
  if (run.drift || run.manualIssues || run.rows.some(row=>row.manual))
    throw Error('已处理或已封存，请新建验收轮次');
  if (suite.project!==run.project || createHash('sha256').update(JSON.stringify(suite)).digest('hex')!==run.suiteHash)
    throw Error('验收清单与测试时不一致');
  const selected=new Set(suite.cases.filter(c=>c.driver==='manual'&&run.plan.ids.includes(c.id)).map(c=>c.id));
  const rows=new Map(run.rows.map(r=>[r.id,r]));
  const groups=new Map(),issues=[];
  if (!Array.isArray(manual?.records))issues.push('人工结果必须逐项提交，缺 records 数组');
  const records=Array.isArray(manual?.records)?manual.records:[];
  for (const [index,item] of records.entries()) {
    const row=rows.get(item?.caseId);
    if (!row?.selected || !selected.has(row.id)) {
      issues.push('人工记录 '+(index+1)+' 不属于本轮入选的人工用例，请核对编号');
      continue;
    }
    if (!groups.has(row.id))groups.set(row.id,[]);
    const group=groups.get(row.id);
    try {
      const record=validated(manual.evidenceRoot,item,run,row);
      if (group.some(g=>g.record?.evidence.sha256===record.evidence.sha256))continue;
      group.push({record,attempt:{status:record.status,reason:record.actual,evidence:record.evidence.path}});
    } catch (error) {
      group.push({record:null,attempt:{status:'pending',reason:error.message}});
    }
  }
  for (const [id,group] of groups) {
    const row=rows.get(id);
    Object.assign(row,combine(id,group.map(g=>g.attempt)),{manual:group.map(g=>g.record)});
  }
  run.manualIssues=issues;
  Object.assign(run,summarize(suite,run));
  if (issues.length)run.complete=false;
  run.end=new Date().toISOString();
}
