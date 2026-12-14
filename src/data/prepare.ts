import type { Bar, Coin, FlowBar, PtEvent, Side, WalletStat } from "./types.js";

const MINUTE = 60_000;

export function floorMinute(t: number): number {
  return Math.floor(t / MINUTE) * MINUTE;
}

function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function mean(values: number[]): number {
  if (!values.length) return 0;
  return values.reduce((s, v) => s + v, 0) / values.length;
}

function std(values: number[]): number {
  if (values.length < 2) return 0;
  const m = mean(values);
  const v = values.reduce((s, x) => s + (x - m) ** 2, 0) / values.length;
  return Math.sqrt(v);
}

/** Rolling z of `value` against the previous `window` bars, excluding the current bar. */
function priorZ(values: number[], index: number, window: number): number | null {
  const from = Math.max(0, index - window);
  const slice = values.slice(from, index);
  if (slice.length < 30) return null;
  const s = std(slice);
  if (s === 0) return null;
  return (values[index] - mean(slice)) / s;
}

export function buildFlow(bars: Bar[], events: PtEvent[], coin: Coin): FlowBar[] {
  const buckets = new Map<number, PtEvent[]>();
  for (const event of events) {
    if (event.coin !== coin) continue;
    const key = floorMinute(event.time);
    const list = buckets.get(key);
    if (list) list.push(event);
    else buckets.set(key, [event]);
  }

  const raw = bars.map((bar) => {
    const list = buckets.get(bar.t) ?? [];
    const opens = list.filter((e) => e.kind === "open");
    const wallets = new Set(opens.map((e) => e.wallet));
    const longApes = new Set(opens.filter((e) => e.side === 1).map((e) => e.wallet)).size;
    const shortApes = new Set(opens.filter((e) => e.side === -1).map((e) => e.wallet)).size;
    const levs = opens.map((e) => e.leverage);
    const liqs = list.filter((e) => e.kind === "liquidation");
    let liqLongNot = 0;
    let liqShortNot = 0;
    for (const liq of liqs) {
      const notional = liq.notional || liq.margin * liq.leverage;
      if (liq.side === 1) liqLongNot += notional;
      else liqShortNot += notional;
    }
    const apes = wallets.size;
    const ret = bar.o > 0 ? bar.c / bar.o - 1 : null;
    return {
      t: bar.t,
      apes,
      longApes,
      shortApes,
      closes: list.filter((e) => e.kind === "close").length,
      liqN: liqs.length,
      liqLongNot,
      liqShortNot,
      levSum: levs.reduce((s, v) => s + v, 0),
      levN: levs.length,
      hiLev: opens.filter((e) => e.leverage >= 500).length,
      levs,
      ret,
    };
  });

  const apeSeries = raw.map((r) => r.apes);
  const liqSeries = raw.map((r) => r.liqN);
  const rets = raw.map((r) => r.ret ?? 0);

  return raw.map((row, i) => {
    const denom = row.longApes + row.shortApes;
    const from = Math.max(0, i - 239);
    const window = rets.slice(from, i + 1).filter((_, idx) => raw[from + idx].ret != null);
    const levMed = median(row.levs);
    return {
      t: row.t,
      apes: row.apes,
      longApes: row.longApes,
      shortApes: row.shortApes,
      closes: row.closes,
      liqN: row.liqN,
      liqLongNot: row.liqLongNot,
      liqShortNot: row.liqShortNot,
      levSum: row.levSum,
      levN: row.levN,
      hiLev: row.hiLev,
      imb: denom > 0 ? (row.longApes - row.shortApes) / denom : null,
      apeZ: priorZ(apeSeries, i, 240),
      liqZ: priorZ(liqSeries, i, 240),
      levMed,
      hiLevShare: row.levN > 0 ? row.hiLev / row.levN : null,
      ret: row.ret,
      sd: window.length >= 30 ? std(window) : null,
    };
  });
}

export interface RatioPoint {
  t: number;
  longShare: number;
  nextBps: number;
}

