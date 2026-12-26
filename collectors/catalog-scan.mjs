import { createReadStream } from 'node:fs';
import assert from 'node:assert/strict';
// Read one top-level offers array, ignoring quotes/braces inside strings.
// Retain only metadata plus the current offer, even for compact one-line JSON.
export async function scan(path, row) {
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
