import { createReadStream, openSync, writeFileSync, closeSync, fsyncSync } from 'node:fs';
import assert from 'node:assert/strict';
import { reclassifyOffer,classificationVersion } from '../collectors/persist.mjs';
import { normalizeKamiOfferUrl } from '../collectors/kami-links.mjs';
import { seedProducts } from '../collectors/classify.mjs';
const [input,output] = process.argv.slice(2);
const products = seedProducts(), version = classificationVersion();
assert.equal(products.length,127);
const units = new Map(products.map(p=>[p.slug,p.priceUnit]));

// Read one top-level offers array, ignoring quotes/braces inside strings.
// Retain only metadata plus the current offer, even for compact one-line JSON.
async function scan(path, row) {
  let meta='', part='', depth=0, count=0, inside=false, quote=false, esc=false, done=false;
  let state='start';
  const ws = c => c===' ' || c==='\r' || c==='\t' || c==='\n';
  for await (const chunk of createReadStream(path,{encoding:'utf8',highWaterMark:65536})) {
    let from=0;
    for(let i=0;i<chunk.length;i++) {
      const c=chunk[i];
      if(quote) {
        if(esc) esc=false;
        else if(c==='\\') esc=true;
        else if(c==='"') quote=false;
        continue;
      }
      if(inside && depth===2) {
        if(ws(c)) continue;
        if(c===']' && state!=='next') {
          inside=false; done=true; depth--; from=i; continue;
        }
        if(c===',' && state==='end') {state='next';continue;}
        if(c!=='{' || state==='end') throw Error('Invalid offer separator at '+count);
        from=i; state='row';
      }
      if(c==='"') {quote=true;continue;}
      if(c==='[' && depth===1 && /"offers"\s*:\s*$/.test(meta.slice(-256)+chunk.slice(Math.max(from,i-256),i))) {
        if(done) throw Error('Duplicate offers');
        meta+=chunk.slice(from,i+1);
        inside=true; depth++; from=i+1; continue;
      }
      if(c==='{' || c==='[') depth++;
      if(c==='}' || c===']') {
        depth--;
        if(inside && depth===2) {
          if(c!=='}') throw Error('Invalid row');
          if(row) row(JSON.parse(part+chunk.slice(from,i+1)),count);
          count++; part=''; state='end'; from=i+1;
        }
      }
    }
    if(!inside) meta+=chunk.slice(from);
    else if(row && state==='row') part+=chunk.slice(from);
  }
  assert.ok(done && !quote && !depth && count>0,'Empty or incomplete catalog');
  const data=JSON.parse(meta);
  assert.ok(Array.isArray(data.offers) && data.offers.length===0 && Array.isArray(data.sources) && Array.isArray(data.products));
  delete data.offers;
  return {data,count};
}

