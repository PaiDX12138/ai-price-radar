// Each product's entire market must stay together: the outlier floor and all
// warranty, source and price comparisons are per slug. Run one shard at a time.
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {closeSync,mkdtempSync,openSync,readFileSync,rmSync,writeFileSync} from "node:fs";
import {dirname,join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {scan} from "../collectors/catalog-scan.mjs";

const [input,report]=process.argv.slice(2);
assert.ok(input && report,"usage: node scripts/test-catalog-partitions.mjs snapshot.json report.json");
const sizes=new Map();
const {data,count}=await scan(input,o=>sizes.set(o.productSlug,1+(sizes.get(o.productSlug)||0)));
const products=new Set(data.products.map(p=>p.slug));
const owner=new Map(), groups=[];
for(const [slug,n] of [...sizes].sort((a,b)=>b[1]-a[1])){
  assert.ok(products.has(slug),"unrecognized product in snapshot");
  let g=groups.find(b=>b.size+n<=40000);
  if(!g){ g={size:0,written:0,buf:""}; groups.push(g); }
  owner.set(slug,g);
  g.size+=n;
}
const dir=mkdtempSync(join(dirname(resolve(report)),".regression-"));
const runner=fileURLToPath(new URL("./test-catalog-comparison.mjs",import.meta.url));
const merged=new Map();
try{
  if(groups.length>1){
    for(const [i,g] of groups.entries()){
      g.path=join(dir,i+".json");
      g.fd=openSync(g.path,"wx",0o600);
      g.buf='{"offers":[';
    }
    const pass=await scan(input,o=>{
      const g=owner.get(o.productSlug);
      g.buf+=(g.written++?",":"")+JSON.stringify(o);
      if(g.buf.length>131072){writeFileSync(g.fd,g.buf);g.buf="";}
    });
    assert.equal(pass.count,count);
    assert.equal(pass.data.generatedAt,data.generatedAt);
    const tail='],'+JSON.stringify(data).slice(1);
    for(const g of groups){
      assert.equal(g.written,g.size);
      writeFileSync(g.fd,g.buf+tail);
      closeSync(g.fd);
      delete g.fd;
      g.buf="";
    }
  }
  for(const [i,g] of groups.entries()){
    const file=join(dir,i+".report");
    const log=execFileSync(process.execPath,["--max-old-space-size=416","--max-semi-space-size=4",
      runner,"--snapshot",g.path||input,"--report",file],{encoding:"utf8"});
    const result=readFileSync(file,"utf8");
    const rows=JSON.parse(result);
    assert.equal(rows.length,products.size);
    for(const row of rows){
      if((owner.get(row.slug)??groups[0])===g){
        assert.ok(products.has(row.slug)&&!merged.has(row.slug));
        merged.set(row.slug,row);
      }else assert.equal(row.visible,0);
    }
    console.log("partition",i+1,"/",groups.length,log.trim().split("\n").at(-1));
  }
  assert.equal(merged.size,products.size);
  const rows=[...products].map(s=>merged.get(s));
  writeFileSync(report,JSON.stringify(rows,null,2),{flag:"wx",mode:0o600});
  console.log("PASS groups="+rows.length,"priced="+rows.filter(r=>r.eligible).length,
    "eligibleLive="+rows.reduce((n,r)=>n+r.eligible,0),"rows="+count);
}finally{
  for(const g of groups)if(g.fd!=null)closeSync(g.fd);
  rmSync(dir,{recursive:true,force:true});
}
