import type { Bar, FlowBar, Side } from "../data/types.js";
import {
  bustMove,
  isOffhours,
  LATENCY_ON_STOP_OR_TIME,
  MIN_MARGIN_USD,
  MIN_NOTIONAL_USD,
  highLevExits,
  highLevStake,
  settle,
  venueAllows,
} from "../settle/ptsettle.js";
import { HL_TAKER, hlMaintenance, hlMaxLeverage, hlSlippageBps } from "../settle/hl.js";

export interface EntryPlan {
  side: Side;
  leverage: number;
  /** Set margin directly (copy / giga). Otherwise margin = notional / leverage. */
  margin?: number;
  notionalFrac?: number;
  tpBps: number | null;
  slBps: number;
  timeBars: number;
  clips?: number;
  clipEvery?: number;
  tag?: string;
}

export interface TapeAux {
  events: import("../data/types.js").PtEvent[];
  coverage: "chain" | "file" | "sample" | "none";
  liqCount: number;
  unmatchedLiqs: number;
  ratioSide: number[];
  smartDir: number[];
}

export interface TacticContext {
  i: number;
  bars: Bar[];
  flow: FlowBar[];
  equity: number;
  inPosition: boolean;
  params: Record<string, number>;
  memory: Record<string, number | string>;
  aux: TapeAux;
}

export interface Tactic {
  id: string;
  name: string;
  family: "kern" | "eendje";
  blurb: string;
  honest: string;
  defaultLeverage: number;
  params: Record<string, number>;
  paramSpace: { key: string; min: number; max: number; step: number; values?: number[] }[];
  decide(ctx: TacticContext): EntryPlan | null;
}

export interface TradeMark {
  t: number;
  exitT: number;
  side: Side;
  leverage: number;
  margin: number;
  notional: number;
  entry: number;
  exit: number;
  rawBps: number;
  netPnl: number;
  reason: "tp" | "sl" | "time" | "bust";
  liquidated: boolean;
}

export interface RunResult {
  id: string;
  name: string;
  start: number;
  equity: number;
  pnl: number;
  maxDrawdown: number;
  n: number;
  wins: number;
  liqs: number;
  winRate: number | null;
  liqRate: number | null;
  grossBps: number | null;
  netBps: number | null;
  rr: number | null;
  avgWin: number | null;
  avgLoss: number | null;
  expectancy: number | null;
  avgCostBps: number | null;
  is: SliceStats;
  oos: SliceStats;
  /** Current equity after any refill. */
  curve: { t: number; eq: number; net: number }[];
  /** Times the account was refilled to the starting stake. */
  refillMarks: { t: number }[];
  refills: number;
  /** starting stake + 1000 for every refill. */
  injected: number;
  drawdown: { t: number; dd: number }[];
  trades: TradeMark[];
  skippedLimits: number;
  notes: string[];
  open: { side: Side; entry: number; margin: number; leverage: number } | null;
}

export interface SliceStats {
  n: number;
  winRate: number | null;
  liqRate: number | null;
  grossBps: number | null;
  netBps: number | null;
}

export interface RunOptions {
  startingEquity: number;
  leverage?: number;
  mix?: boolean;
  enforceMinSize: boolean;
  costModel: "papertrade" | "hyperliquid";
  params?: Record<string, number>;
  coin?: string;
  hlMaxLev?: number;
  entryNotBefore?: number;
  aux?: TapeAux;
  /** Leave the last position open so a live mid can bust it on the next tick. */
  keepOpen?: boolean;
}

interface Position {
  side: Side;
  entry: number;
  margin: number;
  leverage: number;
  notional: number;
  openedIndex: number;
  tpBps: number | null;
  slBps: number;
  timeBars: number;
  trail: boolean;
  extreme: number;
  tag?: string;
}

interface Pending {
  at: number;
  plan: EntryPlan;
  clipMargin: number;
  leverage: number;
}

function sliceStats(trades: TradeMark[], from: number, to: number): SliceStats {
  const cut = Math.floor(trades.length ? 0 : 0);
  void cut;
  const part = trades.filter((t) => t.t >= from && t.t < to);
  return statsOf(part);
}