assert.ok(input && output, 'usage: node scripts/stream-catalog.mjs INPUT NEW_OUTPUT | INPUT --verify API_JSON | INPUT --audit');
let seen16688=0;
const freshBySource = new Map();
const now=Date.now();
const candidates = output==="--audit" ? (await import("../collectors/shop-refresh.mjs")).priceCandidates(now) : null;
const cutoff=process.argv.find(a=>a.startsWith("--since="))?.slice(8);
const since=cutoff ? Date.parse(cutoff) : 0;
assert.ok(Number.isFinite(since));
const {data,count}=await scan(input,output==='--audit'?o=>{
  assert.ok(o.comparison?.version===5 && o.comparison.slug===o.productSlug && units.has(o.productSlug)
    && o.comparison.unit===units.get(o.productSlug) && !!o.warranty===(o.comparison.warranty.kind==='long')
    && (o.comparison.status==='eligible')===!o.comparison.reasons.length);
  candidates.add(o);
  const linked = o.collectorKind==='shop16688'||o.sourceId?.startsWith('16688-');
  if(linked) seen16688++;
  const age=now-Date.parse(o.lastSeenAt||o.capturedAt);
  if (age>=0 && age<900000 && now-age>=since && !["delisted","pending"].includes(o.lifecycle)) {
    const row=freshBySource.get(o.sourceId) ?? {rows:0,linked};
    row.rows++;
    freshBySource.set(o.sourceId,row);
  }
}:null);
if (output==='--audit') {
  assert.equal(data.classificationVersion,version);
  assert.deepEqual(data.products,products);
  let fresh=0,fresh16688=0,freshLiandong=0,fresh16688Shops=0,freshS226314=0,freshYunmao=0,freshYunmaoShops=0;
  for (const s of data.sources) {
    const row=freshBySource.get(s.id);
    if (!row || s.collectStatus==="failed") continue;
    fresh+=row.rows;
    if(row.linked) {
      fresh16688+=row.rows;
      fresh16688Shops++;
      if (s.id==="16688-s226314" || s.id==="16688-ss11") freshS226314+=row.rows;
    }
    if(s.platform==="liandong") freshLiandong+=row.rows;
    if(s.platform==="yunmao"){freshYunmao+=row.rows;freshYunmaoShops++;}
  }
  const {hot,leaders}=candidates.rank(data.sources);
  const leaderAges=leaders.map(r=>r.age).sort((a,b)=>a-b);
  const hotCoverage={shops:hot.size,buckets:leaders.length,
    within5m:leaders.filter(r=>r.age<300000).length,within15m:leaders.filter(r=>r.age<900000).length,
    within60m:leaders.filter(r=>r.age<3600000).length,
    p95Seconds:Math.round(leaderAges[Math.ceil(leaderAges.length*.95)-1]/1000)||null,
    plusSeconds:Object.fromEntries(leaders.filter(r=>r.key.startsWith("chatgpt-plus:")).map(r=>[r.key,Math.round(r.age/1000)]))};
  console.log('AUDIT_OK',JSON.stringify({count,hotCoverage,seen16688,fresh,fresh16688,fresh16688Shops,freshS226314,freshLiandong,freshYunmao,freshYunmaoShops,time:data.generatedAt}));
  if (process.argv.includes("--require-fresh-16688")) assert.ok(fresh16688>0,"No fresh 16688 publication");
  if (process.argv.includes("--require-fresh")) {
    assert.ok(fresh16688>0 && freshLiandong>0,"No fresh 16688 or linked-shop publication");
  }
  if(process.argv.includes('--require-16688')) assert.ok(seen16688>0,'No public 16688 offers');
} else if (output==='--verify') {
  const {readFileSync}=await import('node:fs');
  const m=JSON.parse(readFileSync(process.argv[4],'utf8'));
  assert.ok(m.ok && m.isDemo===false && !m.degraded && m.comparisonVersion===5 && m.productCount===127);
  assert.equal(m.offerCount,count);
  assert.equal(m.generatedAt,data.generatedAt);
  assert.equal(data.classificationVersion,version);
  console.log('API_OK',{count,groups:m.productCount,version:m.comparisonVersion,time:data.generatedAt});
  process.exitCode=0;
} else {
const kinds=new Map(data.sources.map(s=>[s.id,s.collectorKind]));
const fd=openSync(output,'wx',0o600);
let changed=0, classified=0, comparable=0, buf='{"offers":[';
function flush(){writeFileSync(fd,buf);buf='';}
try {
  console.log('BEGIN',input,'rows='+count);
  const result=await scan(input,(old,i)=>{
    const url=normalizeKamiOfferUrl(old,old.collectorKind||kinds.get(old.sourceId));
    const next=reclassifyOffer({...old,url});
    const {productSlug,warranty,comparison}=next;
    assert.ok(next.id===old.id && units.has(productSlug) && comparison.slug===productSlug &&
      comparison.version===5 && comparison.unit===units.get(productSlug) &&
      warranty===(comparison.warranty.kind==='long') && (comparison.status==='eligible')===!comparison.reasons.length);
    if(old.productSlug!==productSlug || old.warranty!==warranty) changed++;
    if(productSlug!=='other-product') classified++;
    if(comparison.status==='eligible') comparable++;
    // Preserve original URL, stock/price, lifecycle, IDs and timestamps.
    delete old.classified;
    buf+=(i?',':'')+JSON.stringify({...old,productSlug,warranty,comparison});
    if(buf.length>=131072) flush();
    if((i+1)%10000===0) console.log('progress',i+1,'/',count,'rssMiB',Math.round(process.memoryUsage().rss/1048576));
  });
  assert.equal(result.count,count);
  assert.equal(data.generatedAt,result.data.generatedAt);
  data.products=products;
  data.classificationVersion=version;
  data.reclassifiedAt=new Date().toISOString();
  data.stats={...data.stats,productSeeds:products.length,offersClassified:classified,offersOther:count-classified,offersComparable:comparable};
  buf+='],'+JSON.stringify(data).slice(1)+'\n';
  flush();fsyncSync(fd);
}finally{closeSync(fd);}
const check=await scan(output,o=>{assert.equal(o.productSlug,o.comparison.slug);});
assert.equal(check.count,count);
assert.equal(check.data.classificationVersion,version);
assert.equal(check.data.generatedAt,data.generatedAt);
console.log('STREAM_OK',{count,changed,classified,comparable,peakMiB:Math.ceil(process.resourceUsage().maxRSS/1024)});
}
