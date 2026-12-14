import type { AppConfig } from "../config.js";
import { ratioSides, smartDirs } from "../data/cohorts.js";
import { apeBuckets, buildFlow, ratioScatter } from "../data/prepare.js";
import WebSocket from "ws";
import { backoffMs, isRateLimit, launchBlock, nextChunk, pickRpc, resumeCursor, type IndexProgress } from "../data/indexer.js";
import { loadBars, loadChainEvents, loadTape, type Tape } from "../data/load.js";
import { openStore, type EventStore } from "../data/store.js";
import { floorMinute } from "../data/prepare.js";
import { evolve } from "../sim/evolve.js";
import { scanCorrelations, type Finding } from "../sim/correlate.js";
import { luckRange, type LuckRange } from "../sim/montecarlo.js";
import { checkSettlement, type SettleCheck } from "../sim/validate.js";
import { runTactic, type RunResult, type TapeAux } from "../sim/engine.js";
import { allTactics, spawnFromFinding } from "../tactics/pool.js";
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
  todayPnl: number | null;
  refills: number;
  injected: number;
  refillMarks: { t: number }[];
  quality: { coverage: number; source: string };
  vsRandom: number | null;
  luck: LuckRange | null;
  maxDrawdown: number;
  n: number;
  winRate: number | null;
  liqs: number;
  liqRate: number | null;
  grossBps: number | null;
  netBps: number | null;
  rr: number | null;
  avgWin: number | null;
  avgLoss: number | null;
  expectancy: number | null;
  avgCostBps: number | null;
  liveN: number;
  backfillN: number;
  liveNet: number;
  confidence: "live" | "low" | null;
  isNet: number | null;
  oosNet: number | null;
  leverage: number;
  skipped: number;
  notes: string[];
  curve: { t: number; eq: number; net: number }[];
  drawdown: { t: number; dd: number }[];
  markers: { t: number; side: number; kind: string; pnl: number; lev: number }[];
  trades: { t: number; exitT: number; side: number; entry: number; exit: number; pnl: number; cost: number; reason: string; leverage: number }[];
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
  findings: Finding[];
  validation: SettleCheck | null;
  storeMode: string;
  liveMid: boolean;
  index: IndexProgress | null;
  candles: { t: number; o: number; h: number; l: number; c: number }[];
  tapeRows: { time: number; kind: string; coin: string; side: number; price: number; wallet: string; leverage: number }[];
  change24h: number | null;
  latencyMs: number | null;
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
  const tactic = allTactics().find((item) => item.id === result.id)!;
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
    quality: { coverage: 0, source: "" },
    vsRandom: null,
    luck: luckRange(result.trades.map((trade) => trade.netPnl)),
    maxDrawdown: result.maxDrawdown,
    n: result.n,
    winRate: result.winRate,
    liqs: result.liqs,
    liqRate: result.liqRate,
    grossBps: result.grossBps,
    netBps: result.netBps,
    rr: result.rr,
    avgWin: result.avgWin,
    avgLoss: result.avgLoss,
    expectancy: result.expectancy,
    avgCostBps: result.avgCostBps,
    liveN: result.liveN,
    backfillN: result.backfillN,
    liveNet: result.liveNet,
    confidence: result.confidence,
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
    todayPnl: changeSince(result.curve, utcMidnight()),
    trades: result.trades.slice(-80).map((trade) => ({
      t: trade.t,
      exitT: trade.exitT,
      side: trade.side,
      entry: trade.entry,
      exit: trade.exit,
      pnl: trade.netPnl,
      cost: (trade.rawBps / 1e4) * trade.notional - trade.netPnl,
      reason: trade.reason,
      leverage: trade.leverage,
    })),
  };
}

function utcMidnight(): number {
  const now = new Date();
  return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
}

function changeSince(curve: { t: number; net: number }[], from: number): number | null {
  if (!curve.length) return null;
  let base = curve[0].net;
  for (const point of curve) {
    if (point.t <= from) base = point.net;
    else break;
  }
  return curve[curve.length - 1].net - base;
}

export class Hub {
  state: PublicState;
  private timer: NodeJS.Timeout | null = null;
  private loading = false;
  private tape: Tape | null = null;
  private loadedAt = 0;
  private mid: number | null = null;
  private tick: NodeJS.Timeout | null = null;
  private store: EventStore;
  private backfilling = false;
  private attempt = 0;
  private rtt: number | null = null;
  private index: IndexProgress | null = null;
  private listeners = new Set<(state: PublicState) => void>();
  private tickListeners = new Set<(tick: { coin: Coin; price: number; at: number; latencyMs: number | null; change24h: number | null }) => void>();

  constructor(private readonly config: AppConfig) {
    this.store = openStore(config.sqlitePath);
    this.state = this.empty(config.defaultCoin);
  }

