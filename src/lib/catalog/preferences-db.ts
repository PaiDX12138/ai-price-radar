import Database from "better-sqlite3";
import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { catalogIndex, catalogAliases, catalogTarget } from "./queries";
import type { Mark, Preferences, PreferenceView } from "./preferences";

export const VISITOR_COOKIE = "radar-visitor";

let connection: Database.Database | undefined;
function db() {
  if (connection) return connection;
  const dir = join(process.cwd(), "data");
  mkdirSync(dir, { recursive: true });
  const sql = new Database(join(dir, "preferences.sqlite"));
  sql.pragma("journal_mode = WAL");
  sql.exec(`
    CREATE TABLE IF NOT EXISTS marks (
      visitor TEXT NOT NULL, kind TEXT NOT NULL, target TEXT NOT NULL,
      title TEXT NOT NULL, PRIMARY KEY(visitor, kind, target)
    );
    CREATE INDEX IF NOT EXISTS mark_targets ON marks(kind, target);
    CREATE TABLE IF NOT EXISTS mark_revision (id INTEGER PRIMARY KEY, value INTEGER NOT NULL);
    INSERT OR IGNORE INTO mark_revision VALUES (1, 0);
  `);
  connection = sql;
  return sql;
}

export function visitorId(token?: string) {
  return token && /^[a-f0-9]{64}$/.test(token) ? createHash("sha256").update(token).digest("hex") : "";
}

export function setMark(visitor: string, kind: Mark, target: string, active: boolean) {
  if (!visitor) return false;
  const index = catalogIndex();
  const { byId, sources } = index;
  const aliases = catalogAliases(index);
  target = catalogTarget(target, kind, aliases);
  const title = kind === "favorite" ? byId.get(target)?.sourceTitle : sources.get(target)?.name;
  // A withdrawn listing can still be removed from a saved list.
  if (active && title == null) return false;
  const sql = db();
  sql.transaction(() => {
    let dropped = 0;
    if (aliases.size) {
      const saved = sql.prepare("SELECT target FROM marks WHERE visitor=? AND kind=?").pluck().all(visitor, kind) as string[];
      for (const old of saved) {
        if (old !== target && catalogTarget(old, kind, aliases) === target)
          dropped += sql.prepare("DELETE FROM marks WHERE visitor=? AND kind=? AND target=?").run(visitor, kind, old).changes;
      }
    }
    const result = active
      ? sql.prepare("INSERT OR IGNORE INTO marks VALUES (?, ?, ?, ?)").run(visitor, kind, target, title)
      : sql.prepare("DELETE FROM marks WHERE visitor=? AND kind=? AND target=?").run(visitor, kind, target);
    if (result.changes || dropped) sql.prepare("UPDATE mark_revision SET value=value+1 WHERE id=1").run();
  })();
  return true;
}

type MarkRow = { kind: Mark; target: string; title: string };
let totals: { version: number; keys: string; favorite: Map<string, number>; block: Map<string, number> } | undefined;

function counts(sql: Database.Database, version: number, aliases: Map<string,string>) {
  const keys = JSON.stringify([...aliases]);
  if (totals?.version === version && totals.keys === keys) return totals;
  const query = aliases.size
    ? "SELECT kind, canon AS target, COUNT(DISTINCT visitor) AS n FROM (SELECT kind, visitor, radar_target(kind,target) canon FROM marks) GROUP BY kind, canon"
    : "SELECT kind, target, COUNT(*) AS n FROM marks GROUP BY kind, target";
  if (aliases.size) sql.function("radar_target", (kind: Mark, id: string) => catalogTarget(id, kind, aliases));
  const rows = sql.prepare(query)
    .all() as { kind: Mark; target: string; n: number }[];
  const next = { version, keys, favorite: new Map<string, number>(), block: new Map<string, number>() };
  for (const row of rows) next[row.kind].set(row.target, row.n);
  totals = next;
  return next;
}

export function readPreferences(visitor: string, view: PreferenceView, since?: string): Preferences | null {
  const sql = db();
  const index = catalogIndex();
  const { byId, sources, bySlug, version: catalog } = index;
  return sql.transaction(() => {
    const version = sql.prepare("SELECT value FROM mark_revision WHERE id=1").pluck().get() as number;
    const revision = createHash("sha256").update([visitor, view, catalog, version].join("|")).digest("base64url");
    if (revision === since) return null;

    const rows = visitor ? sql.prepare("SELECT kind, target, title FROM marks WHERE visitor=? ORDER BY rowid DESC")
      .all(visitor) as MarkRow[] : [];
    const aliases = catalogAliases(index);
    for (const row of rows) row.target = catalogTarget(row.target, row.kind, aliases);
    const unique = [...new Map(rows.map(row => [row.kind + ":" + row.target, row])).values()];
    const favorites = unique.filter(row => row.kind === "favorite");
    const blocked = unique.filter(row => row.kind === "block");
    const state: Preferences = {
      revision, catalog,
      favorites: favorites.map(row => row.target),
      blocked: blocked.map(row => row.target),
      favoriteCounts: {}, blockCounts: {},
    };
    if (view === "board") return state;
    const all = counts(sql, version, aliases);
    const include = (id: string, sourceId: string) => {
      const f = all.favorite.get(id);
      const b = all.block.get(sourceId);
      if (f) state.favoriteCounts[id] = f;
      if (b) state.blockCounts[sourceId] = b;
    };
    if (view === "drawer") {
      state.savedOffers = favorites.map(({ target: id, title }) => {
        const row = byId.get(id);
        const source = row && sources.get(row.sourceId);
        if (!row || !source) return { id, title };
        include(id, source.id);
        return { id, title, offer: { ...row, source } };
      });
      state.savedShops = blocked.map(({ target: id, title }) => ({
        id, title, source: sources.get(id),
      }));
    } else {
      const slug=view.slice("product:".length);
      if("market" in index){
        if(all.favorite.size||all.block.size){
          const q=index.market.prepare("SELECT oid,sid FROM cards WHERE hidden=0 AND slug=? AND seen>=?");
          for(const row of q.iterate(slug,Date.now()-86400000) as Iterable<{oid:string;sid:string}>)include(row.oid,row.sid);
        }
      }else for (const offer of bySlug.get(slug) ?? []) include(offer.id, offer.sourceId);
    }
    return state;
  })();
}
