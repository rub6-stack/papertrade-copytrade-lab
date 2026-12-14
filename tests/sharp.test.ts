import { describe, expect, it } from "vitest";
import { esoSnap } from "../src/astro/signals.js";
import { benjaminiHochberg, scanCorrelations } from "../src/sim/correlate.js";
import { luckRange } from "../src/sim/montecarlo.js";
import { bustMove, highLevExits, highLevStake, settle } from "../src/settle/ptsettle.js";
import { runTactic, type Tactic } from "../src/sim/engine.js";
import { resolveGap, resolveRange } from "../src/sim/path.js";
import { checkSettlement } from "../src/sim/validate.js";
import type { Bar, FlowBar, PtEvent } from "../src/data/types.js";

function bars(prices: number[], start = Date.UTC(2026, 5, 1)): Bar[] {
  return prices.map((price, index) => ({
    t: start + index * 60_000,
    o: price,
    h: price,
    l: price,
    c: price,
    v: 1,
  }));
}

function flow(n: number, start = Date.UTC(2026, 5, 1)): FlowBar[] {
  return Array.from({ length: n }, (_, index) => ({
    t: start + index * 60_000,
    apes: 0, longApes: 0, shortApes: 0, closes: 0,
    liqN: 0, liqLongNot: 0, liqShortNot: 0, levSum: 0, levN: 0, hiLev: 0,
    imb: null, apeZ: null, liqZ: null, levMed: null, hiLevShare: null, ret: 0, sd: 0.0001,
  }));
}

const long: Tactic = {
  id: "probe",
  name: "Probe",
  family: "kern",
  blurb: "",
  honest: "",
  defaultLeverage: 10,
  params: { dailyLossCapPct: 100 },
  paramSpace: [],
  decide: () => ({ side: 1, leverage: 10, notionalFrac: 1, tpBps: null, slBps: 10, timeBars: 5 }),
};

describe("bust tiers and wick order", () => {
  for (const lev of [10, 20, 50, 100, 250, 400, 1000]) {
    it(`liquidates at ${lev}x when the wick passes the bust and not before`, () => {
      const bust = bustMove(lev);
      const series = bars([100, 100]);
      series[1].l = 100 * (1 - 0.00005);
      const safe = runTactic(long, series, flow(2), { startingEquity: 1000, enforceMinSize: false, costModel: "papertrade", leverage: lev });
      expect(safe.liqs).toBe(0);
      series[1].l = 100 * (1 - bust - 0.0001);
      series[1].c = series[1].l;
      const hit = runTactic(long, series, flow(2), { startingEquity: 1000, enforceMinSize: false, costModel: "papertrade", leverage: lev });
      expect(hit.liqs).toBe(1);
      expect(hit.trades[0].reason).toBe("bust");
    });
  }

  it("prefers a bust over a stop when the same candle reaches both", () => {
    const series = bars([100, 100]);
    series[1].l = 100 * (1 - 0.002);
    series[1].c = series[1].l;
    const result = runTactic(long, series, flow(2), { startingEquity: 1000, enforceMinSize: false, costModel: "papertrade", leverage: 1000 });
    expect(result.trades[0].liquidated).toBe(true);
    expect(result.trades[0].reason).toBe("bust");
  });
});

describe("1000x stake and exits", () => {
  it("sizes margin at 1% of equity and never under $10", () => {
    expect(highLevStake(1000, 0.01)).toBe(10);
    expect(highLevStake(2000, 0.01)).toBe(20);
    expect(highLevStake(100, 0.01)).toBe(10);
    expect(highLevStake(1000, 0.05)).toBe(50);
  });

  it("places the stop inside the bust and the target at the RR multiple", () => {
    const exits = highLevExits(1000, 4, 3);
    expect(exits.bustBps).toBeCloseTo(5, 6);
    expect(exits.slBps).toBeLessThan(exits.bustBps);
    expect(exits.slBps).toBeCloseTo(4, 6);
    expect(exits.tpBps).toBeCloseTo(12, 6);
    expect(highLevExits(1000, 20, 5).slBps).toBeCloseTo(4, 6);
    expect(highLevExits(1000, 4, 5).tpBps).toBeCloseTo(20, 6);
  });

  it("stops a 1000x long before the bust and pays the target at 3R", () => {
    const series = bars([100, 100, 100]);
    series[1].l = 100 * (1 - 0.00045);
    series[1].c = series[1].l;
    const stopped = runTactic(long, series, flow(3), {
      startingEquity: 1000,
      enforceMinSize: true,
      costModel: "papertrade",
      leverage: 1000,
      params: { slBps: 4, rr: 3, stakePct: 0.01 },
    });
    expect(stopped.trades[0].reason).toBe("sl");
    expect(stopped.trades[0].liquidated).toBe(false);
    expect(stopped.trades[0].margin).toBe(10);
    expect(stopped.pnl).toBeGreaterThan(-10);

    const target = bars([100, 100, 100]);
    target[1].h = 100 * (1 + 0.0012);
    target[1].c = target[1].h;
    const won = runTactic(long, target, flow(3), {
      startingEquity: 1000,
      enforceMinSize: true,
      costModel: "papertrade",
      leverage: 1000,
      params: { slBps: 4, rr: 3, stakePct: 0.01 },
    });
    expect(won.trades[0].reason).toBe("tp");
    expect(won.rr).toBe(3);
    expect(won.avgCostBps).not.toBeNull();
    expect(won.avgCostBps!).toBeGreaterThan(0);
    expect(won.expectancy).toBeGreaterThan(0);
  });
});

