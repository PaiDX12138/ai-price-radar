import { setTimeout as pause } from "node:timers/promises";

const minute = 60_000;
const day = 24 * 60 * minute;
const shanghai = 8 * 60 * minute;

export function closedState(state) {
  return ["dayang", "closed", "banned"].includes(state);
}

// China Standard Time has no DST. Spread first rechecks over the first 30 minutes.
export function nextOpeningCheck(iso, hash) {
  const nextDay = (Math.floor((Date.parse(iso) + shanghai) / day) + 1) * day - shanghai;
  const stagger = (Math.imul(hash, 0x9e3779b1) >>> 0) % (30 * minute);
  return new Date(nextDay + stagger).toISOString();
}

export function refreshInterval(offers, previous, partial = false) {
  if (partial) return 15 * minute;
  const before = new Map(previous.map(o => [o.id, o]));
  let low = false;
  let available = false;
  let missing = false;
  for (const o of offers) {
    if (o.lifecycle === "delisted") continue;
    if (o.lifecycle === "pending") { missing = true; continue; }
    const old = before.get(o.id);
    if (old && ((old.buyerFee ? old.listedPrice : old.price) !== (o.buyerFee ? o.listedPrice : o.price) || old.status !== o.status || old.stockCount !== o.stockCount)) return 15 * minute;
    if (o.status === "low_stock") low = true;
    if (o.status !== "out_of_stock") available = true;
  }
  if (low || missing) return 15 * minute;
  return (available ? 30 : 15) * minute;
}

export function failureKind(message) {
  const text = String(message || "");
  if (/\b(401|403|429|567)\b|访问频率|频率过快|禁止访问|验证码|forbidden|too many requests/i.test(text)) return "restricted";
  if (/timeout|timed out|aborted|超时/i.test(text)) return "timeout";
  if (/ECONNRESET|ETIMEDOUT|EAI_AGAIN|fetch failed|socket hang up|HTTP 50[0234]\b/i.test(text)) return "transient";
  return "other";
}

export function boundedMs(value, fallback, min, max) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.min(max, Math.max(min, Math.trunc(n))) : fallback;
}

