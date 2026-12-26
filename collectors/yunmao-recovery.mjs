// Revisit only exhausted, plain gateway failures. Never renew an offer or
// remove an explicit cooldown. The worker must collect a real open inventory
// before any other shop can be promoted.
import { collectFailBackoffMs } from "./shops-db.mjs";

const minute = 60000;
export function scheduleYunmao(db,{verified=false,now=Date.now()}={}) {
  const iso = t=>new Date(t).toISOString();
  const at=iso(now);
  return db.transaction(()=>{
    if (db.prepare("SELECT 1 FROM shop_host_pauses WHERE host='catfk.com' AND until_at>?").get(at)) return 0;
    const rows=db.prepare(`SELECT id,last_collect_at,last_collect_ok,last_error,next_collect_at,
        fail_count,cooldown_until,lease_until,status FROM shops
      WHERE enabled=1 AND collector_kind='shopApi' AND platform='yunmao'
        AND rtrim(base_url,'/')='https://catfk.com' AND length(shop_token)>0
        AND status IN ('active','probe_failed') ORDER BY last_collect_at,id`).all();
    if (!verified && rows.some(r=>r.lease_until>=at || r.next_collect_at<=at ||
        Date.parse(r.last_collect_at)>now-5*minute)) return 0;
    const update=db.prepare("UPDATE shops SET next_collect_at=? WHERE id=?");
    let count=0;
    for (const row of rows) {
      if (row.last_collect_ok!==0 || !(row.fail_count>0) ||
          !/^(?:catfk\.com:)?HTTP 502$/i.test(row.last_error || "") ||
          row.lease_until>=at || row.cooldown_until>at) continue;
      const last=Date.parse(row.last_collect_at);
      const next=Date.parse(row.next_collect_at);
      // Skip manually delayed deadlines and already staggered recovery jobs.
      if (!(last<=now-5*minute && next===last+collectFailBackoffMs(row.fail_count))) continue;
      const due=now+count*3000;
      if (next<=due) continue;
      count+=update.run(iso(due),row.id).changes;
      if (!verified) break;
    }
    return count;
  }).immediate();
}
