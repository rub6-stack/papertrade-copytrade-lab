import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { PtEvent } from "./types.js";

export interface EventStore {
  mode: "sqlite" | "memory";
  path: string;
  upsert(events: PtEvent[]): number;
  all(): PtEvent[];
  getMeta(key: string): string | null;
  setMeta(key: string, value: string): void;
  count(): number;
}

export function openStore(filePath: string): EventStore {
  try {
    if (filePath !== ":memory:") mkdirSync(dirname(filePath), { recursive: true });
    const db = new DatabaseSync(filePath);
    db.exec(`
      CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
      CREATE TABLE IF NOT EXISTS events (
        position_id TEXT,
        kind TEXT,
        time INTEGER,
        coin TEXT,
        wallet TEXT,
        side INTEGER,
        leverage REAL,
        margin REAL,
        notional REAL,
        price REAL,
        pnl REAL,
        source TEXT,
        PRIMARY KEY (position_id, kind, time)
      );
    `);
    const upsert = db.prepare(`INSERT OR IGNORE INTO events
      (position_id, kind, time, coin, wallet, side, leverage, margin, notional, price, pnl, source)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    const read = db.prepare(`SELECT * FROM events ORDER BY time`);
    const metaGet = db.prepare(`SELECT value FROM meta WHERE key = ?`);
    const metaSet = db.prepare(`INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`);
    const countStmt = db.prepare(`SELECT COUNT(*) AS n FROM events`);
    return {
      mode: "sqlite",
      path: filePath,
      upsert(events) {
        let n = 0;
        for (const event of events) {
          const result = upsert.run(
            event.positionId ?? `${event.wallet}:${event.time}`,
            event.kind,
            event.time,
            event.coin,
            event.wallet,
            event.side,
            event.leverage,
            event.margin,
            event.notional,
            event.price,
            event.pnl ?? null,
            event.source,
          );
          n += Number(result.changes ?? 0);
        }
        return n;
      },
      all() {
        return read.all().map(rowToEvent);
      },
      getMeta(key) {
        const row = metaGet.get(key) as { value?: string } | undefined;
        return row?.value ?? null;
      },
      setMeta(key, value) {
        metaSet.run(key, value);
      },
      count() {
        const row = countStmt.get() as { n: number };
        return Number(row?.n ?? 0);
      },
    };
  } catch {
    return memoryStore();
  }
}

function memoryStore(): EventStore {
  const rows = new Map<string, PtEvent>();
  const meta = new Map<string, string>();
  return {
    mode: "memory",
    path: ":memory:",
    upsert(events) {
      let n = 0;
      for (const event of events) {
        const key = `${event.positionId ?? event.wallet}:${event.kind}:${event.time}`;
        if (rows.has(key)) continue;
        rows.set(key, event);
        n += 1;
      }
      return n;
    },
    all() {
      return [...rows.values()].sort((a, b) => a.time - b.time);
    },
    getMeta: (key) => meta.get(key) ?? null,
    setMeta: (key, value) => {
      meta.set(key, value);
    },
    count: () => rows.size,
  };
}

function rowToEvent(row: Record<string, unknown>): PtEvent {
  return {
    time: Number(row.time),
    kind: row.kind as PtEvent["kind"],
    coin: row.coin as PtEvent["coin"],
    wallet: String(row.wallet),
    side: Number(row.side) === 1 ? 1 : -1,
    leverage: Number(row.leverage),
    margin: Number(row.margin),
    notional: Number(row.notional),
    price: Number(row.price),
    pnl: row.pnl == null ? undefined : Number(row.pnl),
    positionId: String(row.position_id),
    source: String(row.source),
  };
}