  start(): void {
    this.connectMids();
    void this.refresh(true);
    this.timer = setInterval(() => void this.refresh(false), this.config.livePollMs);
    setInterval(() => void this.backfillPage(), 2500);
  }

  subscribe(fn: (state: PublicState) => void): void {
    this.listeners.add(fn);
  }

  subscribeTicks(fn: (tick: { coin: Coin; price: number; at: number; latencyMs: number | null; change24h: number | null }) => void): void {
    this.tickListeners.add(fn);
  }

  private emit(state: PublicState): void {
    this.state = state;
    for (const fn of this.listeners) fn(state);
  }

  spawn(feature: string, target: string, side: 1 | -1): void {
    spawnFromFinding(feature, target, side);
    if (this.tape) this.emit(this.compute(this.tape, this.state.coin, false));
  }

  private connectMids(): void {
    const open = () => {
      const socket = new WebSocket(this.config.hyperliquidWsUrl);
      let pingAt = 0;
      const ping = () => {
        pingAt = Date.now();
        socket.send(JSON.stringify({ method: "ping" }));
      };
      socket.on("open", () => {
        socket.send(JSON.stringify({ method: "subscribe", subscription: { type: "allMids" } }));
        ping();
        setInterval(ping, 5000);
      });
      socket.on("message", (raw) => {
        try {
          const msg = JSON.parse(raw.toString()) as { channel?: string; data?: { mids?: Record<string, string> } };
          if (msg.channel === "pong" && pingAt) {
            this.rtt = Date.now() - pingAt;
            return;
          }
          const mids = msg.data?.mids ?? {};
          const now = Date.now();
          for (const coin of ["BTC", "ETH"] as const) {
            const value = Number(mids[coin]);
            if (value > 0) this.store.recordTick(now, coin, value);
          }
          const px = Number(mids[this.state.coin]);
          if (!(px > 0)) return;
          this.mid = px;
          const last = this.tape?.bars.at(-1);
          if (last) {
            last.c = px;
            last.h = Math.max(last.h, px);
            last.l = Math.min(last.l, px);
          }
          for (const fn of this.tickListeners) {
            fn({ coin: this.state.coin, price: px, at: Date.now(), latencyMs: this.rtt, change24h: this.state.change24h });
          }
          if (this.tick) return;
          this.tick = setTimeout(() => {
            this.tick = null;
            if (this.tape && !this.loading) this.emit(this.compute(this.tape, this.state.coin, true));
          }, 1000);
        } catch {
          /* public mid payload, ignore malformed frames */
        }
      });
      socket.on("close", () => setTimeout(open, 2000));
      socket.on("error", () => socket.close());
    };
    open();
  }

