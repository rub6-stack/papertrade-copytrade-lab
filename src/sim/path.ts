import { bustMove } from "../settle/ptsettle.js";

export interface Level {
  side: 1 | -1;
  bustPx: number;
  stopPx: number;
  tpPx: number | null;
}

export type PathHit = { reason: "bust" | "sl" | "tp"; price: number };

/** What a high/low range can reach. Bust wins. If both stop and target are inside the range, the stop wins. */
export function resolveRange(level: Level, low: number, high: number): PathHit | null {
  const bust = level.side === 1 ? low <= level.bustPx : high >= level.bustPx;
  if (bust) return { reason: "bust", price: level.bustPx };
  const stop = level.side === 1 ? low <= level.stopPx : high >= level.stopPx;
  const target = level.tpPx != null && (level.side === 1 ? high >= level.tpPx : low <= level.tpPx);
  if (stop) return { reason: "sl", price: level.stopPx };
  if (target && level.tpPx != null) return { reason: "tp", price: level.tpPx };
  return null;
}

/** Two mids. A jump that reaches the bust is a bust, even if it also passed the stop. */
export function resolveGap(level: Level, prev: number, next: number): PathHit | null {
  return resolveRange(level, Math.min(prev, next), Math.max(prev, next));
}

export function bustPrice(entry: number, side: 1 | -1, leverage: number): number {
  const move = bustMove(leverage);
  return side === 1 ? entry * (1 - move) : entry * (1 + move);
}
