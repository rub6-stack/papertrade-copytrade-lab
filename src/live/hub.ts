import type { AppConfig } from "../config.js";
import { ratioSides, smartDirs } from "../data/cohorts.js";
import { apeBuckets, buildFlow, ratioScatter } from "../data/prepare.js";
import { loadBars, loadTape, type Tape } from "../data/load.js";
import { evolve } from "../sim/evolve.js";
import { runTactic, type RunResult, type TapeAux } from "../sim/engine.js";
import { tactics } from "../tactics/registry.js";
import type { Coin } from "../data/types.js";

const REGIMES = [10, 20, 50, 100, 250, 400, 1000];

export interface RankRow {
  id: string;
  name: string;
  family: string;
  blurb: string;
  honest: string;
  equity: number;
  start: number;
  pnl: number;
  refills: number;
  injected: number;
  refillMarks: { t: number }[];
  maxDrawdown: number;
  n: number;
  winRate: number | null;
  liqs: number;
  liqRate: number | null;
  grossBps: number | null;
  netBps: number | null;
  isNet: number | null;
  oosNet: number | null;
  leverage: number;
  skipped: number;
  notes: string[];
  curve: { t: number; eq: number; net: number }[];
  drawdown: { t: number; dd: number }[];
  markers: { t: number; side: number; kind: string; pnl: number; lev: number }[];
}

export interface PublicState {
  ready: boolean;
  simulationOnly: true;
  coin: Coin;
  startingEquity: number;
  costModel: string;
  updatedAt: number;
  price: number | null;
  priceSource: string;
  priceError: string | null;
  coverage: string;
  rawLogs: number;
  eventCount: number;
  liqCount: number;
  unmatchedLiqs: number;
  notes: string[];
  aggregatePnl: number;
  bestId: string | null;
  rows: RankRow[];
  regimes: { id: string; lev: number; netBps: number | null; liqRate: number | null; n: number; pnl: number }[];
  correlations: { id: string; levVsLiq: number | null; levVsNet: number | null }[];
  buckets: ReturnType<typeof apeBuckets>;
  scatter: { x: number; y: number }[];
  ratio: { x: number; y: number }[];
  kills: { at: number; name: string; generation: number; weekPnl: number; reason: string }[];
  generation: number;
  error: string | null;
}

function down<T>(rows: T[], max = 220): T[] {
  if (rows.length <= max) return rows;
  const step = Math.ceil(rows.length / max);
  return rows.filter((_, index) => index % step === 0 || index === rows.length - 1);
}

