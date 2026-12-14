import type { PtEvent } from "../data/types.js";
import { isOffhours, settle } from "../settle/ptsettle.js";

export interface SettleCheck {
  n: number;
  medianAbsBps: number | null;
  p90AbsBps: number | null;
  scale: number;
  note: string;
}

function quantile(sorted: number[], q: number): number {
  if (!sorted.length) return 0;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.floor(q * (sorted.length - 1))));
  return sorted[index];
}

function errors(events: PtEvent[], scale: number): number[] {
  const opens = new Map<string, PtEvent>();
  const out: number[] = [];
  for (const event of events) {
    if (event.kind === "open" && event.positionId) opens.set(event.positionId, event);
    if (event.kind === "open" || event.pnl == null || !(event.notional > 0)) continue;
    const open = event.positionId ? opens.get(event.positionId) : undefined;
    const entry = open?.price ?? 0;
    if (!(entry > 0) || !(event.price > 0)) continue;
    const signed = ((event.price - entry) / entry) * event.side;
    const sim = settle(signed, event.margin, event.leverage, event.coin, isOffhours(event.time), event.kind === "liquidation", scale);
    out.push(((sim - event.pnl) / event.notional) * 1e4);
  }
  return out;
}

export function checkSettlement(events: PtEvent[]): SettleCheck {
  const base = errors(events, 1).map(Math.abs).sort((a, b) => a - b);
  if (base.length < 8) {
    return { n: base.length, medianAbsBps: base.length ? quantile(base, 0.5) : null, p90AbsBps: base.length ? quantile(base, 0.9) : null, scale: 1, note: "Te weinig gesloten trades met entry én PnL om te kalibreren." };
  }
  let best = 1;
  let bestMed = quantile(base, 0.5);
  for (let step = 0; step <= 10; step++) {
    const scale = 0.75 + step * 0.05;
    const abs = errors(events, scale).map(Math.abs).sort((a, b) => a - b);
    const med = quantile(abs, 0.5);
    if (med < bestMed) {
      bestMed = med;
      best = Math.round(scale * 100) / 100;
    }
  }
  const chosen = errors(events, best).map(Math.abs).sort((a, b) => a - b);
  return {
    n: chosen.length,
    medianAbsBps: quantile(chosen, 0.5),
    p90AbsBps: quantile(chosen, 0.9),
    scale: best,
    note: "Holdback-schaal gezocht tussen 0,75 en 1,25. De simulator blijft op 1,00 tot HOLDBACK_SCALE gezet wordt.",
  };
}