describe("1000x path confidence", () => {
  const level = { side: 1 as const, bustPx: 100 * (1 - 0.0005), stopPx: 100 * (1 - 0.0004), tpPx: 100 * 1.0012 };

  it("treats a candle that can reach both stop and target as a stop", () => {
    const hit = resolveRange(level, 100 * (1 - 0.00045), 100 * 1.002);
    expect(hit?.reason).toBe("sl");
  });

  it("treats a candle that can reach the bust as a bust", () => {
    const hit = resolveRange(level, 100 * (1 - 0.0006), 100 * 1.002);
    expect(hit?.reason).toBe("bust");
  });

  it("treats a tick gap through the bust as a bust and a gap into the stop as a stop", () => {
    expect(resolveGap(level, 100, 100 * (1 - 0.0006))?.reason).toBe("bust");
    expect(resolveGap(level, 100, 100 * (1 - 0.00045))?.reason).toBe("sl");
    expect(resolveGap(level, 100, 100 * 1.0012)?.reason).toBe("tp");
  });

  it("marks candle-settled 1000x trades as low confidence and tick-settled ones as live", () => {
    const candle = runTactic(long, bars([100, 100]).map((bar, index) => index === 1 ? { ...bar, l: 100 * (1 - 0.00045), c: bar.l } : bar), flow(2), {
      startingEquity: 1000,
      enforceMinSize: true,
      costModel: "papertrade",
      leverage: 1000,
      params: { slBps: 4, rr: 3 },
    });
    expect(candle.backfillN).toBe(1);
    expect(candle.confidence).toBe("low");

    const start = Date.UTC(2026, 5, 1);
    const series = bars([100, 100], start);
    const ticked = runTactic(long, series, flow(2, start), {
      startingEquity: 1000,
      enforceMinSize: true,
      costModel: "papertrade",
      leverage: 1000,
      params: { slBps: 4, rr: 3 },
      ticks: [{ t: start + 60_000 + 1000, price: 100 * (1 - 0.00045) }],
    });
    expect(ticked.liveN).toBe(1);
    expect(ticked.backfillN).toBe(0);
    expect(ticked.confidence).toBe("live");
    expect(ticked.trades[0].reason).toBe("sl");
  });
});

describe("walk-forward split", () => {
  it("reports in-sample and out-of-sample separately", () => {
    const series = bars(Array.from({ length: 40 }, (_, i) => 100 + i));
    const result = runTactic(long, series, flow(40), { startingEquity: 1000, enforceMinSize: false, costModel: "papertrade", leverage: 5 });
    expect(result.is.n + result.oos.n).toBe(result.n);
  });
});

describe("monte carlo and multiple testing", () => {
  it("puts the mean inside a bootstrap range", () => {
    const range = luckRange([1, -1, 2, -2, 0.5, -0.5, 1, -1], 200, 3);
    expect(range).not.toBeNull();
    expect(range!.p05).toBeLessThanOrEqual(range!.actualMean);
    expect(range!.p95).toBeGreaterThanOrEqual(range!.actualMean);
  });

  it("keeps only the small p-values under Benjamini-Hochberg", () => {
    const keep = benjaminiHochberg([0.001, 0.2, 0.8, 0.04], 0.1);
    expect(keep[0]).toBe(true);
    expect(keep[2]).toBe(false);
  });

  it("labels a planted link and calls noise toeval", () => {
    const series = bars(Array.from({ length: 120 }, (_, i) => 100 + (i % 5)));
    const tape = flow(120);
    for (let i = 0; i < tape.length; i++) tape[i].apes = i % 7;
    const findings = scanCorrelations(series, tape, 0.25);
    expect(findings.length).toBeGreaterThan(0);
    expect(findings.every((row) => row.label === "echt" || row.label === "toeval")).toBe(true);
  });
});

describe("settlement check and tape store", () => {
  it("matches ptsettle against a trade it just priced", () => {
    const entry = 100;
    const exit = 101;
    const margin = 50;
    const lev = 20;
    const pnl = settle((exit - entry) / entry, margin, lev, "BTC", false, false);
    const events: PtEvent[] = [
      { time: 1, kind: "open", coin: "BTC", wallet: "0x1", side: 1, leverage: lev, margin, notional: margin * lev, price: entry, positionId: "p", source: "test" },
      { time: 2, kind: "close", coin: "BTC", wallet: "0x1", side: 1, leverage: lev, margin, notional: margin * lev, price: exit, pnl, positionId: "p", source: "test" },
    ];
    const eight = Array.from({ length: 8 }, (_, i) => events.map((event) => ({ ...event, positionId: `p${i}`, time: event.time + i * 10 }))).flat();
    const check = checkSettlement(eight);
    expect(check.n).toBe(8);
    expect(check.medianAbsBps).toBeCloseTo(0, 6);
  });

});

describe("astronomy-engine snap", () => {
  it("returns a zodiac and a phase in range", () => {
    const snap = esoSnap(Date.UTC(2026, 5, 15, 12, 0));
    expect(snap.zodiac).toBeGreaterThanOrEqual(0);
    expect(snap.zodiac).toBeLessThan(12);
    expect(snap.moonPhase).toBeGreaterThanOrEqual(0);
    expect(snap.moonPhase).toBeLessThan(1);
    expect(Number.isFinite(snap.tide)).toBe(true);
  });
});
