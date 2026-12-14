import { esoSnap } from "../astro/signals.js";
import type { Bar, FlowBar } from "../data/types.js";

export interface Finding {
  feature: string;
  target: string;
  n: number;
  rhoIs: number;
  rhoOos: number | null;
  pIs: number;
  q: number;
  label: "echt" | "toeval";
  side: 1 | -1;
}

const TARGETS = [
  { id: "ret1", bars: 1, kind: "ret" as const },
  { id: "ret5", bars: 5, kind: "ret" as const },
  { id: "ret15", bars: 15, kind: "ret" as const },
  { id: "ret60", bars: 60, kind: "ret" as const },
  { id: "liq5", bars: 5, kind: "liq" as const },
];

function pearson(xs: number[], ys: number[]): number | null {
  if (xs.length < 30) return null;
  const mx = xs.reduce((s, v) => s + v, 0) / xs.length;
  const my = ys.reduce((s, v) => s + v, 0) / ys.length;
  let num = 0;
  let dx = 0;
  let dy = 0;
  for (let i = 0; i < xs.length; i++) {
    const a = xs[i] - mx;
    const b = ys[i] - my;
    num += a * b;
    dx += a * a;
    dy += b * b;
  }
  if (dx === 0 || dy === 0) return null;
  return num / Math.sqrt(dx * dy);
}

function pFromR(r: number, n: number): number {
  const df = n - 2;
  if (df <= 0 || Math.abs(r) >= 1) return 0;
  const t = Math.abs(r) * Math.sqrt(df / (1 - r * r));
  const x = df / (df + t * t);
  return Math.min(1, regularizedBeta(x, df / 2, 0.5));
}

function regularizedBeta(x: number, a: number, b: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const lnBeta = lgamma(a) + lgamma(b) - lgamma(a + b);
  let term = Math.exp(a * Math.log(x) + b * Math.log(1 - x) - lnBeta) / a;
  let sum = term;
  for (let n = 0; n < 80; n++) {
    term *= ((a + n) * (a + b + n) * x) / ((a + n + 1) * (n + 1));
    sum += term;
    if (Math.abs(term) < 1e-10 * Math.abs(sum)) break;
  }
  return Math.max(0, Math.min(1, sum));
}

function lgamma(z: number): number {
  const c = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5];
  let x = z;
  let y = z;
  let tmp = x + 5.5;
  tmp -= (x + 0.5) * Math.log(tmp);
  let ser = 1.000000000190015;
  for (const coeff of c) {
    y += 1;
    ser += coeff / y;
  }
  return -tmp + Math.log(2.5066282746310005 * ser / x);
}

export function featureValue(name: string, bars: Bar[], flow: FlowBar[], index: number): number | null {
  const f = flow[index];
  const bar = bars[index];
  if (!f || !bar) return null;
  const snap = name.startsWith("moon") || name.startsWith("tide") || name.startsWith("thun") || name === "life5" ? esoSnap(bar.t, 5) : null;
  switch (name) {
    case "apes": return f.apes;
    case "longApes": return f.longApes;
    case "shortApes": return f.shortApes;
    case "imb": return f.imb;
    case "apeZ": return f.apeZ;
    case "liqN": return f.liqN;
    case "liqZ": return f.liqZ;
    case "liqShort": return f.liqShortNot;
    case "liqLong": return f.liqLongNot;
    case "hour": return new Date(bar.t).getUTCHours();
    case "weekday": return new Date(bar.t).getUTCDay();
    case "ret": return f.ret;
    case "life5": return snap?.lifePath5 ? 1 : 0;
    case "moonPhase": return snap?.moonPhase ?? null;
    case "tide": return snap?.tide ?? null;
    case "spring": return snap?.spring ?? null;
    case "thun": return snap ? ["fruit", "root", "flower", "leaf"].indexOf(snap.dayType) : null;
    case "gann30": return index % 30 === 0 ? 1 : 0;
    case "fibTime": return [8, 13, 21, 34, 55, 89, 144].some((n) => index % n === 0) ? 1 : 0;
    default: return null;
  }
}

export const FEATURE_NAMES = ["apes", "longApes", "shortApes", "imb", "apeZ", "liqN", "liqZ", "liqShort", "liqLong", "hour", "weekday", "ret", "life5", "moonPhase", "tide", "spring", "thun", "gann30", "fibTime"];

function targetAt(bars: Bar[], flow: FlowBar[], index: number, horizon: number, kind: "ret" | "liq"): number | null {
  if (index + horizon >= bars.length) return null;
  if (kind === "ret") {
    const a = bars[index].c;
    const b = bars[index + horizon].c;
    if (!(a > 0)) return null;
    return (b / a - 1) * 1e4;
  }
  let n = 0;
  for (let k = 1; k <= horizon; k++) n += flow[index + k]?.liqN ?? 0;
  return n;
}

export function benjaminiHochberg(pValues: number[], q = 0.1): boolean[] {
  const order = pValues.map((p, i) => ({ p, i })).sort((a, b) => a.p - b.p);
  const keep = pValues.map(() => false);
  let cutoff = -1;
  const m = pValues.length;
  for (let k = 0; k < order.length; k++) {
    if (order[k].p <= ((k + 1) / m) * q) cutoff = k;
  }
  for (let k = 0; k <= cutoff; k++) keep[order[k].i] = true;
  return keep;
}

export function scanCorrelations(bars: Bar[], flow: FlowBar[], q = 0.1): Finding[] {
  if (bars.length < 80) return [];
  const split = Math.floor(bars.length * 0.6);
  const raw: { feature: string; target: string; rhoIs: number; rhoOos: number | null; pIs: number; n: number; side: 1 | -1 }[] = [];
  for (const name of FEATURE_NAMES) {
    for (const target of TARGETS) {
      const isX: number[] = [];
      const isY: number[] = [];
      const oosX: number[] = [];
      const oosY: number[] = [];
      for (let i = 30; i < bars.length - target.bars; i++) {
        const x = featureValue(name, bars, flow, i);
        const y = targetAt(bars, flow, i, target.bars, target.kind);
        if (x == null || y == null || Number.isNaN(x) || Number.isNaN(y)) continue;
        if (i < split) {
          isX.push(x);
          isY.push(y);
        } else {
          oosX.push(x);
          oosY.push(y);
        }
      }
      const rhoIs = pearson(isX, isY);
      if (rhoIs == null) continue;
      raw.push({
        feature: name,
        target: target.id,
        rhoIs,
        rhoOos: pearson(oosX, oosY),
        pIs: pFromR(rhoIs, isX.length),
        n: isX.length,
        side: rhoIs > 0 ? 1 : -1,
      });
    }
  }
  const keep = benjaminiHochberg(raw.map((row) => row.pIs), q);
  return raw
    .map((row, index) => {
      const oosAgrees = row.rhoOos != null && Math.sign(row.rhoOos) === Math.sign(row.rhoIs) && Math.abs(row.rhoOos) >= 0.02;
      const label = keep[index] && oosAgrees ? "echt" : "toeval";
      return { ...row, q, label } as Finding;
    })
    .sort((a, b) => Math.abs(b.rhoIs) - Math.abs(a.rhoIs));
}
