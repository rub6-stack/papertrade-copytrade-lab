/**
 * Optional Hyperliquid-perps cost model. Not used unless COST_MODEL=hyperliquid.
 * Papertrade does not charge these. Numbers are the published tier-0 schedule
 * and one l2 snapshot from 14 Dec 2026 (labeled approximation, not a live walk of the book).
 */

export const HL_TAKER = 0.00045;
export const HL_MAKER = 0.00015;

export function hlSlippageBps(notionalUsd: number, coin: string): number {
  const btc = coin === "BTC";
  const spread = btc ? 0.2 : 0.7;
  if (notionalUsd <= 10_000) return spread + (btc ? 0.25 : 0.1);
  if (notionalUsd <= 100_000) return btc ? 1.1 : 0.35;
  if (notionalUsd <= 500_000) return btc ? 1.8 : 0.8;
  if (notionalUsd <= 1_000_000) return btc ? 2.3 : 1.25;
  return btc ? 4 : 3.7;
}

/** Maintenance margin is half the initial margin at the asset max leverage. */
export function hlMaintenance(maxLeverage: number): number {
  return 0.5 / maxLeverage;
}

export function hlMaxLeverage(coin: string): number {
  if (coin === "ETH") return 25;
  if (coin === "SOL") return 20;
  return 40;
}
