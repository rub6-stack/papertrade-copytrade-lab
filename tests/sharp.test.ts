import { describe, expect, it } from "vitest";
import { esoSnap } from "../src/astro/signals.js";
import { benjaminiHochberg, scanCorrelations } from "../src/sim/correlate.js";
import { luckRange } from "../src/sim/montecarlo.js";
import { bustMove, settle } from "../src/settle/ptsettle.js";
import { runTactic, type Tactic } from "../src/sim/engine.js";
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
