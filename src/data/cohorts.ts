import type { Bar, Coin, FlowBar, PtEvent, Side } from "./types.js";
import { floorMinute } from "./prepare.js";

function bucket(share: number): number {
  if (share < 0.4) return 0;
  if (share < 0.6) return 1;
  return 2;
}

/** Causal long/short-ratio rule. 0 means no trade. */
export function ratioSides(flow: FlowBar[], bars: Bar[]): number[] {
  const sums = [0, 0, 0];
  const ns = [0, 0, 0];
  const out = bars.map(() => 0);
  for (let i = 0; i < bars.length - 1; i++) {
    const n = flow[i].longApes + flow[i].shortApes;
    if (n >= 5) {
      const b = bucket(flow[i].longApes / n);
      if (ns[b] >= 12) {
        const avg = sums[b] / ns[b];
        if (Math.abs(avg) >= 0.5) out[i] = avg > 0 ? 1 : -1;
      }
    }
    const prevN = i > 0 ? flow[i - 1].longApes + flow[i - 1].shortApes : 0;
    if (i > 0 && prevN >= 5 && bars[i - 1].c > 0) {
      const share = flow[i - 1].longApes / prevN;
      const b = bucket(share);
      const nextBps = (bars[i].c / bars[i - 1].c - 1) * 1e4;
      sums[b] += nextBps;
      ns[b] += 1;
    }
  }
  return out;
}

function weekStart(t: number): number {
  const d = new Date(t);
  const day = d.getUTCDay();
  const mondayOffset = (day + 6) % 7;
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - mondayOffset);
}

/** Top-200 smart wallets, rebuilt each Monday from the prior 30 days. No lookahead. */
export function smartDirs(bars: Bar[], events: PtEvent[], coin: Coin): number[] {
  const mine = events.filter((e) => e.coin === coin).sort((a, b) => a.time - b.time);
  const out = bars.map(() => 0);
  let cursor = 0;
  let smart = new Set<string>();
  let builtFor = -1;
  const opens = new Map<string, PtEvent>();

  for (let i = 0; i < bars.length; i++) {
    const start = weekStart(bars[i].t);
    if (start !== builtFor) {
      builtFor = start;
      const from = start - 30 * 86400000;
      const byWallet = new Map<string, { pnl: number; n: number; liq: number }>();
      for (const event of mine) {
        if (event.time >= start) break;
        if (event.time < from || event.kind === "open") continue;
        const row = byWallet.get(event.wallet) ?? { pnl: 0, n: 0, liq: 0 };
        row.pnl += event.pnl ?? 0;
        row.n += 1;
        if (event.kind === "liquidation") row.liq += 1;
        byWallet.set(event.wallet, row);
      }
      const ranked = [...byWallet.entries()]
        .filter(([, row]) => row.n >= 30 && row.pnl > 0 && row.liq / row.n < 0.6)
        .sort((a, b) => b[1].pnl - a[1].pnl)
        .slice(0, 200)
        .map(([wallet]) => wallet);
      smart = new Set(ranked);
    }
    while (cursor < mine.length && mine[cursor].time < bars[i].t + 60_000) {
      const event = mine[cursor];
      cursor += 1;
      if (event.kind === "open" && event.positionId) opens.set(event.positionId, event);
      if (floorMinute(event.time) !== bars[i].t || event.kind !== "open") continue;
      if (!smart.has(event.wallet)) continue;
      out[i] += event.side;
    }
  }
  return out;
}

export function signOf(value: number | null | undefined): Side | 0 {
  if (value == null || value === 0 || Number.isNaN(value)) return 0;
  return value > 0 ? 1 : -1;
}
