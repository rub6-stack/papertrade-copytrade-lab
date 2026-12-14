/** Pure scheduling for the HyperEVM log indexer. No network. */

export const DEFAULT_RPCS = [
  "https://rpc.hyperliquid.xyz/evm",
  "https://hyperliquid.drpc.org",
];

/** Papertrade exchange activity cited from 23 Oct 2026 02:12 Amsterdam (UTC+1). */
export const LAUNCH_MS = Date.parse("2026-10-23T01:12:00Z");

export function backoffMs(attempt: number, base = 250, cap = 30_000): number {
  const n = Math.max(0, Math.floor(attempt));
  return Math.min(cap, base * 2 ** n);
}

export function isRateLimit(error: unknown): boolean {
  const text = error instanceof Error ? error.message : String(error);
  return /429|rate|too many|limit|timeout|ETIMEDOUT|ECONNRESET/i.test(text);
}

export function pickRpc(urls: string[], attempt: number): string {
  const list = urls.filter(Boolean);
  if (!list.length) throw new Error("no rpc");
  return list[Math.max(0, attempt) % list.length];
}

/** Next inclusive range walking backward from `cursor` toward `target`. */
export function nextChunk(cursor: number, target: number, size: number): { from: number; to: number } | null {
  if (!Number.isFinite(cursor) || !Number.isFinite(target) || size < 1) return null;
  if (cursor <= target) return null;
  const to = cursor - 1;
  const from = Math.max(target, to - size + 1);
  if (from > to) return null;
  return { from, to };
}

export function launchBlock(headBlock: number, headMs: number, launchMs = LAUNCH_MS): number {
  if (!(headBlock > 0) || !(headMs > launchMs)) return 0;
  const seconds = Math.floor((headMs - launchMs) / 1000);
  return Math.max(0, headBlock - seconds);
}

export interface IndexProgress {
  cursor: number;
  target: number;
  head: number;
  events: number;
  rpc: string;
  attempt: number;
  lastError: string | null;
  updatedAt: number;
}

export function resumeCursor(saved: string | null, head: number): number {
  const n = Number(saved);
  if (Number.isFinite(n) && n > 0 && n <= head) return n;
  return head;
}
