// The same closed record format is used by catalog, restore and remote backup.
// No paths, reviewer names, unstructured observations or user-provided payloads.
import {createHash} from 'node:crypto';

const hash=x=>typeof x==='string' && /^[a-f0-9]{64}$/.test(x);
const only=(o,keys)=>o && typeof o==='object' && !Array.isArray(o) &&
  Object.keys(o).length===keys.length && keys.every(k=>Object.hasOwn(o,k));
export const sourceKey=(target,e)=>createHash('sha256')
  .update(JSON.stringify(['source-v1',target,e.project,e.level])).digest('hex');

export function validSourceRecord(file,r) {
  if(!only(r,['schema','action','target','reviewer','key','evidence']) ||
    r.schema!==1 || r.action!=='add-evidence' || !hash(r.reviewer) || !hash(r.key) ||
    file!=='E-'+r.key+'.json' || typeof r.target!=='string' || !/^K-[A-Z0-9-]{3,60}$/.test(r.target))return false;
  const e=r.evidence;
  if(!only(e,['project','ref','cases','verifiedCases','assets','level']) ||
    !hash(e.project)||!hash(e.ref)||!['L2','L3'].includes(e.level)||r.key!==sourceKey(r.target,e))return false;
  const verified=e.level==='L3';
  return Array.isArray(e.cases) && e.cases.length===1 && typeof e.cases[0]==='string' &&
    /^[A-Z][A-Z0-9-]{0,94}$/.test(e.cases[0]) &&
    createHash('sha256').update(e.cases[0]).digest('hex')===e.ref &&
    Array.isArray(e.assets) && e.assets.length===(verified?2:1) &&
    e.assets.every(hash) && new Set(e.assets).size===e.assets.length &&
    Array.isArray(e.verifiedCases) && e.verifiedCases.length===(verified?1:0) &&
    (!verified || e.verifiedCases[0]===e.cases[0]);
}
