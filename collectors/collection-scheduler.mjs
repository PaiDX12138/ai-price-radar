import { hostOf } from "./util.mjs";

const minute = 60000;

// Never relax an explicit operator floor. One clock across all channels.
export function linkedClock(configured) {
  const fixed=configured!=null && configured!=="" && Number.isFinite(+configured) && +configured>=0;
  let gap=fixed?+configured:1500,clean=0,hold=0;
  return {
    get gap(){return gap;},
    observe(result,now=Date.now()){
      if(fixed)return;
      // A single forbidden storefront isn't proof that the whole host is
      // throttled. A confirmed host gate is handled separately by hostGates.
      if(!result.retryAfterMs && [401,403].includes(result.httpStatus)){clean=0;return}
      if(result.restricted || result.retryAfterMs || [429,567].includes(result.httpStatus)){
        const rate=result.httpStatus===429 && !result.challenge;
        hold=now+(rate?2:30)*minute;clean=0;gap=3000;
      }else if(!result.ok||result.withdrawDisplay||result.durationMs>15000){
        clean=0;
        if(result.httpStatus>=500 || result.transportCode==="ETIMEDOUT")gap=Math.min(3000,gap+250);
      }else if(now>=hold && ++clean>=16){
        clean=0;
        gap=Math.max(1000,gap-125);
      }
    }
  };
}

// Target completion, not start time. Leave headroom for the next batch.
export function startAfter(target, constrained=false) {
  if (constrained) return target;
  return target===4*minute ? 210000 : target===5*minute ? 240000 : target;
}

// Reserve ordinary slots; urgent leaders may borrow one of two slots per eight.
export function deadlineQueue(rows, hot, phase=0, now=Date.now(), constrained=false) {
  // If the operator has set a long gap or a host is backing off, spend
  // spare slots on expiring ordinary stores, not early backup refreshes.
  if (constrained) return orderDue(rows,hot,phase,now);
  const heads=[],backups=[],cold=[],first=[];
  for (const row of rows){
    const t=hot.get(row.id);
    const last=Date.parse(row.last_collect_at||"");
    const age=Number.isFinite(last)?now-last:Infinity;
    const item={row,age,at:last||0,deadline:(last||0)+(t||0)};
    if(!last && row.submitted_by==="user")first.push(item);
    else if(t && row.last_collect_ok!==0)(t<=240000?heads:backups).push(item);
    else cold.push(item);
  }
  heads.sort((a,b)=>a.deadline-b.deadline);
  backups.sort((a,b)=>a.at-b.at);
  cold.sort((a,b)=>a.at-b.at);
  // In a saturated lane prioritize actual leaders over speculative
  // alternatives. Keep one backup slot per wave of eight and reclaim the
  // other for ordinary shelves approaching expiry. Never steal the cold slot.
  const pressure=cold.length>=100;
  const out=[],offset=new Map();
  const peek=q=>q[offset.get(q)||0];
  while(out.length<rows.length){
    const slot=(phase+out.length)%8;
    const h=peek(heads), b=peek(backups), o=peek(cold);
    let q;
    // Reserve ordinary progress even during catch-up. When leaders are
    // approaching 5 min, don't let newly due backups displace them.
    if(h && h.age>=270000 && slot!==7)q=heads;
    else if(slot===3&&peek(first))q=first;
    else if(slot%4===3 && o)q=cold;
    else if(pressure && slot===2 && o && o.age>=55*minute && (!h||h.age<210000))q=cold;
    else if(pressure && slot===6 && o && o.age>=30*minute && (!h||h.age<240000) && (!b||b.age<10*minute))q=cold;
    else if(h && (h.age>=240000 || slot%4<2 || !b))q=heads;
    else if(pressure && o?.age>=30*minute && b && b.age<8*minute && slot!==2)q=cold;
    else if(b && (b.age>=265000 || !o || o.age<55*minute))q=backups;
    else if(o)q=cold;
    else q=h?heads:b?backups:first;
    out.push(peek(q).row);
    offset.set(q,(offset.get(q)||0)+1);
  }
  return out;
}

// The DB selector and dispatcher must agree, including custom shop domains.
export function shopHost(s) {
  return (s.collector_kind ?? s.collectorKind) === "shop16688"
    ? "www.16688.com.cn" : hostOf(s.base_url ?? s.baseUrl ?? "");
}

export function collectionLane(s) {
  const host = shopHost(s);
  if (host === "www.16688.com.cn") return "shop16688";
  if (s.platform === "liandong" || /(^|\.)(wzyp\.cn|ldxp\.cn)$/i.test(host)) return "liandong";
  if (s.platform === "yunmao" && host === "catfk.com") return "catfk";
  if (s.platform === "qxvx") return "qxvx";
  if (s.platform === "yunmao" || (s.collector_kind ?? s.collectorKind) === "shopApi") return "yunmao";
  return "independent";
}