export function ratioScatter(flow: FlowBar[], bars: Bar[]): RatioPoint[] {
  const out: RatioPoint[] = [];
  for (let i = 0; i < flow.length - 1; i++) {
    const n = flow[i].longApes + flow[i].shortApes;
    if (n < 5) continue;
    const share = flow[i].longApes / n;
    const next = bars[i + 1].c / bars[i].c - 1;
    out.push({ t: flow[i].t, longShare: share, nextBps: next * 1e4 });
  }
  return out;
}

/** Causal rule: bucket stats use only bars strictly before `i`. */
export function ratioSideAt(points: RatioPoint[], indexTime: number, minN = 30): Side | 0 {
  const past = points.filter((p) => p.t < indexTime);
  if (past.length < minN) return 0;
  const buckets = [
    { lo: 0, hi: 0.4, xs: [] as number[] },
    { lo: 0.4, hi: 0.6, xs: [] as number[] },
    { lo: 0.6, hi: 1.01, xs: [] as number[] },
  ];
  for (const p of past) {
    const b = buckets.find((bucket) => p.longShare >= bucket.lo && p.longShare < bucket.hi);
    b?.xs.push(p.nextBps);
  }
  const current = points.find((p) => p.t === indexTime);
  if (!current) return 0;
  const bucket = buckets.find((b) => current.longShare >= b.lo && current.longShare < b.hi);
  if (!bucket || bucket.xs.length < 12) return 0;
  const avg = mean(bucket.xs);
  if (Math.abs(avg) < 0.5) return 0;
  return avg > 0 ? 1 : -1;
}

export function summarizeWallets(events: PtEvent[]): Map<string, WalletStat> {
  const map = new Map<string, WalletStat>();
  const opens = new Map<string, PtEvent>();
  const ordered = [...events].sort((a, b) => a.time - b.time);
  for (const event of ordered) {
    const id = event.positionId ?? `${event.wallet}:${event.time}:${event.kind}`;
    if (event.kind === "open") {
      opens.set(id, event);
      continue;
    }
    const open = event.positionId ? opens.get(event.positionId) : undefined;
    let stat = map.get(event.wallet);
    if (!stat) {
      stat = {
        wallet: event.wallet,
        pnl: 0,
        trades: 0,
        wins: 0,
        liqs: 0,
        holdMsSum: 0,
        holdN: 0,
        lastSide: event.side,
        lastTime: event.time,
        negWeeks: 0,
        dropped: false,
      };
      map.set(event.wallet, stat);
    }
    const pnl = event.pnl ?? 0;
    stat.pnl += pnl;
    stat.trades += 1;
    if (pnl > 0) stat.wins += 1;
    if (event.kind === "liquidation") stat.liqs += 1;
    if (open) {
      stat.holdMsSum += Math.max(0, event.time - open.time);
      stat.holdN += 1;
      stat.lastSide = open.side;
    } else {
      stat.lastSide = event.side;
    }
    stat.lastTime = event.time;
  }
  return map;
}

export function apeBuckets(flow: FlowBar[], bars: Bar[]): { label: string; n: number; pUp: number | null; avgRetBps: number | null; avgAbsBps: number | null }[] {
  const defs = [
    { label: "0", test: (n: number) => n === 0 },
    { label: "1-4", test: (n: number) => n >= 1 && n <= 4 },
    { label: "5-9", test: (n: number) => n >= 5 && n <= 9 },
    { label: "10-19", test: (n: number) => n >= 10 && n <= 19 },
    { label: "20+", test: (n: number) => n >= 20 },
  ];
  return defs.map((def) => {
    const rets: number[] = [];
    for (let i = 0; i < flow.length - 1; i++) {
      if (!def.test(flow[i].apes)) continue;
      rets.push(bars[i + 1].c / bars[i].c - 1);
    }
    if (!rets.length) return { label: def.label, n: 0, pUp: null, avgRetBps: null, avgAbsBps: null };
    const ups = rets.filter((r) => r > 0).length;
    return {
      label: def.label,
      n: rets.length,
      pUp: ups / rets.length,
      avgRetBps: mean(rets) * 1e4,
      avgAbsBps: mean(rets.map((r) => Math.abs(r))) * 1e4,
    };
  });
}
