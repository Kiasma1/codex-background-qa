// Usage is historical. Missing fields must stay unknown even after the catalog changes.
const reasons=['not-applicable','environment-blocked','equivalent-test','no-binding','out-of-scope'];

export function validSkipped(skipped,hits,attempted) {
  if(skipped===undefined)return true;
  if(!Array.isArray(skipped)||!Array.isArray(hits)||!Array.isArray(attempted))return false;
  const remaining=new Set(hits);
  for(const id of attempted)remaining.delete(id);
  return skipped.every(item=>item && typeof item==='object' && !Array.isArray(item) &&
    Object.keys(item).length===2 && Object.hasOwn(item,'pattern') && Object.hasOwn(item,'reason') &&
    typeof item.pattern==='string' && /^K-[A-Z0-9-]{3,60}$/.test(item.pattern) &&
    reasons.includes(item.reason) && remaining.delete(item.pattern));
}

export function stability(event) {
  if(event.stale===true)return 'stale';
  if(event.stale!==false || typeof event.stable!=='boolean')return 'unknown';
  return event.stable?'stable':'unstable';
}

const totals=()=>({
  hits:0,attempted:0,stableAttempted:0,unstableAttempted:0,staleAttempted:0,unknownAttempted:0,
  foreignAttempted:0,skipped:Object.fromEntries([...reasons,'unknown'].map(r=>[r,0]))
});

// Levels use today's catalog. Historical receipts contain no snapshot of a pattern's grade.
export function adoptionStats(patterns,usage) {
  const byLevel=Object.fromEntries(['L1','L2','L3','L4'].map(level=>[level,{...totals(),patterns:0}]));
  const adoption={...totals(),stableRuns:0,unstableRuns:0,staleRuns:0,unknownRuns:0,unknownForeignRuns:0,byLevel};
  const stats={};
  for(const {id,level} of patterns) {
    stats[id]={...totals(),level,confirmed:0};
    byLevel[level].patterns++;
  }
  for(const event of usage) {
    const state=stability(event);
    adoption[state+'Runs']++;
    if(!Array.isArray(event.foreignAttempted))adoption.unknownForeignRuns++;
    const attempted=new Set(event.attempted), foreign=new Set(event.foreignAttempted);
    const skipped=new Map(event.skipped?.map(s=>[s.pattern,s.reason]));
    for(const id of event.hits) {
      const pattern=stats[id];
      for(const target of [pattern,byLevel[pattern.level],adoption]) {
        target.hits++;
        if(attempted.has(id)) {
          target.attempted++;
          target[state+'Attempted']++;
          if(foreign.has(id))target.foreignAttempted++;
        } else target.skipped[skipped.get(id)??'unknown']++;
      }
    }
  }
  return {adoption,stats};
}