// Wrap only read-only catalog requests. One retry budget across the entire shop,
// never repeat completed pages and never retry limits, denials or invalid payloads.
export async function runShopRead(read, {
  transport = globalThis.fetch,
  beforeRequest, retry = true,
  requestMs = boundedMs(process.env.COLLECTOR_TIMEOUT_MS, 15000, 1000, 30000),
  budgetMs = boundedMs(process.env.WORKER_SHOP_BUDGET_MS, 90000, 15000, 180000),
  retryDelay = 600 + Math.floor(Math.random() * 800),
} = {}) {
  const start = Date.now();
  const controller = new AbortController();
  let retries = 0;
  let requests = 0;
  let denial = "";
  let responseHost = "", httpStatus = 0, deferredMs = 0, transportCode;
  let retryAfterMs = 0;
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => {
      const error = new Error("shop timeout");
      controller.abort(error);
      reject(error);
    }, budgetMs);
  });
  async function fetchImpl(url, init = {}) {
    for (;;) {
      controller.signal.throwIfAborted();
      init.signal?.throwIfAborted();
      if (denial) throw new Error(denial);
      responseHost = new URL(url?.url ?? url).host.toLowerCase();
      httpStatus = 0;
      deferredMs = beforeRequest?.(responseHost) || 0;
      if (deferredMs) {
        denial = "host cooling";
        throw new Error(denial);
      }
      const timeout = AbortSignal.timeout(requestMs);
      const signal = AbortSignal.any([controller.signal, timeout, ...(init.signal ? [init.signal] : [])]);
      try {
        requests++;
        const res = await transport(url, { ...init, signal });
        httpStatus = res.status;
        if ([401, 403, 429, 567, 500, 502, 503, 504].includes(res.status) ||
            (res.status >= 400 && res.headers?.get("retry-after"))) {
          const header = res.headers?.get("retry-after");
          if (header) {
            const delay = /^\d+$/.test(header) ? Number(header) * 1000 : Date.parse(header) - Date.now();
            if (Number.isFinite(delay)) retryAfterMs = Math.max(retryAfterMs, Math.min(delay, 7 * day));
          }
          if ([401, 403, 429, 567].includes(res.status) || retryAfterMs) denial = "HTTP " + res.status;
          await res.body?.cancel().catch(() => {});
          throw new Error("HTTP " + res.status);
        }
        return res;
      } catch (error) {
        const code = error.cause?.code || error.code;
        if (timeout.aborted) transportCode="ETIMEDOUT";
        else if (typeof code==="string" && /^[A-Z0-9_]{3,55}$/.test(code)) transportCode=code;
        const kind = timeout.aborted ? "timeout" : failureKind(error.message);
        if (!retry || denial || retries || (signal.aborted && !timeout.aborted) ||
            !["timeout", "transient"].includes(kind) ||
            Date.now() - start + retryDelay + requestMs >= budgetMs) throw error;
        retries++;
        await pause(retryDelay, undefined, { signal: controller.signal });
      }
    }
  }

  // Tell built-in collectors not to wrap both attempts in one short timeout.
  // Their explicit deadlines (e.g. a supplementary detail lookup) still apply.
  fetchImpl.managesTimeout = true;
  let result;
  try {
    result = await Promise.race([read(fetchImpl, () => budgetMs - (Date.now() - start)), deadline]);
    if (!result.withdrawDisplay && result.ok && !result.offers?.length && result.collectionComplete !== true) {
      result = { ...result, ok: false, error: "empty unconfirmed list" };
    }
  } catch (error) {
    result = { ok: false, offers: [], error: error.message || "collect failed" };
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
  return { ...result, retries, requests, retryAfterMs, responseHost, httpStatus, deferredMs,
    transportCode:result.ok ? undefined : transportCode,
    restricted: failureKind(denial) === "restricted", durationMs: Date.now() - start };
}

// Price leaders, warranty leaders and backups are per product, not a global
// cheapest-N list. Historic quotes can nominate a recheck, never set a price.
export function hotShops(offers, now = Date.now(), sources = [], targets, observations) {
  const index = priceCandidates(now);
  for (const o of offers) index.add(o);
  const {hot,leaders}=index.rank(sources,targets);
  if(observations){
    const linked=new Set(sources.filter(s=>s.platform==="liandong").map(s=>s.id));
    for(const r of leaders)if(r.offerId){
      const key=JSON.stringify([r.id,r.offerId]);
      observations.set(key,{at:now-r.age,linked:linked.has(r.id),plus:r.key.startsWith("chatgpt-plus:")});
    }
  }
  return hot;
}

// A successful shop scan does not mean its price leader was on that page.
// Measure only actual timestamp advances of the same offer. A new winner
// establishes a baseline, and unchanged old winners remain in the age counts.
export function leaderIntervals(previous,current,now){
  const group=()=>({leaders:0,within5m:0,within15m:0,intervals:[]});
  const result={all:group(),liandong:group(),plus:group()};
  for(const [key,o] of current){
    const prior=previous.get(key);
    for(const g of [result.all,o.linked&&result.liandong,o.plus&&result.plus]){
      if(!g)continue;
      g.leaders++;
      if(now-o.at<=300000)g.within5m++;
      if(now-o.at<=900000)g.within15m++;
      if(prior && o.at>prior.at)g.intervals.push(Math.ceil((o.at-prior.at)/1000));
    }
  }
  return result;
}