function pearson(xs: number[], ys: number[]): number | null {
  if (xs.length < 3) return null;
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

function toRow(result: RunResult, leverage: number): RankRow {
  const tactic = tactics.find((item) => item.id === result.id)!;
  return {
    id: result.id,
    name: tactic.name,
    family: tactic.family,
    blurb: tactic.blurb,
    honest: tactic.honest,
    equity: result.equity,
    start: result.start,
    pnl: result.pnl,
    refills: result.refills,
    injected: result.injected,
    refillMarks: result.refillMarks,
    maxDrawdown: result.maxDrawdown,
    n: result.n,
    winRate: result.winRate,
    liqs: result.liqs,
    liqRate: result.liqRate,
    grossBps: result.grossBps,
    netBps: result.netBps,
    isNet: result.is.netBps,
    oosNet: result.oos.netBps,
    leverage,
    skipped: result.skippedLimits,
    notes: result.notes,
    curve: down(result.curve),
    drawdown: down(result.drawdown),
    markers: result.trades.slice(-50).map((trade) => ({
      t: trade.t,
      side: trade.side,
      kind: trade.reason,
      pnl: trade.netPnl,
      lev: trade.leverage,
    })),
  };
}

export class Hub {
  state: PublicState;
  private timer: NodeJS.Timeout | null = null;
  private loading = false;
  private tape: Tape | null = null;
  private loadedAt = 0;

  constructor(private readonly config: AppConfig) {
    this.state = this.empty(config.defaultCoin);
  }

  start(): void {
    void this.refresh(true);
    this.timer = setInterval(() => void this.refresh(false), this.config.livePollMs);
  }

  async setCoin(coin: Coin): Promise<void> {
    this.tape = null;
    this.state = { ...this.empty(coin), notes: ["Bezig met laden…"] };
    await this.refresh(true);
  }

  private empty(coin: Coin): PublicState {
    return {
      ready: false,
      simulationOnly: true,
      coin,
      startingEquity: this.config.startingEquity,
      costModel: this.config.costModel,
      updatedAt: Date.now(),
      price: null,
      priceSource: "",
      priceError: null,
      coverage: "none",
      rawLogs: 0,
      eventCount: 0,
      liqCount: 0,
      unmatchedLiqs: 0,
      notes: [],
      aggregatePnl: 0,
      bestId: null,
      rows: [],
      regimes: [],
      correlations: [],
      buckets: [],
      scatter: [],
      ratio: [],
      kills: [],
      generation: 0,
      error: null,
    };
  }

  private async refresh(full: boolean): Promise<void> {
    if (this.loading) return;
    this.loading = true;
    const coin = this.state.coin;
    try {
      if (full || !this.tape || Date.now() - this.loadedAt > 5 * 60_000) {
        this.tape = await loadTape(this.config, coin);
        this.loadedAt = Date.now();
      } else {
        try {
          const bars = await loadBars(this.config, coin);
          this.tape = { ...this.tape, bars: bars.bars, priceSource: bars.source, priceError: null };
        } catch (error) {
          this.tape = { ...this.tape, priceError: error instanceof Error ? error.message : "koersfout" };
        }
      }
      this.state = this.compute(this.tape, coin);
    } catch (error) {
      this.state = { ...this.state, ready: true, error: error instanceof Error ? error.message : "laden mislukt", updatedAt: Date.now() };
    } finally {
      this.loading = false;
    }
  }

  private compute(tape: Tape, coin: Coin): PublicState {
    const bars = tape.bars;
    const flow = bars.length ? buildFlow(bars, tape.events, coin) : [];
    const aux: TapeAux = {
      events: tape.events,
      coverage: tape.coverage,
      liqCount: tape.events.filter((event) => event.kind === "liquidation" && event.coin === coin).length,
      unmatchedLiqs: tape.unmatchedLiqs,
      ratioSide: bars.length ? ratioSides(flow, bars) : [],
      smartDir: bars.length ? smartDirs(bars, tape.events, coin) : [],
    };
    const base = {
      startingEquity: this.config.startingEquity,
      enforceMinSize: true,
      costModel: this.config.costModel,
      coin,
      aux,
    };
    const rows = tactics
      .map((tactic) => toRow(runTactic(tactic, bars, flow, { ...base, leverage: tactic.defaultLeverage }), tactic.defaultLeverage))
      .sort((a, b) => b.pnl - a.pnl);
    const regimes: PublicState["regimes"] = [];
    const correlations = tactics.map((tactic) => {
      const xs: number[] = [];
      const liq: number[] = [];
      const net: number[] = [];
      for (const lev of REGIMES) {
        const result = runTactic(tactic, bars, flow, { ...base, leverage: lev, enforceMinSize: false });
        regimes.push({ id: tactic.id, lev, netBps: result.netBps, liqRate: result.liqRate, n: result.n, pnl: result.pnl });
        if (result.n > 0 && result.liqRate != null && result.netBps != null) {
          xs.push(lev);
          liq.push(result.liqRate);
          net.push(result.netBps);
        }
      }
      return { id: tactic.id, levVsLiq: pearson(xs, liq), levVsNet: pearson(xs, net) };
    });
    const windowMs = this.config.evolutionAccelMs > 0 ? this.config.evolutionAccelMs : this.config.evolutionWindowMs;
    const evolved = bars.length > 40 ? evolve(bars, flow, aux, base, windowMs) : { members: [], kills: [] };
    const scatter: { x: number; y: number }[] = [];
    for (let i = Math.max(0, flow.length - 400); i < flow.length - 1; i++) {
      if (flow[i].apes <= 0 || !(bars[i].c > 0)) continue;
      scatter.push({ x: flow[i].apes, y: (bars[i + 1].c / bars[i].c - 1) * 1e4 });
    }
    const best = rows.find((row) => row.pnl === Math.max(...rows.map((row) => row.pnl)));
    return {
      ready: true,
      simulationOnly: true,
      coin,
      startingEquity: this.config.startingEquity,
      costModel: this.config.costModel,
      updatedAt: Date.now(),
      price: bars.at(-1)?.c ?? null,
      priceSource: tape.priceSource,
      priceError: tape.priceError,
      coverage: tape.coverage,
      rawLogs: tape.rawLogs,
      eventCount: tape.events.length,
      liqCount: aux.liqCount,
      unmatchedLiqs: tape.unmatchedLiqs,
      notes: [
        ...tape.notes,
        "Hefboom-sweep negeert de €10-minimummargin zodat 250× en 1000× hun bust laten zien. De ranking hierboven houdt die minimums wél aan.",
        "1000× is een onderzoeksregime. Hyperliquid-perps staan dat niet toe (BTC max uit meta, typisch 40×). Papertrade noemt tot 1000×, met een bust rond 5 bps. Dit lab stuurt geen order.",
      ],
      aggregatePnl: rows.reduce((sum, row) => sum + row.pnl, 0),
      bestId: best?.id ?? null,
      rows,
      regimes,
      correlations,
      buckets: apeBuckets(flow, bars),
      scatter: scatter.slice(-280),
      ratio: ratioScatter(flow, bars).slice(-280).map((point) => ({ x: point.longShare, y: point.nextBps })),
      kills: evolved.kills.slice(-10).map((kill) => ({ at: kill.at, name: kill.name, generation: kill.generation, weekPnl: kill.weekPnl, reason: kill.reason })),
      generation: evolved.members.reduce((max, member) => Math.max(max, member.generation), 0),
      error: tape.priceError,
    };
  }
}
