import { describe, expect, it } from "vitest";
import { dateNumber, dayTypeOf, esoSnap, reduceNumber } from "../src/astro/signals.js";
import { buildFlow } from "../src/data/prepare.js";
import { bustMove, settle, winPayout } from "../src/settle/ptsettle.js";
import { evolve, mutateParams } from "../src/sim/evolve.js";
import { runTactic, type Tactic } from "../src/sim/engine.js";
import type { Bar, FlowBar } from "../src/data/types.js";
import { tactics } from "../src/tactics/registry.js";

function bars(prices: number[], start = Date.UTC(2026, 5, 1)): Bar[] {
  return prices.map((price, index) => ({
    t: start + index * 60_000,
    o: price,
    h: price * 1.0002,
    l: price * 0.9998,
    c: price,
    v: 1,
  }));
}

function flatFlow(n: number, start = Date.UTC(2026, 5, 1)): FlowBar[] {
  return Array.from({ length: n }, (_, index) => ({
    t: start + index * 60_000,
    apes: 0, longApes: 0, shortApes: 0, closes: 0,
    liqN: 0, liqLongNot: 0, liqShortNot: 0, levSum: 0, levN: 0, hiLev: 0,
    imb: null, apeZ: null, liqZ: null, levMed: null, hiLevShare: null, ret: 0, sd: 0.0001,
  }));
}

describe("ptsettle", () => {
  it("matches the python replica on a 1% BTC win", () => {
    expect(winPayout(0.01, 1000, "BTC", false)).toBeCloseTo(8.638397838421056, 6);
    expect(winPayout(0.001, 1000, "BTC", false)).toBeCloseTo(0.7243488360854863, 6);
  });

  it("keeps about 74% before the win fee at 0.1% and never more than 90%", () => {
    const move = 0.001;
    const gross = move * 1000;
    const beforeFee = winPayout(move, 1000, "BTC") / (1 - 0.02);
    expect(beforeFee / gross).toBeGreaterThan(0.7);
    expect(beforeFee / gross).toBeLessThan(0.8);
    expect(winPayout(0.05, 1000, "BTC") / (0.05 * 1000)).toBeLessThan(0.9);
  });

  it("loses nothing extra on a loss, and a bust takes the whole margin", () => {
    expect(settle(-0.01, 50, 20, "BTC")).toBe(-10);
    expect(settle(-0.0006, 1, 1000, "BTC", false, false)).toBe(-0.6);
    expect(settle(-0.0006, 1, 1000, "BTC", false, true)).toBe(-1);
    expect(bustMove(1000)).toBeCloseTo(0.0005, 8);
  });
});

describe("engine", () => {
  const long: Tactic = {
    id: "probe",
    name: "Probe",
    family: "kern",
    blurb: "",
    honest: "",
    defaultLeverage: 1000,
    params: { dailyLossCapPct: 100 },
    paramSpace: [],
    decide: () => ({ side: 1, leverage: 1000, notionalFrac: 1, tpBps: null, slBps: 500, timeBars: 20 }),
  };

  it("liquidates a 1000x long when price drops about 6 bps and forfeits only the margin", () => {
    const series = bars([100, 100]);
    series[1].l = 100 * (1 - 0.0006);
    series[1].c = series[1].l;
    const result = runTactic(long, series, flatFlow(2), {
      startingEquity: 1000,
      enforceMinSize: false,
      costModel: "papertrade",
      leverage: 1000,
    });
    expect(result.liqs).toBe(1);
    expect(result.equity).toBeCloseTo(999, 6);
    expect(result.trades[0].liquidated).toBe(true);
  });

  it("skips a position under the 10 euro margin minimum", () => {
    const series = bars([100, 100, 100]);
    const result = runTactic(long, series, flatFlow(3), {
      startingEquity: 1000,
      enforceMinSize: true,
      costModel: "papertrade",
      leverage: 1000,
    });
    expect(result.n).toBe(0);
    expect(result.skippedLimits).toBeGreaterThan(0);
    expect(result.equity).toBe(1000);
  });
});

describe("squeeze-fade", () => {
  it("shorts only after short liquidations and a lower confirmation close", () => {
    const tactic = tactics.find((item) => item.id === "SF_squeeze")!;
    const series = bars([100, 101, 100.5, 100.4, 100]);
    const flow = flatFlow(5);
    flow[1].liqZ = 6;
    flow[1].liqShortNot = 1000;
    flow[1].liqLongNot = 10;
    series[2].c = 100;
    series[1].c = 101;
    const result = runTactic(tactic, series, flow, { startingEquity: 1000, enforceMinSize: false, costModel: "papertrade" });
    expect(result.trades.length).toBeGreaterThan(0);
    expect(result.trades.every((trade) => trade.side === -1)).toBe(true);
  });

  it("does not buy after long liquidations", () => {
    const tactic = tactics.find((item) => item.id === "SF_squeeze")!;
    const series = bars([100, 99, 98, 97, 96]);
    const flow = flatFlow(5);
    flow[1].liqZ = 8;
    flow[1].liqShortNot = 1;
    flow[1].liqLongNot = 5000;
    const result = runTactic(tactic, series, flow, { startingEquity: 1000, enforceMinSize: false, costModel: "papertrade" });
    expect(result.trades.length).toBe(0);
  });
});