// Also used by the streaming audit. Retain just the best observed offer per
// source/bucket, not the whole public feed. This is NOT a public price filter.
export function priceCandidates(now) {
  const groups = new Map();
  // A cheaper expired listing may warrant a recheck but cannot displace
  // an active price winner, even if both listings belong to one shop.
  const compare = (a,b) => Number(a.age >= 60*minute) - Number(b.age >= 60*minute)
    || a.price - b.price || a.age - b.age;
  function add(o) {
    const age = now - Date.parse(o.lastSeenAt || o.capturedAt);
    const c = o.comparison;
    if (o.feeStatus==="unknown" || o.feeStatus==="estimated") return;
    if (!(age >= 0 && age < 86400000) || c?.version !== 5 || c.slug !== o.productSlug ||
        c.status !== "eligible" || !(o.price > 0) || !["in_stock","low_stock"].includes(o.status) ||
        (o.stockCount != null && o.stockCount <= 0) || ["pending","delisted"].includes(o.lifecycle)) return;
    const keys = [o.productSlug + (o.warranty ? ":long" : ":short")];
    if (o.productSlug==="chatgpt-plus" && !c.restricted) keys.push("chatgpt-plus:ordinary");
    if (c.monthlyExclusive) keys.push(o.productSlug + ":monthly");
    for (const key of keys) {
      if (!groups.has(key)) groups.set(key,new Map());
      const g = groups.get(key);
      const old = g.get(o.sourceId);
      const candidate = {price:o.price,age,id:o.id,title:o.sourceTitle??""};
      if (!old || compare(candidate,old)<0) g.set(o.sourceId,candidate);
    }
  }
  function rank(sources,targets) {
    // Apply the same anomalous low-price guard as the card grid before
    // assigning scarce leader slots. One vote per shop across all buckets.
    const minima=new Map(),floors=new Map();
    for(const [key,group] of groups){
      const slug=key.split(":")[0];
      if(!minima.has(slug))minima.set(slug,new Map());
      const votes=minima.get(slug);
      for(const [sid,o] of group)if(!votes.has(sid)||votes.get(sid).price>o.price)votes.set(sid,o);
    }
    for(const [slug,votes] of minima){
      if(votes.size<6)continue;
      const rows=[...votes.values()].sort((a,b)=>a.price-b.price);
      const plus=slug==="chatgpt-plus";
      let floor=rows[Math.floor((rows.length-1)/2)].price*(plus?0.35:0.2);
      if(plus||slug.endsWith("-free-account")||slug==="grok-account"||slug==="claude-account"){
        const seen=new Set(),band=[];
        for(const row of rows){
          if(plus){
            const key=row.title.normalize("NFKC").toLowerCase().replace(/[\s\p{P}\p{S}]/gu,"");
            if(seen.has(key))continue;
            seen.add(key);
          }
          band.push(row.price);
          if(band.length>=3 && row.price<=band.at(-3)*1.25){floor=Math.min(floor,band.at(-3));break}
        }
      }
      floors.set(slug,floor);
    }
    const failed = new Set(sources.filter(s=>s.collectStatus==="failed").map(s=>s.id));
    const hot = new Map(), leaders = [], nominations = [];
    for (const [key,g] of groups) {
      const plus = key.startsWith("chatgpt-plus:");
      const floor=floors.get(key.split(":")[0])??0;
      const top = [...g].filter(([id,o])=>!failed.has(id) && o.price>=floor)
        .sort((a,b)=>compare(a[1],b[1]) || a[0].localeCompare(b[0])).slice(0,plus ? 4 : 3);
      if (!top.length) continue;
      // Expired runner-ups are ordinary work. If every quote has aged
      // out, nominate only the best recovery candidate, not its whole tier.
      while(top.length>1 && top.at(-1)[1].age>=60*minute)top.pop();
      leaders.push({id:top[0][0],offerId:top[0][1].id,key,age:top[0][1].age});
      top.forEach(([id,offer],i)=>{
        hot.set(id,Math.min(hot.get(id) ?? Infinity,(i ? 5 : plus ? 3 : 4)*minute));
        if (targets && offer.id) nominations.push({id,offerId:offer.id,age:offer.age,rank:i ? 2 : plus ? 0 : 1});
      });
    }
    for (const {id,offerId} of nominations.sort((a,b)=>Number(a.rank===2)-Number(b.rank===2)||b.age-a.age||a.rank-b.rank)) {
      if (!targets.has(id)) targets.set(id,new Set());
      targets.get(id).add(offerId);
    }
    return {hot,leaders};
  }
  return {add,rank};
}
