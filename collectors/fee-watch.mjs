// Separate projection: an unverified price can schedule work but never win.
// Rows are replaced transactionally alongside cards; no full raw scans on ticks.
const minute=60000;
export function watchWriter(db){
  db.exec(`CREATE TABLE IF NOT EXISTS fee_watch67(
    rid INTEGER PRIMARY KEY REFERENCES raw(rid) ON DELETE CASCADE,
    slug TEXT NOT NULL, listed REAL NOT NULL, retry INTEGER NOT NULL DEFAULT 0);
    CREATE INDEX IF NOT EXISTS watch_low67 ON fee_watch67(slug,listed,rid)`);
  const add=db.prepare(`INSERT INTO fee_watch67(rid,slug,listed) VALUES(?,?,?)
    ON CONFLICT(rid) DO UPDATE SET slug=excluded.slug,listed=excluded.listed,
    retry=CASE WHEN listed<>excluded.listed OR slug<>excluded.slug THEN 0 ELSE retry END`);
  const drop=db.prepare("DELETE FROM fee_watch67 WHERE rid=?");
  return (rid,o,shape)=>{
    if(shape && ["unknown","estimated"].includes(o.feeStatus) &&
        ["in_stock","low_stock"].includes(o.status) && (o.stockCount==null||o.stockCount>0) &&
        o.lifecycle!=="pending" && o.lifecycle!=="delisted" &&
        /^https:\/\/(?:wzyp\.cn\/item|www\.16688\.com\.cn\/goods)\/[\w-]+$/.test(o.url)){
      const listed=o.listedPrice??o.price;
      if(Number.isFinite(listed)&&listed>0){add.run(rid,o.productSlug,listed);return}
    }
    drop.run(rid);
  };
}
export function watchQueue(db,now=Date.now(),shops){
  // An orphan, disabled shop or active backoff must not monopolize the
  // short list. Keep the two databases separate (no ATTACH on the writer).
  const allowed=shops && new Set(shops.prepare(`SELECT id FROM shops WHERE enabled=1 AND
    status='active' AND fail_count=0 AND coalesce(cooldown_until,'')<=?
    AND (lease_until IS NULL OR lease_until<?)`).pluck().all(...Array(2).fill(new Date(now).toISOString())));
  const floors=new Map();
  for(const r of db.prepare(`SELECT c.slug,min(c.price) low FROM cards c JOIN sources s USING(sid)
    WHERE hidden=0 AND pending=0 AND standard=1 AND stocked=1 AND s.failed=0
    AND seen>? AND seen<=? GROUP BY c.slug`).iterate(now-60*minute,now))floors.set(r.slug,r.low);
  const sql=db.prepare(`SELECT c.sid,c.oid,w.listed,c.seen FROM fee_watch67 w
    JOIN cards c ON c.rid=w.rid JOIN sources s ON c.sid=s.sid
    WHERE w.slug=? AND w.listed<=? AND w.retry<=? AND c.seen>? AND c.seen<=?
      AND s.failed=0 AND c.standard=0 AND c.hidden=0 AND c.stocked=1 AND c.pending=0
    ORDER BY w.listed,w.rid`);
  const picks=[];
  for(const slug of db.prepare("SELECT DISTINCT slug FROM fee_watch67").pluck().iterate()){
    const low=floors.get(slug),owners=new Set();
    for(const row of sql.iterate(slug,low??Number.MAX_SAFE_INTEGER,now,now-1440*minute,now)){
      if((allowed && !allowed.has(row.sid)) || owners.has(row.sid))continue;
      owners.add(row.sid);
      picks.push({...row,slug,rank:owners.size,ratio:low?row.listed/low:0});
      if(owners.size===3)break;
    }
  }
  const chosen=new Map();
  for(const x of picks.sort((a,b)=>a.rank-b.rank || Number(b.slug==="chatgpt-plus")-Number(a.slug==="chatgpt-plus") ||
      a.ratio-b.ratio || a.seen-b.seen)){
    if(!chosen.has(x.sid))chosen.set(x.sid,x.oid);
    if(chosen.size>=48)break;
  }
  return chosen;
}
export function deferCheck(db,sid,oid,now=Date.now()){
  db.prepare(`UPDATE fee_watch67 SET retry=? WHERE rid=(SELECT rid FROM cards WHERE sid=? AND oid=?)`)
    .run(now+15*minute,sid,oid);
}
export function promoteChecks(db,checks,now=Date.now()){
  const at=new Date(now).toISOString();
  const update=db.prepare(`UPDATE shops SET next_collect_at=? WHERE id=? AND enabled=1
    AND status='active' AND fail_count=0 AND lease_owner IS NULL AND coalesce(cooldown_until,'')<=?
    AND (last_collect_at IS NULL OR last_collect_at<=?) AND next_collect_at>?`);
  const before=new Date(now-3*minute).toISOString();
  return db.transaction(()=>{
    let n=0;
    for(const id of checks.keys())n+=update.run(at,id,at,before,at).changes;
    return n;
  })();
}