describe("esoteric features", () => {
  it("reduces dates and classifies Thun elements", () => {
    expect(reduceNumber(29)).toBe(11);
    expect(reduceNumber(38)).toBe(11);
    expect(dateNumber(Date.UTC(2026, 11, 14))).toBe(reduceNumber(20261214));
    expect(dayTypeOf(0)).toBe("fruit");
    expect(dayTypeOf(1)).toBe("root");
    expect(dayTypeOf(2)).toBe("flower");
    expect(dayTypeOf(3)).toBe("leaf");
    const snap = esoSnap(Date.UTC(2026, 5, 15, 11, 11));
    expect(snap.repeatingClock).toBe(true);
    expect(snap.zodiac).toBeGreaterThanOrEqual(0);
    expect(snap.zodiac).toBeLessThan(12);
    expect(snap.spring).toBeGreaterThanOrEqual(0);
    expect(snap.spring).toBeLessThanOrEqual(1);
  });
});

describe("doombot", () => {
  it("is fixed at 1000x all-in and busts when the vote aligns into a 6 bps drop", () => {
    const tactic = tactics.find((item) => item.id === "eso-doombot");
    expect(tactic?.defaultLeverage).toBe(1000);
    const start = Date.UTC(2026, 5, 15, 11, 3);
    const series = bars(Array.from({ length: 12 }, () => 100), start);
    series[9].l = 100 * (1 - 0.0006);
    series[9].c = series[9].l;
    const result = runTactic(tactic!, series, flatFlow(12, start), {
      startingEquity: 1000,
      enforceMinSize: true,
      costModel: "papertrade",
      leverage: 1000,
      params: { threshold: 1, wClock: 5, wNum: 0, wBeast: 0, w69: 0, wMoon: 0, wTide: 0, wBio: 0, wGann: 0, wNode: 0, hold: 3 },
    });
    expect(result.liqs).toBe(1);
    expect(result.refills).toBe(1);
    expect(result.injected).toBe(2000);
    expect(result.equity).toBeCloseTo(1000, 4);
    expect(result.pnl).toBeCloseTo(-1000, 4);
    expect(result.trades.every((trade) => trade.leverage === 1000)).toBe(true);
  });

  it("busts twice, refills twice, and the net keeps both losses", () => {
    const tactic = tactics.find((item) => item.id === "eso-doombot")!;
    const start = Date.UTC(2026, 5, 15, 11, 3);
    const series = bars(Array.from({ length: 74 }, () => 100), start);
    series[9].l = 100 * (1 - 0.0006);
    series[9].c = series[9].l;
    series[70].l = 100 * (1 - 0.0006);
    series[70].c = series[70].l;
    const result = runTactic(tactic, series, flatFlow(74, start), {
      startingEquity: 1000,
      enforceMinSize: true,
      costModel: "papertrade",
      leverage: 1000,
      params: { threshold: 1, wClock: 5, wNum: 0, wBeast: 0, w69: 0, wMoon: 0, wTide: 0, wBio: 0, wGann: 0, wNode: 0, hold: 3 },
    });
    expect(result.liqs).toBe(2);
    expect(result.refills).toBe(2);
    expect(result.injected).toBe(3000);
    expect(result.equity).toBeCloseTo(1000, 4);
    expect(result.pnl).toBeCloseTo(result.equity - result.injected, 6);
    expect(result.pnl).toBeCloseTo(-2000, 4);
    expect(result.refillMarks).toHaveLength(2);
  });
});

describe("evolution", () => {
  it("keeps the pool size and restarts a replacement at 1000", () => {
    const series = bars(Array.from({ length: 80 }, (_, i) => 100 - i * 0.01));
    const flow = buildFlow(series, [], "BTC");
    const result = evolve(series, flow, {
      events: [],
      coverage: "none",
      liqCount: 0,
      unmatchedLiqs: 0,
      ratioSide: series.map(() => 0),
      smartDir: series.map(() => 0),
    }, { enforceMinSize: true, costModel: "papertrade", startingEquity: 1000 }, 30 * 60_000, 4);
    expect(result.members).toHaveLength(tactics.length);
    for (const kill of result.kills) {
      const born = result.members.find((member) => member.generation > kill.generation);
      expect(born === undefined || born.equity === 1000 || born.equity !== kill.weekPnl).toBe(true);
    }
    const replaced = result.members.filter((member) => member.generation > 0);
    for (const member of replaced) expect(member.equity).toBe(1000);
  });

  it("mutates inside the declared range", () => {
    const tactic = tactics.find((item) => item.id === "eso-illuminati")!;
    let params = { ...tactic.params };
    for (let i = 0; i < 20; i++) params = mutateParams(tactic, params, () => (i * 17) % 7);
    for (const slot of tactic.paramSpace) {
      expect(params[slot.key]).toBeGreaterThanOrEqual(slot.min - 1e-9);
      expect(params[slot.key]).toBeLessThanOrEqual(slot.max + 1e-9);
    }
  });
});
