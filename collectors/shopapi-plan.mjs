// Keep only short-lived item -> page hints, never credentials or response bodies.
// A restart, changed base, stale plan or missing target always requires a real scan.
// Full reconciliation at the next hot visit after 20 min. An info count
// change, missing target or a changed host overrides this window immediately.
export const FULL_PERIOD = 20 * 60000;
const plans = new Map();
// No titles or credentials. A matching public count is only a hint: every
// item and page must be read again before declaring complete coverage.
const counts=new Map();
export function recordPlan(id, result, now = Date.now()) {
  if (!result.ok || result.withdrawDisplay || result.aggregateMismatch || result.countSource==="info" ||
    (result.collectionComplete && result.infoCount!==counts.get(id)?.info))counts.delete(id);
  if(result.ok && result.collectionComplete && result.countSource==="categories" &&
    result.infoCount>0 && result.pageIndex?.size){
    counts.set(id,{base:result.resolvedBase,info:result.infoCount,total:result.pageIndex.size,until:now+3600000});
    if(counts.size>1500)counts.delete(counts.keys().next().value);
  }
  if (result.refreshMode === "targeted" && result.ok && !result.withdrawDisplay) {
    const plan=plans.get(id);
    if(plan?.pages && result.resolvedBase===plan.base){
      const touched=new Set(result.offers?.map(o=>plan.pages.get(o.id))??[]);
      plan.seen??=new Map();
      for(const page of touched)if(page)plan.seen.set(page,now);
    }
    return;
  }
  plans.delete(id);
  if (!result.ok || result.withdrawDisplay) return;
  if (result.collectionComplete && result.pageIndex?.size) {
    plans.set(id,{base:result.resolvedBase,fullAt:now,pages:result.pageIndex,infoCount:result.infoCount,
      maxAge:result.countSource==="info" ? FULL_PERIOD : 12*60000});
  } else if (result.aggregateMismatch) {
    plans.set(id,{base:result.resolvedBase,skipUntil:now+30*60000});
  }
  while (plans.size>256) plans.delete(plans.keys().next().value);
}

export function readPlan(id, targets, now = Date.now()) {
  const plan=plans.get(id);
  // Bounded LRU: cold full scans must not evict frequently used large shops.
  if (plan && targets?.size) { plans.delete(id); plans.set(id,plan); }
  if (plan?.skipUntil>now) return {base:plan.base,skip:true};
  if (!plan?.pages || !targets?.size || now-plan.fullAt>=plan.maxAge){
    const countsHint=counts.get(id);
    return countsHint?.until>now ? {base:countsHint.base,countsHint} : null;
  }
  const pages = new Set([...targets].map(key=>plan.pages.get(key)));
  if (pages.has(undefined)) return null;
  const hints={base:plan.base,fullAt:plan.fullAt,total:plan.pages.size,infoCount:plan.infoCount};
  // Nominations are ordered Plus winner, other winners, then backups. Pin
  // the first page and rotate alternatives rather than reverting to a full
  // inventory on every visit to a multi-product store.
  if (pages.size>2) {
    // Leaders are ordered by SKU age. A new oldest target must never
    // wait for the previous leader's rotation to finish.
    const [first,...rest]=pages;
    const offset=plan.offset ?? 0;
    plan.offset=offset+1;
    const next=rest.slice(offset%rest.length).concat(rest.slice(0,offset%rest.length));
    next.sort((a,b)=>(plan.seen?.get(a)??0)-(plan.seen?.get(b)??0));
    const chosen=[first,next[0]];
    const subset=new Set([...targets].filter(id=>chosen.includes(plan.pages.get(id))));
    return {...hints,targets:subset,pages:chosen};
  }
  return {...hints,targets,pages:[...pages]};
}

// A targeted read is NOT a partial inventory failure. Omitted rows keep their
// original observations, including pending/delisted history and miss counters.
export function mergeObservation(old, fresh) {
  const seen=new Set(fresh.map(o=>o.id));
  return [...fresh,...old.filter(o=>!seen.has(o.id))];
}

// Preserve only the classification of a stock-only observation. Never
// carry over stock, time, lifecycle, or the previous price. The publisher
// additionally verifies its disk rules hash before accepting incremental data.
export function classificationChanges(previous,rows,changed,reusable) {
  const dirty=new Set(changed);
  if (!previous || !dirty.size) return dirty;
  const old=new Map();
  for (const row of previous.offers) {
    if (!changed.has(row.sourceId)) continue;
    if (!old.has(row.sourceId)) old.set(row.sourceId,new Map());
    old.get(row.sourceId).set(row.id,row);
  }
  const stable=new Set(old.keys()), present=new Set();
  for (let i=0;i<rows.length;i++) {
    const o=rows[i];
    if (!old.has(o.sourceId)) continue;
    present.add(o.sourceId);
    const p=old.get(o.sourceId).get(o.id);
    if (!o.id || p?.pausedInventory || p?.comparison?.version!==5 || p.comparison.slug!==p.productSlug ||
        p.sourceTitle!==o.sourceTitle || p.price!==o.price || p.url!==o.url ||
        p.collectorKind!==o.collectorKind || JSON.stringify(p.tags)!==JSON.stringify(o.tags)) {
      stable.delete(o.sourceId);
      continue;
    }
    if(o!==p){
      const copy={...o,comparison:p.comparison,productSlug:p.productSlug,warranty:p.warranty};
      delete copy.goodsKey;
      delete copy.classified;
      rows[i]=copy;
    }
    reusable?.add(rows[i]);
  }
  for (const id of stable) if (present.has(id)) dirty.delete(id);
  return dirty;
}

// At most two in-flight shop contexts per channel, only ONE running. A long
// scan suspends after a few pages and resumes at the exact cursor. No replay,
// no shared lease or publication until the scan returns.
export async function runSlices(items, run) {
  const queue = [...items];
  let parked;
  function resume() {
    const wake = parked;
    parked = undefined;
    wake?.();
  }
  async function worker(item) {
    try {
      await run(item, async () => {
        if (!parked && !queue.length) return;
        const next=parked;
        await new Promise(resolve=>{
          parked=resolve;
          if (next) next();
          else start();
        });
      });
    } finally { resume(); }
  }
  let active=[];
  function start() {
    const task=worker(queue.shift());
    active.push(task);
  }
  while (queue.length) {
    start();
    for (const task of active) await task;
    active=[];
  }
}