  private async backfillPage(): Promise<void> {
    if (this.backfilling) return;
    this.backfilling = true;
    const rpcUrl = pickRpc(this.config.hyperEvmRpcs, this.attempt);
    try {
      const head = await fetch(rpcUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_blockNumber", params: [] }),
        signal: AbortSignal.timeout(12000),
      }).then((res) => res.json() as Promise<{ result?: string; error?: { message?: string } }>);
      if (head.error) throw new Error(head.error.message || "rpc");
      const headBlock = Number(head.result ?? 0);
      if (!(headBlock > 0)) return;
      if (!this.store.getMeta("forward")) this.store.setMeta("forward", String(headBlock));
      const forward = Number(this.store.getMeta("forward"));
      if (headBlock > forward) {
        const to = Math.min(headBlock, forward + this.config.indexChunk);
        const page = await loadChainEvents(this.config, { fromBlock: forward + 1, toBlock: to }, rpcUrl);
        this.store.upsert(page.events);
        this.store.setMeta("forward", String(to));
      }
      const target = launchBlock(headBlock, Date.now());
      const cursor = resumeCursor(this.store.getMeta("backfill"), headBlock);
      const chunk = nextChunk(cursor, target, this.config.indexChunk);
      if (chunk) {
        const page = await loadChainEvents(this.config, { fromBlock: chunk.from, toBlock: chunk.to }, rpcUrl);
        this.store.upsert(page.events);
        this.store.setMeta("backfill", String(chunk.from));
      }
      this.attempt = 0;
      this.index = {
        cursor: Number(this.store.getMeta("backfill") || headBlock),
        target,
        head: headBlock,
        events: this.store.count(),
        rpc: rpcUrl,
        attempt: 0,
        lastError: null,
        updatedAt: Date.now(),
      };
      if (this.tape) {
        this.tape = { ...this.tape, events: this.store.all(), coverage: "chain" };
      }
    } catch (error) {
      this.attempt += 1;
      this.index = {
        cursor: Number(this.store.getMeta("backfill") || 0),
        target: this.index?.target ?? 0,
        head: this.index?.head ?? 0,
        events: this.store.count(),
        rpc: rpcUrl,
        attempt: this.attempt,
        lastError: error instanceof Error ? error.message : "rpc",
        updatedAt: Date.now(),
      };
      if (isRateLimit(error)) await new Promise((resolve) => setTimeout(resolve, backoffMs(this.attempt)));
    } finally {
      this.backfilling = false;
      if (this.index) this.emit({ ...this.state, index: this.index, eventCount: this.store.count(), storeMode: this.store.mode });
    }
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
      findings: [],
      validation: null,
      storeMode: "memory",
      liveMid: false,
      index: null,
      candles: [],
      tapeRows: [],
      change24h: null,
      latencyMs: null,
    };
  }

  private async refresh(full: boolean): Promise<void> {
    if (this.loading) return;
    this.loading = true;
    const coin = this.state.coin;
    try {
      if (full || !this.tape || Date.now() - this.loadedAt > 5 * 60_000) {
        this.tape = await loadTape(this.config, coin, { skipChain: true });
        this.store.upsert(this.tape.events);
        const stored = this.store.all();
        if (stored.length >= this.tape.events.length) {
          this.tape = { ...this.tape, events: stored, coverage: stored.length ? "chain" : this.tape.coverage };
        }
        this.loadedAt = Date.now();
      } else {
        try {
          const bars = await loadBars(this.config, coin);
          this.tape = { ...this.tape, bars: bars.bars, priceSource: bars.source, priceError: null };
        } catch (error) {
          this.tape = { ...this.tape, priceError: error instanceof Error ? error.message : "koersfout" };
        }
      }
      this.emit(this.compute(this.tape, coin, false));
    } catch (error) {
      this.state = { ...this.state, ready: true, error: error instanceof Error ? error.message : "laden mislukt", updatedAt: Date.now() };
    } finally {
      this.loading = false;
    }
  }

  private compute(tape: Tape, coin: Coin, fast: boolean): PublicState {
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
      ticks: this.store.ticksBetween(coin, bars[0]?.t ?? 0, (bars.at(-1)?.t ?? 0) + 60_000),
    };
    const minutes = new Set(tape.events.filter((event) => event.coin === coin).map((event) => floorMinute(event.time)));
    const coverage = bars.length ? bars.filter((bar) => minutes.has(bar.t)).length / bars.length : 0;
    const source = `${this.store.mode === "sqlite" ? "sqlite" : "geheugen"} · ${tape.priceSource}`;
    const rows = allTactics()
      .map((tactic) => {
        const row = toRow(runTactic(tactic, bars, flow, { ...base, leverage: tactic.defaultLeverage, keepOpen: true }), tactic.defaultLeverage);
        row.quality = { coverage, source };
        return row;
      })
      .sort((a, b) => b.pnl - a.pnl);
    const random = rows.find((row) => row.id === "eso-munt");
    for (const row of rows) row.vsRandom = random ? row.pnl - random.pnl : null;
    const regimes: PublicState["regimes"] = fast ? this.state.regimes : [];
    const correlations = fast ? this.state.correlations : allTactics().map((tactic) => {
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
    const evolved = fast ? { members: [], kills: this.state.kills.map((kill) => ({ ...kill, id: kill.name })) } : (bars.length > 40 ? evolve(bars, flow, aux, base, windowMs) : { members: [], kills: [] });
    const findings = fast ? this.state.findings : scanCorrelations(bars, flow);
    const validation = fast ? this.state.validation : checkSettlement(tape.events);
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
      price: this.mid ?? bars.at(-1)?.c ?? null,
      priceSource: this.mid ? `Hyperliquid mid · historie ${tape.priceSource}` : tape.priceSource,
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
      generation: evolved.members.reduce((max, member) => Math.max(max, member.generation), this.state.generation ?? 0),
      error: tape.priceError,
      findings,
      validation,
      storeMode: this.store.mode,
      liveMid: this.mid != null,
      index: this.index,
      candles: bars.slice(-400).map((bar) => ({ t: bar.t, o: bar.o, h: bar.h, l: bar.l, c: bar.c })),
      tapeRows: [...tape.events].sort((a, b) => b.time - a.time).slice(0, 40).map((event) => ({
        time: event.time,
        kind: event.kind,
        coin: event.coin,
        side: event.side,
        price: event.price,
        wallet: event.wallet,
        leverage: event.leverage,
      })),
      change24h: change24(bars, this.mid ?? bars.at(-1)?.c ?? null),
      latencyMs: this.rtt,
    };
  }
}

function change24(bars: { t: number; c: number }[], price: number | null): number | null {
  if (!bars.length || !(price && price > 0)) return null;
  const end = bars[bars.length - 1].t;
  const start = bars[0].t;
  if (end - start < 20 * 3600 * 1000) return null;
  const cutoff = end - 24 * 3600 * 1000;
  const ref = bars.find((bar) => bar.t >= cutoff) ?? bars[0];
  if (!(ref.c > 0)) return null;
  return (price - ref.c) / ref.c;
}