// Input is oldest-due first. Keep separate clocks for price leaders, alternatives,
// and ordinary shops. A saturated backup queue cannot displace every leader.
// Carry the phase across short batches (even WORKER_CLAIM_LIMIT=1).
export function orderDue(rows, hot, phase = 0, now = Date.now()) {
  const queues = [[], [], []];
  for (const r of rows) {
    const interval = hot.get(r.id);
    const first = !r.last_collect_at && r.submitted_by === "user";
    const recovery = r.last_collect_ok !== 1 && ["16688-s226314","16688-s921993","16688-s805198"].includes(r.id);
    const tier = first || recovery || interval <= 4*minute ? 0 : interval ? 1 : 2;
    const since = Date.parse(r.last_collect_at || r.next_collect_at || "") || 0;
    // At most three Plus buckets. Reserve one leader slot when a Plus
    // winner is due, even on the first pass through a multi-hour backlog.
    const deadline = first || recovery ? 0 : since + (interval || 0);
    queues[tier].push({r, deadline});
  }
  for (const q of queues.slice(0,2)) q.sort((a,b)=>a.deadline-b.deadline);
  const core = queues[0].findIndex(x=>hot.get(x.r.id)===3*minute);
  if (core>0) queues[0].unshift(...queues[0].splice(core,1));
  // Under sustained pressure alternate the backup slot with old stores.
  // Do not borrow it from an alternative already approaching the 15m update reminder.
  const since = item=>Date.parse(item?.r.last_collect_at || item?.r.next_collect_at || "");
  // Ordinary offers disappear from price comparisons at 60 minutes.
  // Prefer actual observation age before expiry, not the last retry deadline.
  const aging = 55*minute;
  if (queues[2].some(x=>now-since(x)>=aging)) {
    queues[2].sort((a,b)=>(since(a)||0)-(since(b)||0));
  }
  const out = [], pos = [0,0,0];
  const order = [[0,1,2],[0,1,2],[1,0,2],[2,0,1]];
  while (out.length < rows.length) {
    const slot=(phase+out.length)%8;
    // Once per eight slots a waiting head price close to 5m can borrow
    // the second backup slot. Keep both ordinary slots and a 14m guard.
    const backupAge = now-since(queues[1][pos[1]]);
    const urgent = slot===6 && now-since(queues[0][pos[0]])>=260000 && backupAge<14*minute;
    const borrow = slot===6 && now-since(queues[2][pos[2]])>=aging && backupAge<12*minute;
    const tier = order[urgent ? 0 : borrow ? 3 : slot%4].find(i=>pos[i]<queues[i].length);
    out.push(queues[tier][pos[tier]++].r);
  }
  return out;
}

// One malformed listing, one slow shop, or repeated failures of the same shop
// never prove a host outage. Keep the counter bounded and reset on recovery.
// Rate limits without a server deadline: bounded exponential backoff.
// An explicit Retry-After always wins; a challenge is not a capacity hint.
export function rateBackoff(){
  const last=new Map();
  return (host,after=0,now=Date.now())=>{
    const past=last.get(host);
    const step=past && now-past.end<=15*minute?Math.min(5,past.step+1):0;
    const delay=Math.max(after,Math.min(30,2**step)*minute);
    last.set(host,{step,end:now+delay});
    return delay;
  };
}
const feeDelay=rateBackoff();
export function feeCooldown(host,response,now=Date.now()){
  const raw=response.headers?.get("retry-after");
  if(![429,567].includes(response.status)&&!(response.status>=400&&raw))return 0;
  const wait=raw && /^\d+$/.test(raw)?Number(raw)*1000:Date.parse(raw)-now;
  const after=Number.isFinite(wait)?Math.max(0,wait):0;
  return response.status===429?feeDelay(host,after,now):Math.max(after,30*minute);
}

export function createHostPolicy() {
  const rate=rateBackoff();
  const streaks = new Map();
  return (host, result, id, now = Date.now()) => {
    const error = String(result.error || "");
    if(result.httpStatus===429 && !/arg1=|人机验证|验证码/i.test(error)){
      streaks.delete(host);
      return rate(host,result.retryAfterMs||0,now);
    }
    const explicit = !result.ok && (result.httpStatus === 567 ||
      /arg1=|访问频率|频率过快|too many requests|人机验证|验证码/i.test(error));
    if (explicit || result.retryAfterMs > 0) {
      streaks.delete(host);
      return Math.max(result.retryAfterMs || 0, explicit ? 30*minute : 0);
    }
    const denied = result.httpStatus === 403;
    const gateway = result.httpStatus
      ? [500,502,503,504,520,521,522,523,524].includes(result.httpStatus)
      : /HTTP (?:50[0234]|52[0-4])\b|fetch failed|ETIMEDOUT|ECONNRESET|shop timeout/i.test(error);
    if (result.ok || result.withdrawDisplay || (!denied && !gateway)) {
      streaks.delete(host);
      return 0;
    }
    let state = streaks.get(host);
    if(!state || state.denied!==denied || now>state.expires){
      state={denied,ids:new Set(),round:0,expires:now+5*minute};
      streaks.set(host,state);
    }
    if(!id || state.ids.has(id))return 0;
    state.ids.add(id);
    // A short transport outage needs independent confirmation. Do not
    // mix it with an access denial, or shorten a server-supplied deadline.
    if(state.ids.size < (denied ? 2 : 3))return 0;
    const delay=denied ? 30*minute : Math.min(30*minute,60000*2**state.round);
    state.ids.clear();
    state.round=Math.min(5,state.round+1);
    state.expires=now+delay+5*minute;
    return delay;
  };
}

