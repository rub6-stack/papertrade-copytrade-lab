/** Bootstrap the mean trade PnL. Order reshuffles do not change the sum, so this resamples with replacement. */

export interface LuckRange {
  runs: number;
  actualMean: number;
  p05: number;
  p50: number;
  p95: number;
  zeroInside: boolean;
}

export function luckRange(pnls: number[], runs = 400, seed = 11): LuckRange | null {
  if (pnls.length < 5) return null;
  const actualMean = pnls.reduce((s, v) => s + v, 0) / pnls.length;
  let state = seed >>> 0;
  const next = () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
  const means: number[] = [];
  for (let r = 0; r < runs; r++) {
    let sum = 0;
    for (let i = 0; i < pnls.length; i++) sum += pnls[Math.floor(next() * pnls.length)];
    means.push(sum / pnls.length);
  }
  means.sort((a, b) => a - b);
  const at = (q: number) => means[Math.min(means.length - 1, Math.max(0, Math.floor(q * (means.length - 1))))];
  const p05 = at(0.05);
  const p95 = at(0.95);
  return { runs, actualMean, p05, p50: at(0.5), p95, zeroInside: p05 <= 0 && p95 >= 0 };
}