function meanOf(values: number[]): number | null {
  if (!values.length) return null;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function statsOf(trades: TradeMark[]): SliceStats {
  if (!trades.length) return { n: 0, winRate: null, liqRate: null, grossBps: null, netBps: null };
  const wins = trades.filter((t) => t.netPnl > 0).length;
  const liqs = trades.filter((t) => t.liquidated).length;
  const gross = trades.reduce((s, t) => s + t.rawBps, 0) / trades.length;
  const net = trades.reduce((s, t) => s + (t.netPnl / t.notional) * 1e4, 0) / trades.length;
  return { n: trades.length, winRate: wins / trades.length, liqRate: liqs / trades.length, grossBps: gross, netBps: net };
}

function paperExit(
  pos: Position,
  exitPrice: number,
  reason: TradeMark["reason"],
  timeMs: number,
  coin: string,
): { pnl: number; rawBps: number; liquidated: boolean } {
  const raw = ((exitPrice - pos.entry) / pos.entry) * pos.side;
  const bust = bustMove(pos.leverage);
  if (reason === "bust" || raw <= -bust) {
    return { pnl: settle(raw, pos.margin, pos.leverage, coin, isOffhours(timeMs), true), rawBps: raw * 1e4, liquidated: true };
  }
  let signed = raw;
  if (reason === "sl" || reason === "time") signed = raw - LATENCY_ON_STOP_OR_TIME;
  return {
    pnl: settle(signed, pos.margin, pos.leverage, coin, isOffhours(timeMs), false),
    rawBps: raw * 1e4,
    liquidated: false,
  };
}

function hlExit(pos: Position, exitPrice: number, reason: TradeMark["reason"], coin: string, maxLev: number): { pnl: number; rawBps: number; liquidated: boolean } {
  const slip = hlSlippageBps(pos.notional, coin) / 1e4;
  const entry = pos.side === 1 ? pos.entry * (1 + slip) : pos.entry * (1 - slip);
  const exit = pos.side === 1 ? exitPrice * (1 - slip) : exitPrice * (1 + slip);
  const raw = ((exit - entry) / entry) * pos.side;
  const mmr = hlMaintenance(maxLev);
  const bust = Math.max(1 / pos.leverage - mmr, 0);
  const fee = pos.notional * HL_TAKER * 2;
  if (raw <= -bust || reason === "bust") {
    return { pnl: -pos.margin, rawBps: raw * 1e4, liquidated: true };
  }
  const pnl = Math.max(raw * pos.notional - fee, -pos.margin);
  return { pnl, rawBps: raw * 1e4, liquidated: false };
}

function stopPrice(pos: Position): number {
  const sl = pos.slBps / 1e4;
  const favorable = pos.side === 1 ? (pos.extreme - pos.entry) / pos.entry : (pos.entry - pos.extreme) / pos.entry;
  if (pos.trail && favorable >= sl) {
    return pos.side === 1 ? pos.extreme * (1 - sl) : pos.extreme * (1 + sl);
  }
  return pos.side === 1 ? pos.entry * (1 - sl) : pos.entry * (1 + sl);
}

function resolveBar(pos: Position, bar: Bar): { reason: TradeMark["reason"]; price: number } | null {
  // Wick path. If the candle reaches both the stop and the bust, the bust wins:
  // that is the worse fill, and we cannot see which print came first.
  const adverse = pos.side === 1 ? (pos.entry - bar.l) / pos.entry : (bar.h - pos.entry) / pos.entry;
  const favorable = pos.side === 1 ? (bar.h - pos.entry) / pos.entry : (pos.entry - bar.l) / pos.entry;
  const bust = bustMove(pos.leverage);
  if (adverse >= bust) {
    const price = pos.side === 1 ? pos.entry * (1 - bust) : pos.entry * (1 + bust);
    return { reason: "bust", price };
  }
  if (pos.slBps > 0 && (pos.side === 1 ? bar.l <= stopPrice(pos) : bar.h >= stopPrice(pos))) {
    return { reason: "sl", price: stopPrice(pos) };
  }
  if (pos.tpBps != null && favorable >= pos.tpBps / 1e4) {
    const tp = pos.tpBps / 1e4;
    const price = pos.side === 1 ? pos.entry * (1 + tp) : pos.entry * (1 - tp);
    return { reason: "tp", price };
  }
  if (bar && pos.openedIndex >= 0 && bar.t >= 0 && pos.timeBars > 0) {
    return null;
  }
  return null;
}

export function runTactic(tactic: Tactic, bars: Bar[], flow: FlowBar[], options: RunOptions): RunResult {
  const coin = options.coin ?? "BTC";
  const notes: string[] = [];
  if (tactic.honest) notes.push(tactic.honest);
  const params = { ...tactic.params, ...(options.params ?? {}) };
  if (options.leverage) params.leverage = options.leverage;
  const memory: Record<string, number | string> = {};
  const aux: TapeAux = options.aux ?? {
    events: [],
    coverage: "none",
    liqCount: 0,
    unmatchedLiqs: 0,
    ratioSide: [],
    smartDir: [],
  };
  let cash = options.startingEquity;
  let injected = options.startingEquity;
  let refills = 0;
  const refillMarks: { t: number }[] = [];
  const positions: Position[] = [];
  const pending: Pending[] = [];
  const trades: TradeMark[] = [];
  const curve: { t: number; eq: number; net: number }[] = [];
  let skippedLimits = 0;
  let tradeCount = 0;
  let dayKey = "";
  let dayStartEq = options.startingEquity;
  const hlMax = options.hlMaxLev ?? hlMaxLeverage(coin);

  const equityNow = (markIndex: number): number => {
    const price = bars[markIndex].c;
    let locked = 0;
    let pnl = 0;
    for (const pos of positions) {
      locked += pos.margin;
      const raw = ((price - pos.entry) / pos.entry) * pos.side;
      if (options.costModel === "hyperliquid") pnl += hlExit(pos, price, "time", coin, hlMax).pnl;
      else if (raw <= -bustMove(pos.leverage)) pnl += -pos.margin;
      else pnl += settle(raw, pos.margin, pos.leverage, coin, isOffhours(bars[markIndex].t), false);
    }
    return cash + locked + pnl;
  };

  const minCash = (): number => {
    const lev = Math.max(1, options.leverage ?? tactic.defaultLeverage);
    return Math.max(MIN_MARGIN_USD, MIN_NOTIONAL_USD / lev);
  };

  /** After a full wipe, or when cash can no longer open a legal trade, put 1000 back and count a life. */
  const maybeRefill = (time: number) => {
    if (positions.length > 0) return;
    if (cash > 0 && cash + 1e-6 >= minCash()) return;
    refills += 1;
    cash = options.startingEquity;
    injected += options.startingEquity;
    dayStartEq = options.startingEquity;
    pending.length = 0;
    refillMarks.push({ t: time });
  };

  const closePos = (pos: Position, index: number, reason: TradeMark["reason"], price: number) => {
    const outcome = options.costModel === "hyperliquid"
      ? hlExit(pos, price, reason, coin, hlMax)
      : paperExit(pos, price, reason, bars[index].t, coin);
    cash += pos.margin + outcome.pnl;
    trades.push({
      t: bars[pos.openedIndex].t,
      exitT: bars[index].t,
      side: pos.side,
      leverage: pos.leverage,
      margin: pos.margin,
      notional: pos.notional,
      entry: pos.entry,
      exit: price,
      rawBps: outcome.rawBps,
      netPnl: outcome.pnl,
      reason: outcome.liquidated ? "bust" : reason,
      liquidated: outcome.liquidated,
    });
  };

  for (let i = 0; i < bars.length; i++) {
    const bar = bars[i];
    const key = new Date(bar.t).toISOString().slice(0, 10);
    if (key !== dayKey) {
      dayKey = key;
      dayStartEq = i === 0 ? options.startingEquity : equityNow(Math.max(0, i - 1));
    }

    const due = pending.filter((p) => p.at === i);
    for (const item of due) {
      const margin = item.clipMargin;
      const leverage = item.leverage;
      const notional = margin * leverage;
      const block = options.enforceMinSize ? venueAllows(margin, notional, leverage) : null;
      if (block) {
        skippedLimits += 1;
        continue;
      }
      if (cash < margin) {
        skippedLimits += 1;
        continue;
      }
      cash -= margin;
      positions.push({
        side: item.plan.side,
        entry: bar.o,
        margin,
        leverage,
        notional,
        openedIndex: i,
        tpBps: item.plan.tpBps,
        slBps: item.plan.slBps,
        timeBars: item.plan.timeBars,
        trail: item.leverage >= 1000 && params.trail !== 0,
        extreme: bar.o,
        tag: item.plan.tag,
      });
    }
    for (let p = pending.length - 1; p >= 0; p--) if (pending[p].at === i) pending.splice(p, 1);

    for (let p = positions.length - 1; p >= 0; p--) {
      const pos = positions[p];
      const held = i - pos.openedIndex;
      let hit = resolveBar(pos, bar);
      if (!hit && held >= pos.timeBars) hit = { reason: "time", price: bar.c };
      if (hit) {
        closePos(pos, i, hit.reason, hit.price);
        positions.splice(p, 1);
      } else if (pos.side === 1) pos.extreme = Math.max(pos.extreme, bar.h);
      else pos.extreme = Math.min(pos.extreme, bar.l);
    }

    maybeRefill(bar.t);
    const eq = equityNow(i);
    curve.push({ t: bar.t, eq, net: eq - injected });
    const halted = eq <= dayStartEq * (1 - (params.dailyLossCapPct ?? 3) / 100);
    if (halted || positions.length > 0 || (options.entryNotBefore != null && bar.t < options.entryNotBefore)) continue;

    const plan = tactic.decide({ i, bars, flow, equity: eq, inPosition: false, params, memory, aux });
    if (!plan) continue;
    const clips = Math.max(1, plan.clips ?? 1);
    const every = Math.max(1, plan.clipEvery ?? 1);
    let leverage = options.mix ? (tradeCount % 5 === 0 ? 250 : 20) : (options.leverage ?? plan.leverage);
    if (tactic.id === "SF_squeeze" && !options.mix && leverage >= 250 && options.leverage == null) leverage = plan.leverage;
    for (let c = 0; c < clips; c++) {
      const at = i + 1 + c * every;
      if (at >= bars.length) break;
      let margin: number;
      const order = { ...plan, leverage };
      if (options.mix && tradeCount % 5 === 0) margin = eq / 20 / 5;
      else if (leverage >= 1000) {
        margin = highLevStake(eq, Number(params.stakePct ?? 0.01));
        const exits = highLevExits(leverage, Number(params.slBps ?? 4), Number(params.rr ?? 3));
        order.slBps = exits.slBps;
        order.tpBps = exits.tpBps;
      } else if (plan.margin != null && clips > 1) margin = plan.margin;
      else if (plan.margin != null) margin = plan.margin;
      else margin = (eq * (plan.notionalFrac ?? 1)) / leverage;
      if (clips > 1 && plan.margin == null && leverage < 1000) margin = margin / clips;
      pending.push({ at, plan: order, clipMargin: margin, leverage });
    }
    tradeCount += 1;
  }

  const open = positions[0]
    ? { side: positions[0].side, entry: positions[0].entry, margin: positions[0].margin, leverage: positions[0].leverage }
    : null;
  if (!options.keepOpen) {
    for (let p = positions.length - 1; p >= 0; p--) {
      const pos = positions[p];
      closePos(pos, bars.length - 1, "time", bars[bars.length - 1].c);
      positions.splice(p, 1);
    }
  }

  maybeRefill(bars[bars.length - 1]?.t ?? 0);
  const endEq = options.keepOpen && bars.length ? equityNow(bars.length - 1) : cash;
  if (curve.length) {
    curve[curve.length - 1].eq = endEq;
    curve[curve.length - 1].net = endEq - injected;
  }
  let peak = 0;
  let maxDd = 0;
  const drawdown = curve.map((point) => {
    peak = Math.max(peak, point.net);
    const dd = peak - point.net;
    maxDd = Math.max(maxDd, dd);
    return { t: point.t, dd };
  });
  const split = bars.length ? bars[Math.floor(bars.length * 0.6)].t : 0;
  const end = bars.length ? bars[bars.length - 1].t + 1 : 0;
  const all = statsOf(trades);
  if (skippedLimits > 0) {
    notes.push(`${skippedLimits} orders overgeslagen: onder de Papertrade-minimums ($10 margin, $500 notional) of te weinig cash.`);
  }
  if (refills > 0) {
    notes.push(`${refills}× bijgevuld naar ${options.startingEquity}. Ingelegd ${injected}. Netto ${endEq - injected}.`);
  }
  return {
    id: tactic.id,
    name: tactic.name,
    start: options.startingEquity,
    equity: endEq,
    pnl: endEq - injected,
    refills,
    injected,
    maxDrawdown: maxDd,
    n: all.n,
    wins: trades.filter((t) => t.netPnl > 0).length,
    liqs: trades.filter((t) => t.liquidated).length,
    winRate: all.winRate,
    liqRate: all.liqRate,
    grossBps: all.grossBps,
    netBps: all.netBps,
    rr: params.rr ?? null,
    avgWin: meanOf(trades.filter((trade) => trade.netPnl > 0).map((trade) => trade.netPnl)),
    avgLoss: meanOf(trades.filter((trade) => trade.netPnl < 0).map((trade) => trade.netPnl)),
    expectancy: meanOf(trades.map((trade) => trade.netPnl)),
    avgCostBps: meanOf(trades.map((trade) => trade.rawBps - (trade.netPnl / trade.notional) * 1e4)),
    is: sliceStats(trades, bars[0]?.t ?? 0, split),
    oos: sliceStats(trades, split, end),
    curve,
    refillMarks,
    drawdown,
    trades,
    skippedLimits,
    notes,
    open: options.keepOpen ? open : null,
  };
}