// One shared cursor for both consumers. Both still use the same host clock.
export function linkedSlots(gap,lowMemory){
  return !lowMemory && gap>=1000 && gap<=1500 ? 2 : 1;
}

// A limit belongs to the *actual* responding host (including fallback hosts).
// Store a single deadline rather than rewriting hundreds of next_collect_at's.
export function hostGates(db) {
  const get = db.prepare("SELECT until_at FROM shop_host_pauses WHERE host=?");
  const set = db.prepare(`INSERT INTO shop_host_pauses(host,until_at,reason) VALUES (?,?,?)
    ON CONFLICT(host) DO UPDATE SET until_at=excluded.until_at,reason=excluded.reason
    WHERE excluded.until_at > shop_host_pauses.until_at`);
  return {
    remaining(host) {
      const until = host && get.get(host)?.until_at;
      return until ? Math.max(0,Date.parse(until)-Date.now()) : 0;
    },
    pause(host,ms,reason) {
      if (host && ms > 0) set.run(host,new Date(Date.now()+ms).toISOString(),reason);
    }
  };
}

// Linked shelves share one start clock. Under sustained backlog give the
// cold queue the spare slots instead of treating every runner-up as a head.
// Small waves and uncongested lanes retain the original deadline ordering.
export function linkedQueue(rows,hot,phase=0,now=Date.now(),constrained=false){
  if(rows.length<40)return deadlineQueue(rows,hot,phase,now,constrained);
  const queues=[[],[],[],[]]; // heads, backups, ordinary, first public checks
  for(const row of rows){
    const t=hot.get(row.id),last=Date.parse(row.last_collect_at)||0;
    const fresh=!last&&row.submitted_by==="user";
    const band=fresh?3:!t||row.last_collect_ok===0?2:t<=240000?0:1;
    queues[band].push({row,last,due:last+(t||0)});
  }
  if(queues[2].length<24||!queues[2].some(x=>now-x.last>=25*minute))
    return deadlineQueue(rows,hot,phase,now,constrained);
  for(const q of queues)q.sort((a,b)=>a.due-b.due);
  const out=[],pos=[0,0,0,0],peek=i=>queues[i][pos[i]];
  while(out.length<rows.length){
    const slot=(phase+out.length)%8;
    const h=peek(0),b=peek(1),c=peek(2),f=peek(3);
    const urgent=h&&now-h.last>=250000;
    // At least one cold turn under overload, two when heads have slack.
    let i;
    if(slot===7&&c)i=2;
    else if(urgent)i=0;
    else if(slot===3&&f)i=3;
    else if(h&&(slot%2===0||now>=h.due))i=0;
    else if(b&&slot===5&&now-b.last>=8*minute&&
            (!c||now-c.last<30*minute||now-b.last>=15*minute))i=1;
    else if(c)i=2;
    else i=h?0:b?1:3;
    out.push(peek(i).row);pos[i]++;
  }
  return out;
}

export function prioritizeCheck(rows,opts,nowIso){
  // Candidate work never overrides a lease, host gate or imminent head.
  // Consume one rolling slot per eight, not another competing worker.
  if(opts.checks?.size && rows.length){
    const head=rows[0],hotMs=opts.hot?.get(head.id);
    const urgent=hotMs<=240000 && Date.parse(nowIso)-Date.parse(head.last_collect_at)>=250000;
    if(!urgent && ((opts.phase??0)===1 || opts.lane!=="liandong")){
      const priorities=new Map([...opts.checks.keys()].map((id,i)=>[id,i]));
      let best=-1;
      for(let i=0;i<rows.length;i++){
        if(!priorities.has(rows[i].id)||rows[i].last_collect_ok===0)continue;
        if(best<0||priorities.get(rows[i].id)<priorities.get(rows[best].id))best=i;
      }
      if(best>0)rows.unshift(rows.splice(best,1)[0]);
    }
  }
}
