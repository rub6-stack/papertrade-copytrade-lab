/**
 * Papertrade contract-set-2 settlement.
 * Port of the attached ptsettle.py, checked against docs.papertrade.xyz
 * and the live /state/trading constants (14 Dec 2026).
 *
 * There is no maker/taker fee, no funding, no spread, no gas and no
 * order-book slippage. Entry and exit are at the mid. Only a winning
 * close pays. A hard bust forfeits the whole margin.
 */

export const INSTR: Record<string, [number, number, number, number]> = {
  BTC: [0.1, 15000, 100000, 814.598],
  ETH: [0.1, 15000, 100000, 483.979],
  SP500: [0.1, 15000, 100000, 814.598],
};

export const DEADBAND = 0.2e-4;
export const WIN_FEE = 0.02;
export const LIQ_BUFFER = 5e-4;
export const LIQ_FEE_OF_MARGIN = 0.02;
export const MIN_MARGIN_USD = 10;
export const MIN_NOTIONAL_USD = 500;
export const MAX_NOTIONAL_USD = 10_000_000;
export const MAX_LEVERAGE = 1000;
export const PRICE_SCALE = 100;
export const LATENCY_ON_STOP_OR_TIME = 1e-4;

export function holdback(move: number, offhours = false): number {
  const pm = move * 1e4;
  const a = offhours ? 0.3 : 0.75;
  const b = offhours ? 10 : 6;
  const k = offhours ? 6.085 : 3.597;
  const p = offhours ? 3 : 2;
  if (pm <= a || pm >= b) return 0;
  const w = b - a;
  const u = (pm - a) / w;
  return (k * w * u * u * (1 - u) ** p) / 1e4;
}

export function impactScale(move: number, coin = "BTC", offhours = false): number {
  const spec = INSTR[coin] ?? INSTR.BTC;
  const [base, rm, ref, posm] = spec;
  const mv = move - DEADBAND - holdback(move, offhours);
  if (mv <= 0) return 0;
  return (1 - base) / (1 + 1 / (mv * rm) + ref / (1e6 * mv * posm));
}

export function winPayout(move: number, notional: number, coin = "BTC", offhours = false, builderFee = 0, holdbackScale = 1): number {
  const spec = INSTR[coin] ?? INSTR.BTC;
  const [base, rm, ref, posm] = spec;
  const mv = move - DEADBAND - holdback(move, offhours) * holdbackScale;
  if (mv <= 0) return 0;
  const scale = (1 - base) / (1 + 1 / (mv * rm) + ref / (1e6 * mv * posm));
  return mv * notional * scale * (1 - WIN_FEE - builderFee);
}

export function bustMove(lev: number): number {
  return Math.max(1 / lev - LIQ_BUFFER, 0);
}

/** Margin for a 1000× trade: 1% of equity, never under the $10 venue floor. */
export function highLevStake(equity: number, stakePct = 0.01): number {
  return Math.max(MIN_MARGIN_USD, equity * stakePct);
}

/** Stop sits inside the bust. Take-profit is `rr` times that stop. */
export function highLevExits(leverage: number, slBps = 4, rr = 3): { slBps: number; tpBps: number; bustBps: number } {
  const bustBps = bustMove(leverage) * 1e4;
  const sl = Math.min(slBps, Math.max(0.5, bustBps - 1));
  return { slBps: sl, tpBps: sl * rr, bustBps };
}

/** Net PnL in USD. `liquidated` forfeits the whole margin (the 2% liq fee is carved from that margin, not added). */
export function settle(
  signedMove: number,
  margin: number,
  lev: number,
  coin = "BTC",
  offhours = false,
  liquidated = false,
  holdbackScale = 1,
): number {
  if (liquidated) return -margin;
  const notional = margin * lev;
  if (signedMove > 0) return winPayout(signedMove, notional, coin, offhours, 0, holdbackScale);
  return Math.max(signedMove * notional, -margin);
}

export function isOffhours(timeMs: number): boolean {
  const day = new Date(timeMs).getUTCDay();
  return day === 0 || day === 6;
}

export function venueAllows(margin: number, notional: number, leverage: number): string | null {
  if (leverage < 1 || leverage > MAX_LEVERAGE) return `hefboom ${leverage} buiten 1–${MAX_LEVERAGE}`;
  if (margin < MIN_MARGIN_USD) return `margin $${margin.toFixed(2)} onder het minimum van $${MIN_MARGIN_USD}`;
  if (notional < MIN_NOTIONAL_USD) return `notional $${notional.toFixed(0)} onder het minimum van $${MIN_NOTIONAL_USD}`;
  if (notional > MAX_NOTIONAL_USD) return `notional boven $${MAX_NOTIONAL_USD}`;
  return null;
}
